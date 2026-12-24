package store

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"ttgo/pkg/tracker/models"

	"gorm.io/gorm"
)

var ErrPropertyReadOnly = errors.New("property authoring is disabled")
var ErrUnknownRevision = errors.New("unknown property revision pair")

func PropertyAuthoringEnabled() bool {
	return os.Getenv("TTGO_PROPERTY_AUTHORING") == "true"
}

// A legacy update can omit the entire definition. Supplied definitions replace
// the complete value, including goals. A restore must supply the original kind.
func patchDefinition(tx *gorm.DB, tc *models.TestCase, updates map[string]any, restore bool) error {
	var current models.TestCase
	if err := tx.Select("kind").First(&current, "id = ?", tc.ID).Error; err != nil {
		return err
	}
	if tc.Kind != "" && tc.Kind != current.Kind {
		return fmt.Errorf("%w: case kind is immutable", models.ErrInvalidProperty)
	}
	tc.Kind = current.Kind
	if !restore && tc.Property == nil && (tc.Kind == models.KindExample || len(tc.Steps) == 0) {
		return nil
	}
	if err := tc.NormalizeDefinition(); err != nil {
		return err
	}
	if tc.Property == nil {
		return nil
	}
	if !PropertyAuthoringEnabled() {
		return ErrPropertyReadOnly
	}
	// GORM map updates bypass the JSON serializer used by Create.
	raw, err := json.Marshal(tc.Property)
	if err != nil {
		return err
	}
	updates["property"] = string(raw)
	return nil
}

type PropertyBinding struct {
	CaseID       string `json:"case_id"`
	RuleRevision string `json:"rule_revision"`
	GoalRevision string `json:"goal_revision"`
}

type ResolvedProperty struct {
	CaseName string `json:"case_name"`
	// Only included for historical pairs. Otherwise Property is already current.
	CurrentProperty *models.PropertyDefinition `json:"current_property,omitempty"`
	CaseID          string                     `json:"case_id"`
	Property        *models.PropertyDefinition `json:"property"`
	HistoricalRule  bool                       `json:"historical_rule"`
	HistoricalGoals bool                       `json:"historical_goals"`
}

// ResolveProperties is read-only. A rule and goal revision must have coexisted
// on this case. Manual results and pending run entries play no part in lookup.
func (s *Store) ResolveProperties(bindings []PropertyBinding) ([]ResolvedProperty, error) {
	out := make([]ResolvedProperty, 0, len(bindings))
	err := s.db.Transaction(func(tx *gorm.DB) error {
		for i, b := range bindings {
			unknown := func() error { return fmt.Errorf("bindings[%d] (case_id %q): %w", i, b.CaseID, ErrUnknownRevision) }
			var tc models.TestCase
			err := tx.Select("id", "name", "property").First(&tc, "id = ? AND kind = ?", b.CaseID, models.KindProperty).Error
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return unknown()
			}
			if err != nil {
				return err
			}
			if tc.Property == nil || b.RuleRevision == "" || b.GoalRevision == "" {
				return unknown()
			}
			item := ResolvedProperty{
				CaseID:          tc.ID,
				CaseName:        tc.Name,
				Property:        tc.Property,
				HistoricalRule:  tc.Property.RuleRevision != b.RuleRevision,
				HistoricalGoals: tc.Property.GoalRevision != b.GoalRevision,
			}
			if item.HistoricalRule || item.HistoricalGoals {
				var v models.TestCaseVersion
				err := tx.Select("snapshot").
					Where("test_case_id = ?", tc.ID).
					Where("json_extract(snapshot, '$.property.rule_revision') = ?", b.RuleRevision).
					Where("json_extract(snapshot, '$.property.goal_revision') = ?", b.GoalRevision).
					Order("created_at DESC").First(&v).Error
				if errors.Is(err, gorm.ErrRecordNotFound) {
					return unknown()
				}
				if err != nil {
					return err
				}
				var snap models.VersionSnapshot
				if err := json.Unmarshal([]byte(v.Snapshot), &snap); err != nil {
					return err
				}
				item.CurrentProperty = tc.Property
				item.Property = snap.Property
			}
			out = append(out, item)
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return out, nil
}
