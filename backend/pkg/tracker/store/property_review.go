package store

import (
	"encoding/json"
	"errors"
	"strings"
	"time"
	"ttgo/pkg/tracker/models"

	"github.com/google/uuid"
	"gorm.io/gorm"
)

type PropertyFinding struct {
	ID          string    `json:"id" gorm:"primaryKey"`
	CaseID      string    `json:"case_id" gorm:"index"`
	Fingerprint string    `json:"-" gorm:"uniqueIndex"`
	State       string    `json:"state"`
	LastFailure time.Time `json:"last_failure"`
	LastReport  string    `json:"last_report"`
	DecisionAt  time.Time `json:"decision_at"`
	SupportID   string    `json:"support_id,omitempty"`
	PrimaryID   string    `json:"primary_id,omitempty"`
}

type ReviewInput struct {
	PreviousDecision uint   `json:"previous_decision,omitempty" gorm:"-"`
	State            string `json:"state"`
	Reason           string `json:"reason"`
	ResultID         string `json:"result_id"`
	PrimaryID        string `json:"primary_id,omitempty"`
	ComparisonReason string `json:"comparison_reason,omitempty"`
}

type PropertyDecision struct {
	ActorName   string    `json:"actor_name,omitempty" gorm:"-"`
	ID          uint      `json:"id" gorm:"primaryKey"`
	FindingID   string    `json:"finding_id" gorm:"index"`
	Actor       string    `json:"actor"`
	CreatedAt   time.Time `json:"created_at"`
	Build       string    `json:"build"`
	ReviewInput `gorm:"embedded"`
}

func loadSample(tx *gorm.DB, id string) (*PropertyExample, error) {
	var data propertySample
	if err := tx.First(&data, "result_id=?", id).Error; err != nil {
		return nil, err
	}
	var x PropertyExample
	if err := json.Unmarshal(data.Data, &x); err != nil {
		return nil, err
	}
	return &x, nil
}

func (ev *PropertyEvidence) link(tx *gorm.DB, x *PropertyExample) error {
	e := ev.Execution
	if ev.Mode == "replay" {
		var original PropertyEvidence
		err := tx.First(&original, "result_id=?", e.OriginalID).Error
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return invalid("unknown original result")
		}
		if err != nil {
			return err
		}
		if original.Removed {
			return ErrEvidenceRemoved
		}
		prior := original.Execution
		if original.FindingID == "" || !original.HasExample || original.CaseID != ev.CaseID || prior.RuleRevision != e.RuleRevision || original.Source != ev.Source || original.Environment != ev.Environment {
			return invalid("incompatible replay origin")
		}
		if !ev.ExecutedAt.After(original.ExecutedAt) {
			return invalid("replay must be later than its original, check runner clocks")
		}
		sample, err := loadSample(tx, original.ResultID)
		if err != nil {
			return err
		}
		if x.Kind != sample.Kind || string(x.Input) != string(sample.Input) || string(x.Expected) != string(sample.Expected) {
			return invalid("replay must use exact ordered input and expectation")
		}
		ev.ReplayOf = original.FindingID
		if e.Status != models.StatusPass {
			var origin PropertyFinding
			if err := tx.First(&origin, "id=?", ev.ReplayOf).Error; err != nil {
				return err
			}
			if origin.State == "verified" && !ev.ExecutedAt.Before(origin.DecisionAt) {
				if err := origin.reopen(tx, ev.ResultID, "New unsuccessful replay", "system"); err != nil {
					return err
				}
				if err := tx.Save(&origin).Error; err != nil {
					return err
				}
			}
		}
		switch {
		case e.Status == models.StatusError:
			ev.Comparison = "inconclusive"
		case prior.Check != e.Check || prior.Setup != e.Setup || prior.Framework != e.Framework || prior.Version != e.Version:
			ev.Comparison = "needs review"
		case e.Status == models.StatusPass:
			ev.Comparison = "compatible"
		case e.FailureType != prior.FailureType:
			ev.Comparison = "different failure"
		default:
			ev.Comparison = "reproduced"
		}
	}
	if e.Status != models.StatusFail {
		return nil
	}
	var key any = ev.ResultID
	if x != nil {
		key = []any{x.Kind, x.Input}
	}
	fingerprint := digestOf([]any{ev.Source, ev.Environment, ev.CaseID, e.RuleRevision, e.Check, e.Setup, e.FailureType, key})
	var f PropertyFinding
	err := tx.First(&f, "fingerprint=?", fingerprint).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		f = PropertyFinding{ID: uuid.NewString(), CaseID: ev.CaseID, Fingerprint: fingerprint, State: "open"}
	} else if err != nil {
		return err
	}
	ev.FindingID = f.ID
	if ev.ExecutedAt.Before(f.LastFailure) || (ev.ExecutedAt.Equal(f.LastFailure) && ev.ReportID <= f.LastReport) {
		return nil
	}
	f.LastFailure = ev.ExecutedAt
	f.LastReport = ev.ReportID
	if f.State != "open" && (f.State != "verified" || !ev.ExecutedAt.Before(f.DecisionAt)) {
		if err := f.reopen(tx, ev.ResultID, "Later violation", "system"); err != nil {
			return err
		}
	}
	return tx.Save(&f).Error
}

