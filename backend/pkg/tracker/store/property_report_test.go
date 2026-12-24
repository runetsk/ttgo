package store

import (
	"encoding/json"
	"fmt"
	"github.com/stretchr/testify/require"
	"path/filepath"
	"strings"
	"testing"
	"time"
	"ttgo/pkg/tracker/models"
)

func reportFixture(t *testing.T) (*Store, *models.TestCase, PropertyReport) {
	t.Helper()
	t.Setenv("TTGO_PROPERTY_AUTHORING", "true")
	t.Setenv("TTGO_PROPERTY_REPORTS", "true")
	s := newFileStore(t)
	folder, err := s.CreateFolder("Properties", nil)
	require.NoError(t, err)
	tc := &models.TestCase{Name: "Credits", FolderID: folder.ID, Kind: "property", Property: &models.PropertyDefinition{Rule: "Count", InputDomain: "IDs", StartingState: "Empty", Expectation: "Distinct", Goals: []models.PropertyGoal{{Key: "retry", Definition: "Repeated", Minimum: 1}}}}
	require.NoError(t, s.CreateTestCase(tc))
	identity := strings.Repeat("a", 64)
	return s, tc, PropertyReport{Schema: 1, Source: "ci", ReportID: "initial", Environment: "dev", Build: "A", Mode: "explore", ExecutedAt: time.Now().UTC().Add(-time.Hour), Results: []PropertyExecution{{
		PropertyBinding: PropertyBinding{tc.ID, tc.Property.RuleRevision, tc.Property.GoalRevision}, Framework: "fast-check", Version: "4.11.0", Check: identity, Setup: identity, Generator: identity, Status: "FAIL", Reason: "mismatch", FailureType: "mismatch", Exploration: &Exploration{Budget: 1000, Accepted: 13, Reduction: "complete", Goals: map[string]int{"retry": 1}}, Example: json.RawMessage(`{"kind":"credit","input":[0,1,0],"expected":2,"actual":3}`),
	}}}
}

func importReport(t *testing.T, s *Store, r PropertyReport) PropertyReceipt {
	t.Helper()
	receipt, created, err := s.ImportPropertyReport(r, "ci")
	require.NoError(t, err)
	require.True(t, created)
	return receipt
}

func replayReport(r PropertyReport, id string) PropertyReport {
	r.Mode = "replay"
	r.Build = "B"
	r.ReportID = "replay"
	r.ExecutedAt = r.ExecutedAt.Add(10 * time.Minute)
	e := r.Results[0]
	e.Exploration = nil
	e.Generator = strings.Repeat("b", 64)
	e.Status = "PASS"
	e.FailureType = ""
	e.Reason = ""
	e.Executions = 1
	e.OriginalID = id
	e.Example = json.RawMessage(`{"kind":"credit","input":[0,1,0],"expected":2,"actual":2}`)
	r.Results = []PropertyExecution{e}
	return r
}

