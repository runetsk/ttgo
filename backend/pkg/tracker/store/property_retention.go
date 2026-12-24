package store

import (
	"encoding/json"
	"errors"
	"strings"
	"time"
	"ttgo/pkg/tracker/models"

	"gorm.io/gorm"
)

var ErrImpactChanged = errors.New("removal impact changed, preview it again")

type RemovalItem struct {
	RunID    string `json:"run_id"`
	ResultID string `json:"result_id"`
	Name     string `json:"name"`
	Build    string `json:"build"`
	Mode     string `json:"mode"`
	Support  string `json:"support,omitempty"`
}
type FindingTransition struct {
	FindingID string `json:"finding_id"`
	Previous  string `json:"previous"`
	Next      string `json:"next"`
}
type RemovalImpact struct {
	Transitions []FindingTransition `json:"transitions"`
	Items       []RemovalItem       `json:"items"`
	Revision    string              `json:"revision"`
}

func (s *Store) PropertyRemovalImpact(id string) (RemovalImpact, error) {
	var impact RemovalImpact
	err := s.db.Transaction(func(tx *gorm.DB) error {
		var err error
		impact, err = removalImpact(tx, id)
		return err
	})
	return impact, err
}
func removalImpact(tx *gorm.DB, id string) (RemovalImpact, error) {
	var impact RemovalImpact
	err := tx.Raw(`WITH RECURSIVE affected(result_id) AS (
 SELECT result_id FROM property_evidences WHERE run_id=? AND removed=false
 UNION
 SELECT e.result_id FROM property_evidences e JOIN affected a
 ON json_extract(e.execution,'$.original_id')=a.result_id WHERE e.removed=false
 )
 SELECT e.run_id,e.result_id,r.test_name_snapshot AS name,e.build,e.mode,f.state AS support
 FROM affected a JOIN property_evidences e USING(result_id)
 JOIN run_results r ON r.id=e.result_id LEFT JOIN property_findings f ON f.support_id=e.result_id
 ORDER BY e.run_id,e.result_id`, id).Scan(&impact.Items).Error
	if err != nil {
		return impact, err
	}
	if len(impact.Items) == 0 {
		return impact, ErrEvidenceRemoved
	}
	ids := make([]string, 0, len(impact.Items))
	for _, item := range impact.Items {
		ids = append(ids, item.ResultID)
	}
	// A primary losing its last occurrence reopens linked findings even
	// when none of their own results are being removed.
	encoded, _ := json.Marshal(ids)
	err = tx.Raw(`WITH affected AS (SELECT value AS id FROM json_each(?)),
    lost AS (SELECT DISTINCT e.finding_id AS id FROM property_evidences e JOIN affected a ON a.id=e.result_id
      WHERE e.finding_id<>'' AND NOT EXISTS (SELECT 1 FROM property_evidences x
        WHERE x.finding_id=e.finding_id AND NOT x.removed AND x.result_id NOT IN (SELECT id FROM affected)))
    SELECT f.id AS finding_id,f.state AS previous,
       CASE WHEN f.id IN (SELECT id FROM lost) THEN 'withdrawn' ELSE 'open' END AS next
    FROM property_findings f WHERE f.id IN (SELECT id FROM lost) OR f.primary_id IN (SELECT id FROM lost)
      OR f.support_id IN (SELECT id FROM affected) ORDER BY f.id`, string(encoded)).Scan(&impact.Transitions).Error
	if err != nil {
		return impact, err
	}
	impact.Revision = digestOf(impact)
	return impact, nil
}

// Recompute only after the entire tree has been redacted. A removed replay
// may itself be the most recent failing occurrence.
func repairOccurrence(tx *gorm.DB, id, resultID, actor, reason string, at time.Time) error {
	var f PropertyFinding
	if err := tx.First(&f, "id=?", id).Error; err != nil {
		return err
	}
	var latest PropertyEvidence
	err := tx.Where("finding_id=? AND removed=false", id).Order("executed_at DESC,report_id DESC").First(&latest).Error
	if err == nil {
		f.LastFailure = latest.ExecutedAt
		f.LastReport = latest.ReportID
		return tx.Save(&f).Error
	}
	if !errors.Is(err, gorm.ErrRecordNotFound) {
		return err
	}
	if f.State == "withdrawn" {
		return nil
	}
	f.State = "withdrawn"
	f.PrimaryID = ""
	f.SupportID = ""
	f.LastFailure = time.Time{}
	f.LastReport = ""
	f.DecisionAt = at
	if err := tx.Save(&f).Error; err != nil {
		return err
	}
	if err := tx.Create(&PropertyDecision{FindingID: id, Actor: actor, CreatedAt: f.DecisionAt, ReviewInput: ReviewInput{State: "withdrawn", Reason: reason, ResultID: resultID}}).Error; err != nil {
		return err
	}
	var children []PropertyFinding
	if err := tx.Where("primary_id=?", id).Find(&children).Error; err != nil {
		return err
	}
	for _, c := range children {
		if err := c.reopenAt(tx, c.SupportID, "Primary evidence withdrawn", actor, at); err != nil {
			return err
		}
		if err := tx.Save(&c).Error; err != nil {
			return err
		}
	}
	return nil
}