func (f *PropertyFinding) reopen(tx *gorm.DB, resultID, reason, actor string) error {
	return f.reopenAt(tx, resultID, reason, actor, time.Now().UTC())
}

func (f *PropertyFinding) reopenAt(tx *gorm.DB, resultID, reason, actor string, at time.Time) error {
	f.State = "open"
	f.SupportID = ""
	f.PrimaryID = ""
	f.DecisionAt = time.Time{}
	return tx.Create(&PropertyDecision{FindingID: f.ID, Actor: actor, CreatedAt: at, ReviewInput: ReviewInput{State: "open", Reason: reason, ResultID: resultID}}).Error
}

// Take the SQLite write lock before reading a disposition or its supporting
// result. Competing reviewers and incoming failures must see one another.
func lockFinding(tx *gorm.DB, id string) error {
	return tx.Exec("UPDATE property_findings SET state=state WHERE id=?", id).Error
}

func (s *Store) ReviewPropertyFinding(id, actor string, in ReviewInput) error {
	if !PropertyReportsEnabled() {
		return ErrReportsOff
	}
	in.Reason = strings.TrimSpace(in.Reason)
	in.ComparisonReason = strings.TrimSpace(in.ComparisonReason)
	if actor == "" || in.Reason == "" || len(in.Reason) > 1000 || len(in.ComparisonReason) > 1000 {
		return invalid("supply a short review reason")
	}
	return s.db.Transaction(func(tx *gorm.DB) error {
		if err := lockFinding(tx, id); err != nil {
			return err
		}
		var f PropertyFinding
		if err := tx.First(&f, "id=?", id).Error; err != nil {
			return err
		}
		var ev PropertyEvidence
		if err := tx.First(&ev, "result_id=?", in.ResultID).Error; err != nil {
			return err
		}
		if ev.Removed {
			return ErrEvidenceRemoved
		}
		if in.State == "open" {
			if f.State == "withdrawn" || f.State == "open" || f.SupportID != in.ResultID || in.PreviousDecision == 0 {
				return invalid("review the current decision before reopening")
			}
			var latest PropertyDecision
			if err := tx.Where("finding_id=?", id).Order("id DESC").First(&latest).Error; err != nil {
				return err
			}
			if latest.ID != in.PreviousDecision {
				return invalid("decision changed, refresh before reopening")
			}
			if err := f.reopen(tx, in.ResultID, in.Reason, actor); err != nil {
				return err
			}
			return tx.Save(&f).Error
		}
		if f.State != "open" && f.State != "duplicate" {
			return invalid("finding already reviewed")
		}
		now := time.Now().UTC()
		f.DecisionAt = f.LastFailure
		if in.State != "duplicate" && in.PrimaryID != "" {
			return invalid("unexpected primary")
		}
		if in.State == "verified" {
			if ev.ReplayOf != id || ev.Execution.Status != models.StatusPass || !ev.ExecutedAt.After(f.LastFailure) || (ev.Comparison != "compatible" && (ev.Comparison != "needs review" || in.ComparisonReason == "")) {
				return invalid("provide a newer matching passing replay and explain any changed check, setup or runner")
			}
			var newer int64
			if err := tx.Model(&PropertyEvidence{}).Where("replay_of=? AND NOT removed AND executed_at>=? AND json_extract(execution,'$.status')<>'PASS'", id, ev.ExecutedAt).Count(&newer).Error; err != nil {
				return err
			}
			if newer > 0 {
				return invalid("review the newer unsuccessful replay and rerun the input")
			}
			f.DecisionAt = ev.ExecutedAt
		} else {
			if ev.FindingID != id || !ev.ExecutedAt.Equal(f.LastFailure) || ev.ReportID != f.LastReport {
				return invalid("review the latest occurrence")
			}
			switch in.State {
			case "duplicate":
				var primary PropertyFinding
				if err := tx.First(&primary, "id=?", in.PrimaryID).Error; err != nil {
					if errors.Is(err, gorm.ErrRecordNotFound) {
						return invalid("unknown primary finding")
					}
					return err
				}
				if primary.CaseID != f.CaseID || primary.State != "open" || f.State == "duplicate" {
					return invalid("choose an open primary for this case")
				}
				var linked PropertyEvidence
				if err := tx.First(&linked, "finding_id=? AND report_id=? AND removed=false", primary.ID, primary.LastReport).Error; err != nil {
					return err
				}
				if linked.Source != ev.Source || linked.Environment != ev.Environment || linked.Execution.RuleRevision != ev.Execution.RuleRevision {
					return invalid("primary must match the source, environment and rule")
				}
				var count int64
				if err := tx.Model(&PropertyFinding{}).Where("primary_id=?", id).Count(&count).Error; err != nil {
					return err
				}
				if primary.ID == f.ID || primary.State == "duplicate" || count > 0 {
					return invalid("choose a distinct primary finding, without chains")
				}
			case "incorrect rule", "accepted exception":
			default:
				return invalid("unknown disposition")
			}
		}
		f.State = in.State
		f.PrimaryID = in.PrimaryID
		f.SupportID = in.ResultID
		if err := tx.Save(&f).Error; err != nil {
			return err
		}
		return tx.Create(&PropertyDecision{FindingID: id, Actor: actor, CreatedAt: now, Build: ev.Build, ReviewInput: in}).Error
	})
}