func TestPropertyReportTransaction(t *testing.T) {
	s, tc, r := reportFixture(t)
	require.NoError(t, s.db.Exec(`CREATE TRIGGER fail_sample BEFORE INSERT ON property_samples BEGIN SELECT RAISE(ABORT,'abort'); END`).Error)
	_, _, err := s.ImportPropertyReport(r, "ci")
	require.Error(t, err)
	for _, v := range []any{&PropertyReceipt{}, &PropertyEvidence{}, &PropertyFinding{}, &models.TestRun{}, &models.RunResult{}} {
		var n int64
		require.NoError(t, s.db.Model(v).Count(&n).Error)
		require.Zero(t, n)
	}
	require.NoError(t, s.db.Exec("DROP TRIGGER fail_sample").Error)
	type response struct {
		receipt PropertyReceipt
		created bool
		err     error
	}
	results := make(chan response, 8)
	for i := 0; i < 8; i++ {
		go func() { a, b, c := s.ImportPropertyReport(r, "ci"); results <- response{a, b, c} }()
	}
	var receipt PropertyReceipt
	n := 0
	for i := 0; i < 8; i++ {
		res := <-results
		require.NoError(t, res.err)
		if i == 0 {
			receipt = res.receipt
		}
		require.Equal(t, receipt, res.receipt)
		if res.created {
			n++
		}
	}
	require.Equal(t, 1, n)
	tc.Property.Rule = "Updated"
	require.NoError(t, s.UpdateTestCase(tc))
	retry, created, err := s.ImportPropertyReport(r, "ci")
	require.NoError(t, err)
	require.False(t, created)
	require.Equal(t, receipt, retry)
	r.Build = "conflict"
	_, _, err = s.ImportPropertyReport(r, "ci")
	require.ErrorIs(t, err, ErrReportConflict)
	r.ReportID = "old-rule"
	importReport(t, s, r)
	signals, err := s.propertySignals()
	require.NoError(t, err)
	require.NotNil(t, signals[tc.ID])
	require.Empty(t, signals[tc.ID].Status)
	require.True(t, signals[tc.ID].Historical)
	require.Equal(t, 1, signals[tc.ID].OpenFindings)
	run, err := s.GetTestRun(receipt.RunID)
	require.NoError(t, err)
	require.True(t, run.RunResults[0].PropertyReport)
	b, _ := json.Marshal(run)
	require.NotContains(t, string(b), "[0,1,0]")
	require.Error(t, s.DeleteTestCases([]string{tc.ID}))
	require.Error(t, s.DeleteFolder(tc.FolderID))
	require.Error(t, s.DeleteTestRuns([]string{run.ID}))
	require.Error(t, s.DeleteRunResult(run.ID, receipt.ResultIDs[0]))
	require.Error(t, s.UpdateRunResult(run.ID, receipt.ResultIDs[0], map[string]any{"status": "PASS"}))
	_, err = s.ReopenRun(run.ID)
	require.Error(t, err)
	_, err = s.RetryRunResult(run.ID, receipt.ResultIDs[0])
	require.Error(t, err)
	require.Error(t, s.AddRunResult(&models.RunResult{TestRunID: run.ID, Status: "PASS"}))
}