func repairWithdrawnFindings(db *gorm.DB) error {
	return db.Transaction(func(tx *gorm.DB) error {
		var rows []PropertyEvidence
		if err := tx.Table("property_evidences e").Select("e.finding_id,e.result_id").
			Joins("JOIN property_findings f ON e.finding_id=f.id AND e.report_id=f.last_report").
			Where("e.removed AND f.state<>'withdrawn'").Scan(&rows).Error; err != nil {
			return err
		}
		for _, row := range rows {
			if err := repairOccurrence(tx, row.FindingID, row.ResultID, "system", "Previously withdrawn evidence", time.Now().UTC()); err != nil {
				return err
			}
		}
		return nil
	})
}

func hydrateAudit(tx *gorm.DB, h *PropertyHistory, caseID string) error {
	var receipts []PropertyReceipt
	if err := tx.Where("run_id IN (?)", tx.Model(&PropertyEvidence{}).Select("run_id").Where("case_id=?", caseID)).Find(&receipts).Error; err != nil {
		return err
	}
	names := map[string]string{}
	var users []models.User
	if err := tx.Select("id,display_name").Find(&users).Error; err != nil {
		return err
	}
	for _, u := range users {
		names[u.ID] = u.DisplayName
	}
	label := func(id string) string {
		if names[id] != "" {
			return names[id] + " (" + id + ")"
		}
		return id
	}
	byRun := map[string]PropertyReceipt{}
	for _, r := range receipts {
		byRun[r.RunID] = r
	}
	for i := range h.Evidence {
		ev := &h.Evidence[i]
		ev.filterStarterCounts()
		ev.RetiredBy = label(ev.RetiredBy)
		r := byRun[ev.RunID]
		ev.Publisher = r.Publisher
		if ev.Publisher == "" {
			ev.Publisher = label(r.Actor)
		}
		ev.RemovedAt = r.RemovedAt
		ev.RemovedBy = label(r.RemovedBy)
		ev.RemovalReason = r.RemovalReason
	}
	for i := range h.Decisions {
		h.Decisions[i].ActorName = label(h.Decisions[i].Actor)
	}
	return nil
}

// RestoreDatabase drains requests first. Carry withdrawal receipts forward
// even when a backup predates the report, so a retry cannot recreate it.
func (s *Store) reapplyWithdrawals(receipts []PropertyReceipt) error {
	for _, r := range receipts {
		var restored PropertyReceipt
		err := s.db.First(&restored, "source=? AND report_id=?", r.Source, r.ReportID).Error
		if errors.Is(err, gorm.ErrRecordNotFound) {
			if err := s.db.Create(&r).Error; err != nil {
				return err
			}
			continue
		}
		if err != nil {
			return err
		}
		if restored.RemovedAt == nil {
			if err := s.removeReportAt(restored.RunID, r.RemovedBy, r.RemovalReason, "", *r.RemovedAt); err != nil {
				return err
			}
		}
		// Restoring a parent can already have withdrawn its replays. Preserve
		// every original receipt so the whole tree shares its audit time.
		if err := s.db.Model(&restored).Updates(map[string]any{
			"removed_at": r.RemovedAt, "removed_by": r.RemovedBy, "removal_reason": r.RemovalReason,
		}).Error; err != nil {
			return err
		}
	}
	return nil
}

// Retire just the current exploration. Earlier results remain historical.
// A newer execution automatically puts the scope back in the current view.
func (s *Store) RetirePropertyScope(id, actor, reason string) error {
	if !PropertyReportsEnabled() {
		return ErrReportsOff
	}
	reason = strings.TrimSpace(reason)
	if actor == "" || reason == "" || len(reason) > 1000 {
		return invalid("give a reason for retiring this scope")
	}
	return s.db.Transaction(func(tx *gorm.DB) error {
		res := tx.Exec(`UPDATE property_evidences AS e SET retired_at=?,retired_by=?,retirement_reason=?
          WHERE result_id=? AND retired_at IS NULL AND (mode='explore' OR removed)
          AND NOT EXISTS(SELECT 1 FROM property_evidences x WHERE x.case_id=e.case_id AND x.source=e.source
             AND x.environment=e.environment AND x.mode='explore' AND (NOT x.removed OR x.retired_at IS NOT NULL)
             AND coalesce(x.scope_rule,'')=coalesce(e.scope_rule,'')
             AND (e.removed OR x.executed_at>e.executed_at OR (x.executed_at=e.executed_at AND x.report_id>e.report_id)))`,
			time.Now().UTC(), actor, reason, id)
		if res.Error != nil {
			return res.Error
		}
		if res.RowsAffected != 1 {
			return invalid("refresh and select the latest exploration, or a withdrawal if the scope is empty")
		}
		return nil
	})
}

func (s *Store) PropertyChangeCases(findingID, runID, resultID string) ([]string, error) {
	var ids []string
	err := s.db.Model(&PropertyEvidence{}).Distinct("case_id").Where("(finding_id=? AND finding_id<>'') OR run_id=? OR result_id=?", findingID, runID, resultID).Pluck("case_id", &ids).Error
	return ids, err
}
