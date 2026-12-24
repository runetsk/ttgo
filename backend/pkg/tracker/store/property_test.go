package store

import (
	"testing"
	"ttgo/pkg/tracker/models"

	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestExistingExampleMigrationAndLegacyRestore(t *testing.T) {
	t.Chdir(t.TempDir())
	s, err := New("legacy.db")
	require.NoError(t, err)
	folder, err := s.CreateFolder("Existing", nil)
	require.NoError(t, err)
	tc := &models.TestCase{Name: "Before", FolderID: folder.ID}
	require.NoError(t, s.CreateTestCase(tc))
	v, err := s.ListVersions(tc.ID)
	require.NoError(t, err)
	require.Len(t, v, 1)
	// Reproduce the schema and version JSON before property support.
	require.NoError(t, s.db.Exec("ALTER TABLE test_cases DROP COLUMN property").Error)
	require.NoError(t, s.db.Exec("ALTER TABLE test_cases DROP COLUMN kind").Error)
	require.NoError(t, s.db.Model(v[0]).Update("snapshot", `{"name":"Original","steps":[{"action":"old step"}]}`).Error)
	require.NoError(t, s.Close())
	migrated, err := New("legacy.db")
	require.NoError(t, err)
	defer migrated.Close()
	loaded, err := migrated.GetTestCase(tc.ID)
	require.NoError(t, err)
	require.Equal(t, models.KindExample, loaded.Kind)
	require.Nil(t, loaded.Property)
	restored, err := migrated.RestoreTestCase(tc.ID, v[0].ID, "", "")
	require.NoError(t, err)
	require.Equal(t, "Original", restored.Name)
	require.Equal(t, models.KindExample, restored.Kind)
	require.Len(t, restored.Steps, 1)
	require.Equal(t, "old step", restored.Steps[0].Action)
}

func TestManualResultsDoNotSupplyPropertyRevisions(t *testing.T) {
	t.Setenv("TTGO_PROPERTY_AUTHORING", "true")
	s := newTestStore(t)
	folder, err := s.CreateFolder("Pilot", nil)
	require.NoError(t, err)
	tc := &models.TestCase{Name: "Credit", FolderID: folder.ID, Kind: models.KindProperty, Property: &models.PropertyDefinition{
		Rule: "Unique credits", InputDomain: "event IDs", StartingState: "empty", Expectation: "count distinct IDs",
	}}
	require.NoError(t, s.CreateTestCase(tc))
	binding := []PropertyBinding{{CaseID: tc.ID, RuleRevision: tc.Property.RuleRevision, GoalRevision: tc.Property.GoalRevision}}
	before, err := s.ResolveProperties(binding)
	require.NoError(t, err)
	require.Len(t, before, 1)
	cat, err := s.CreateCategory("Daily", "")
	require.NoError(t, err)
	require.NoError(t, s.AssignCategoryToTest(cat.ID, tc.ID))
	run := &models.TestRun{CategoryID: &cat.ID}
	require.NoError(t, s.CreateTestRun(run))
	for _, status := range []models.ExecutionStatus{models.StatusPending, models.StatusPass} {
		current, err := s.GetTestRun(run.ID)
		require.NoError(t, err)
		require.Len(t, current.RunResults, 1)
		result := current.RunResults[0]
		require.Equal(t, status, result.Status)
		after, err := s.ResolveProperties(binding)
		require.NoError(t, err)
		require.Equal(t, before, after)
		_, err = s.ResolveProperties([]PropertyBinding{{CaseID: tc.ID, RuleRevision: result.ID, GoalRevision: tc.Property.GoalRevision}})
		require.ErrorIs(t, err, ErrUnknownRevision)
		versions, err := s.ListVersions(tc.ID)
		require.NoError(t, err)
		require.Len(t, versions, 1)
		if status == models.StatusPending {
			require.NoError(t, s.UpdateRunResult(run.ID, result.ID, map[string]any{"status": string(models.StatusPass)}))
		}
	}
}

func TestResolvePropertiesKeepsSnapshotAcrossConcurrentCommit(t *testing.T) {
	t.Chdir(t.TempDir())
	t.Setenv("TTGO_PROPERTY_AUTHORING", "true")
	// WAL lets another connection commit while the resolver still has a reader.
	s, err := New("properties.db")
	require.NoError(t, err)
	defer s.Close()
	folder, err := s.CreateFolder("Consistency", nil)
	require.NoError(t, err)
	tc := &models.TestCase{Name: "Counter", FolderID: folder.ID, Kind: models.KindProperty,
		Property: &models.PropertyDefinition{Rule: "Original", InputDomain: "IDs", StartingState: "Empty", Expectation: "Distinct"}}
	require.NoError(t, s.CreateTestCase(tc))
	original := PropertyBinding{CaseID: tc.ID, RuleRevision: tc.Property.RuleRevision, GoalRevision: tc.Property.GoalRevision}
	tc.Property.Rule = "Intermediate"
	require.NoError(t, s.UpdateTestCase(tc))
	intermediate := PropertyBinding{CaseID: tc.ID, RuleRevision: tc.Property.RuleRevision, GoalRevision: tc.Property.GoalRevision}

	// Inject one commit after the first current-case read, before the history
	// lookup and the next binding. A split transaction would mix revisions.
	wrote := false
	err = s.db.Callback().Query().After("gorm:query").Register("test:intervening_edit", func(tx *gorm.DB) {
		if wrote || tx.Statement.Table != "test_cases" {
			return
		}
		wrote = true
		tc.Property.Rule = "Latest"
		require.NoError(t, s.UpdateTestCase(tc))
	})
	require.NoError(t, err)
	query := []PropertyBinding{original, intermediate}
	rows, err := s.ResolveProperties(query)
	require.NoError(t, err)
	require.True(t, wrote)
	require.Len(t, rows, 2)
	require.Equal(t, "Original", rows[0].Property.Rule)
	require.NotNil(t, rows[0].CurrentProperty)
	require.Equal(t, "Intermediate", rows[0].CurrentProperty.Rule)
	require.False(t, rows[1].HistoricalRule)
	require.Equal(t, "Intermediate", rows[1].Property.Rule)
	after, err := s.ResolveProperties(query)
	require.NoError(t, err)
	for _, row := range after {
		require.True(t, row.HistoricalRule)
		require.NotNil(t, row.CurrentProperty)
		require.Equal(t, "Latest", row.CurrentProperty.Rule)
	}
}