func TestPropertyReviewLifecycle(t *testing.T) {
	s, tc, r := reportFixture(t)
	orig := importReport(t, s, r)
	for i := 1; i < 10; i++ {
		r.ReportID = fmt.Sprintf("again%d", i)
		importReport(t, s, r)
	}
	h, err := s.PropertyHistory(tc.ID)
	require.NoError(t, err)
	require.Len(t, h.Findings, 1)
	require.Len(t, h.Evidence, 10)
	b, _ := json.Marshal(h)
	require.NotContains(t, string(b), "[0,1,0]")
	id := h.Findings[0].ID
	verify := func(result string, explanation string) error {
		return s.ReviewPropertyFinding(id, "qa", ReviewInput{State: "verified", Reason: "Reviewed", ResultID: result, ComparisonReason: explanation})
	}
	require.Error(t, verify(orig.ResultIDs[0], ""))
	rp := replayReport(r, orig.ResultIDs[0])
	rp.Results[0].Example = json.RawMessage(`{"kind":"credit","input":[0,0,1],"expected":2,"actual":2}`)
	_, _, err = s.ImportPropertyReport(rp, "ci")
	require.ErrorIs(t, err, ErrReportInvalid)
	rp = replayReport(r, orig.ResultIDs[0])
	rp.Results[0].Check = strings.Repeat("c", 64)
	changed := importReport(t, s, rp)
	require.Error(t, verify(changed.ResultIDs[0], ""))
	rp = replayReport(r, orig.ResultIDs[0])
	rp.ReportID = "matching"
	passing := importReport(t, s, rp)
	require.NoError(t, verify(passing.ResultIDs[0], ""))
	require.NoError(t, s.RemovePropertyReport(changed.RunID, "admin", "unrelated"))
	r.ReportID = "late"
	r.ExecutedAt = r.ExecutedAt.Add(time.Minute)
	importReport(t, s, r)
	h, err = s.PropertyHistory(tc.ID)
	require.NoError(t, err)
	require.Equal(t, "verified", h.Findings[0].State)
	require.Equal(t, "B", h.Decisions[0].Build)
	signals, err := s.propertySignals()
	require.NoError(t, err)
	require.NotNil(t, signals[tc.ID])
	require.Equal(t, "FAIL", signals[tc.ID].Status)
	require.Equal(t, "A", signals[tc.ID].Build)
	require.NoError(t, s.RemovePropertyReport(passing.RunID, "admin", "withdrawn"))
	removed := filepath.Join(t.TempDir(), "removed.db")
	require.NoError(t, s.BackupToFile(removed))
	require.NoError(t, s.RestoreDatabase(removed))
	_, _, err = s.ImportPropertyReport(rp, "ci")
	require.ErrorIs(t, err, ErrEvidenceRemoved)
	_, err = s.PropertyResult(passing.ResultIDs[0])
	require.ErrorIs(t, err, ErrEvidenceRemoved)
	h, err = s.PropertyHistory(tc.ID)
	require.NoError(t, err)
	require.Equal(t, "open", h.Findings[0].State)
	require.Equal(t, "Evidence removed", h.Decisions[0].Reason)
	rp.ReportID = "new"
	next := importReport(t, s, rp)
	require.NoError(t, verify(next.ResultIDs[0], ""))
	r.ReportID = "recurrence"
	r.ExecutedAt = rp.ExecutedAt.Add(time.Minute)
	importReport(t, s, r)
	require.Error(t, verify(next.ResultIDs[0], ""))
	require.NoError(t, s.RemovePropertyReport(orig.RunID, "admin", "remove input"))
	_, err = s.PropertyResult(next.ResultIDs[0])
	require.ErrorIs(t, err, ErrEvidenceRemoved)
	t.Setenv("TTGO_PROPERTY_REPORTS", "false")
	_, _, err = s.ImportPropertyReport(r, "ci")
	require.ErrorIs(t, err, ErrReportsOff)
	h, err = s.PropertyHistory(tc.ID)
	require.NoError(t, err)
	require.Equal(t, "open", h.Findings[0].State)
	require.False(t, h.Enabled)
}

func TestInvalidPropertyReports(t *testing.T) {
	s, _, r := reportFixture(t)
	for _, mutate := range []func(*PropertyReport){
		func(r *PropertyReport) { r.Results = nil },
		func(r *PropertyReport) { r.ExecutedAt = time.Time{} },
		func(r *PropertyReport) { r.Results = append(r.Results, r.Results[0]) },
		func(r *PropertyReport) { r.Results[0].GoalRevision = "unknown" },
		func(r *PropertyReport) { r.Results[0].Exploration.Goals["retry"] = 14 },
		func(r *PropertyReport) { r.Results[0].Exploration.Goals["other"] = 0 },
		func(r *PropertyReport) {
			r.Results[0].Example = json.RawMessage(`{"kind":"credit","input":[null],"expected":1,"actual":2}`)
		},
		func(r *PropertyReport) {
			r.Results[0].Example = json.RawMessage(`{"kind":"integer","input":"9223372036854775808","expected":"9223372036854775808","actual":"0"}`)
		},
		func(r *PropertyReport) {
			e := &r.Results[0]
			e.Example = nil
			e.Status = "PASS"
			e.FailureType = ""
			e.Reason = ""
			e.Exploration.Reduction = ""
		},
		func(r *PropertyReport) {
			e := &r.Results[0]
			e.Example = nil
			e.Status = "SKIP"
			e.FailureType = ""
			e.Reason = "skipped"
			e.Exploration = &Exploration{Budget: 1}
		},
	} {
		b, _ := json.Marshal(r)
		var copy PropertyReport
		require.NoError(t, json.Unmarshal(b, &copy))
		mutate(&copy)
		_, _, err := s.ImportPropertyReport(copy, "ci")
		require.ErrorIs(t, err, ErrReportInvalid)
	}
}