// A replay contains a copy of the approved input. Removing an original must
// also withdraw its descendants, but never an independent occurrence.
func (s *Store) RemovePropertyReport(runID, actor, reason string) error {
	return s.RemoveReviewedReport(runID, actor, reason, "")
}
func (s *Store) RemoveReviewedReport(runID, actor, reason, preview string) error {
	return s.removeReportAt(runID, actor, reason, preview, time.Now().UTC())
}

func (s *Store) removeReportAt(runID, actor, reason, preview string, now time.Time) error {
	reason = strings.TrimSpace(reason)
	if actor == "" || reason == "" || len(reason) > 1000 {
		return invalid("record a removal reason")
	}
	return s.db.Transaction(func(tx *gorm.DB) error {
		if err := tx.Exec("UPDATE property_receipts SET status=status WHERE run_id=?", runID).Error; err != nil {
			return err
		}
		if preview != "" {
			impact, err := removalImpact(tx, runID)
			if err != nil {
				return err
			}
			if preview != impact.Revision {
				return ErrImpactChanged
			}
		}
		pending := []string{runID}
		affected := map[string]string{}
		for len(pending) > 0 {
			id := pending[0]
			pending = pending[1:]
			res := tx.Model(&PropertyReceipt{}).Where("run_id=? AND removed_at IS NULL", id).Updates(map[string]any{"removed_at": now, "notify_pending": false, "removed_by": actor, "removal_reason": reason, "digest": ""})
			if res.Error != nil {
				return res.Error
			}
			if res.RowsAffected == 0 {
				return ErrEvidenceRemoved
			}
			var rows []PropertyEvidence
			if err := tx.Where("run_id=?", id).Find(&rows).Error; err != nil {
				return err
			}
			for _, ev := range rows {
				var children []string
				if err := tx.Model(&PropertyEvidence{}).Where("removed=false AND json_extract(execution,'$.original_id')=?", ev.ResultID).Pluck("run_id", &children).Error; err != nil {
					return err
				}
				pending = append(pending, children...)
				if err := tx.Delete(&propertySample{}, "result_id=?", ev.ResultID).Error; err != nil {
					return err
				}
				if ev.FindingID != "" {
					affected[ev.FindingID] = ev.ResultID
				}
				var findings []PropertyFinding
				if err := tx.Where("support_id=?", ev.ResultID).Find(&findings).Error; err != nil {
					return err
				}
				for _, f := range findings {
					if err := f.reopenAt(tx, ev.ResultID, "Evidence removed", actor, now); err != nil {
						return err
					}
					if err := tx.Save(&f).Error; err != nil {
						return err
					}
				}
				if err := tx.Model(&ev).Updates(map[string]any{"removed": true, "has_example": false, "execution": nil, "definition": nil, "comparison": ""}).Error; err != nil {
					return err
				}
			}
		}
		for fid, rid := range affected {
			if err := repairOccurrence(tx, fid, rid, actor, reason, now); err != nil {
				return err
			}
		}
		return nil
	})
}

type PropertyHistory struct {
	Evidence  []PropertyEvidence `json:"evidence"`
	Findings  []PropertyFinding  `json:"findings"`
	Decisions []PropertyDecision `json:"decisions"`
	Enabled   bool               `json:"enabled"`
}

func (s *Store) PropertyHistory(caseID string) (PropertyHistory, error) {
	h := PropertyHistory{Enabled: PropertyReportsEnabled()}
	err := s.db.Transaction(func(tx *gorm.DB) error {
		if err := tx.Where("case_id=?", caseID).Order("executed_at DESC, report_id DESC, source").Find(&h.Evidence).Error; err != nil {
			return err
		}
		if err := tx.Where("case_id=?", caseID).Order("last_failure DESC, id").Find(&h.Findings).Error; err != nil {
			return err
		}
		if err := tx.Where("finding_id IN (?)", tx.Model(&PropertyFinding{}).Select("id").Where("case_id=?", caseID)).Order("id desc").Find(&h.Decisions).Error; err != nil {
			return err
		}
		return hydrateAudit(tx, &h, caseID)
	})
	return h, err
}

func (s *Store) PropertyResult(id string) (PropertyEvidence, error) {
	var ev PropertyEvidence
	err := s.db.Transaction(func(tx *gorm.DB) error {
		if err := tx.First(&ev, "result_id=?", id).Error; err != nil {
			return err
		}
		if ev.Removed {
			return ErrEvidenceRemoved
		}
		ev.filterStarterCounts()
		if ev.HasExample {
			x, err := loadSample(tx, id)
			if err != nil {
				return err
			}
			ev.Execution.Example, err = json.Marshal(x)
			return err
		}
		return nil
	})
	return ev, err
}