func TestPropertyViewsAndReviewBoundaries(t *testing.T) {
	s, tc, r := reportFixture(t)
	req := &models.Requirement{Identifier: "REQ-A", Title: "Credit"}
	require.NoError(t, s.CreateRequirement(req))
	req.Title = "Credit once"
	_, err := s.UpdateRequirementChecked(req, "")
	require.NoError(t, err)
	var audits int64
	require.NoError(t, s.db.Model(&models.AuditLog{}).Where("action=?", "requirement:updated:"+req.ID).Count(&audits).Error)
	require.Equal(t, int64(1), audits)
	_, err = s.CreateLink(req.ID, tc.ID)
	require.NoError(t, err)
	orig := importReport(t, s, r)
	ev, err := s.PropertyResult(orig.ResultIDs[0])
	require.NoError(t, err)
	rp := replayReport(r, ev.ResultID)
	rp.Results[0].Setup = strings.Repeat("d", 64)
	review := importReport(t, s, rp)
	require.NoError(t, s.ReviewPropertyFinding(ev.FindingID, "tester", ReviewInput{State: "verified", ResultID: review.ResultIDs[0], Reason: "exact input", ComparisonReason: "empty initial state retained"}))
	rp.ReportID = "other-cause"
	rp.ExecutedAt = rp.ExecutedAt.Add(time.Minute)
	rp.Results[0].Setup = r.Results[0].Setup
	rp.Results[0].Status = "FAIL"
	rp.Results[0].Reason = "product-exception"
	rp.Results[0].FailureType = "product-exception"
	rp.Results[0].Example = json.RawMessage(`{"kind":"credit","input":[0,1,0],"expected":2}`)
	diff := importReport(t, s, rp)
	other, err := s.PropertyResult(diff.ResultIDs[0])
	require.NoError(t, err)
	require.Equal(t, "different failure", other.Comparison)
	require.NotEqual(t, ev.FindingID, other.FindingID)
	r.Results[0].Example = json.RawMessage(`{"kind":"credit","input":[0,0,1],"expected":2,"actual":3}`)
	r.ReportID = "different-order"
	another := importReport(t, s, r)
	ordered, err := s.PropertyResult(another.ResultIDs[0])
	require.NoError(t, err)
	require.NotEqual(t, ev.FindingID, ordered.FindingID)
	require.Error(t, s.ReviewPropertyFinding(ordered.FindingID, "qa", ReviewInput{State: "verified", ResultID: review.ResultIDs[0], Reason: "other input"}))
	require.NoError(t, s.ReviewPropertyFinding(ordered.FindingID, "qa", ReviewInput{State: "duplicate", ResultID: ordered.ResultID, PrimaryID: other.FindingID, Reason: "same issue"}))
	require.Error(t, s.ReviewPropertyFinding(other.FindingID, "qa", ReviewInput{State: "duplicate", ResultID: other.ResultID, PrimaryID: ordered.FindingID, Reason: "cycle"}))
	matrix, err := s.GetTraceabilityMatrix()
	require.NoError(t, err)
	require.Equal(t, 3, matrix.Rows[0].LinkedTestCases[0].Signal.OpenFindings)
	require.ErrorIs(t, s.ReviewPropertyFinding(ev.FindingID, "qa", ReviewInput{State: "verified", Reason: "old", ResultID: review.ResultIDs[0], ComparisonReason: "old setup"}), ErrReportInvalid)
	later := replayReport(r, ev.ResultID)
	later.ReportID = "later-pass"
	later.ExecutedAt = rp.ExecutedAt.Add(time.Minute)
	newer := importReport(t, s, later)
	require.NoError(t, s.ReviewPropertyFinding(ev.FindingID, "qa", ReviewInput{State: "verified", Reason: "newer", ResultID: newer.ResultIDs[0]}))
	require.NoError(t, s.ReviewPropertyFinding(other.FindingID, "qa", ReviewInput{State: "accepted exception", ResultID: other.ResultID, Reason: "reviewed"}))
	for i := 0; i < 12; i++ {
		r.ReportID = fmt.Sprintf("delayed-%02d", i)
		r.ExecutedAt = r.ExecutedAt.Add(time.Second)
		e := &r.Results[0]
		if i%2 == 0 {
			e.Status = "PASS"
			e.Reason = ""
			e.FailureType = ""
			e.Example = nil
			e.Exploration = &Exploration{Budget: 2, Accepted: 2}
		} else {
			e.Status = "ERROR"
			e.Reason = "setup"
			e.Exploration = &Exploration{Budget: 2}
		}
		importReport(t, s, r)
	}
	flaky, err := s.DetectFlakyTests(0.1)
	require.NoError(t, err)
	require.Empty(t, flaky)
	switches, err := s.DetectFlakyTestsSwitchMethod(r.ExecutedAt.Add(-time.Hour), time.Now(), "", 30, 10)
	require.NoError(t, err)
	require.Empty(t, switches)
	signals, err := s.propertySignals()
	require.NoError(t, err)
	require.NotNil(t, signals[tc.ID])
	require.Equal(t, "ERROR", signals[tc.ID].Status)
	require.Equal(t, 1, signals[tc.ID].OpenFindings)
}

func TestPropertyAllocationFailureNeedsMatchingCreditTotals(t *testing.T) {
	s, tc, report := reportFixture(t)
	e := &report.Results[0]
	e.Reason, e.FailureType = "credit-allocation", "credit-allocation"
	for _, example := range []string{
		"",
		`{"kind":"credit","input":[2,0,2],"expected":2,"actual":3}`,
		`{"kind":"credit","input":[2,0,2],"expected":2}`,
		`{"kind":"integer","input":"2","expected":"2","actual":"2"}`,
	} {
		e.Example = json.RawMessage(example)
		_, _, err := s.ImportPropertyReport(report, "ci")
		require.ErrorIs(t, err, ErrReportInvalid)
	}
	e.Example = json.RawMessage(`{"kind":"credit","input":[0,1,0],"expected":2,"actual":2}`)
	e.FailureType, e.Reason = "mismatch", "mismatch"
	_, _, err := s.ImportPropertyReport(report, "ci")
	require.ErrorIs(t, err, ErrReportInvalid)
	e.FailureType, e.Reason = "credit-allocation", "credit-allocation"
	first := importReport(t, s, report)
	replay := replayReport(report, first.ResultIDs[0])
	replay.Results[0].Status = "FAIL"
	replay.Results[0].Reason, replay.Results[0].FailureType = e.Reason, e.FailureType
	failed := importReport(t, s, replay)
	got, err := s.PropertyResult(failed.ResultIDs[0])
	require.NoError(t, err)
	require.Equal(t, "reproduced", got.Comparison)
	corrected := replayReport(report, first.ResultIDs[0])
	corrected.ReportID = "corrected"
	corrected.ExecutedAt = replay.ExecutedAt.Add(time.Minute)
	passed := importReport(t, s, corrected)
	h, err := s.PropertyHistory(tc.ID)
	require.NoError(t, err)
	require.Len(t, h.Findings, 1)
	require.Equal(t, "open", h.Findings[0].State)
	require.NoError(t, s.ReviewPropertyFinding(h.Findings[0].ID, "qa", ReviewInput{
		State: "verified", ResultID: passed.ResultIDs[0], Reason: "Each ID paid once",
	}))
}
