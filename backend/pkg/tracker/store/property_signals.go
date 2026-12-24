package store

import (
	"ttgo/pkg/tracker/models"
)

// Each compact view uses the same latest-per-scope rows as the case view.
// Never count a mixed or qualified pass as an unqualified green result.
func (s *Store) propertySignals() (map[string]*models.PropertySignal, error) {
	var rows []*models.PropertySignal
	err := s.db.Raw(`SELECT t.id case_id,
 (SELECT count(*) FROM property_findings f WHERE f.case_id=t.id AND f.state IN ('open','duplicate')) open_findings,
 (SELECT count(*) FROM property_findings f WHERE f.case_id=t.id AND f.state='accepted exception') exceptions,
 (SELECT count(*) FROM property_findings f WHERE f.case_id=t.id AND f.state='incorrect rule') retired_rules,
 EXISTS(SELECT 1 FROM property_evidences x WHERE x.case_id=t.id AND x.removed) removed,
 EXISTS(SELECT 1 FROM property_evidences x WHERE x.case_id=t.id AND x.removed AND NOT EXISTS (
 SELECT 1 FROM property_evidences retired JOIN property_receipts receipt ON receipt.run_id=x.run_id
 WHERE retired.case_id=x.case_id AND retired.source=x.source AND retired.environment=x.environment
 AND coalesce(retired.scope_rule,'')=coalesce(x.scope_rule,'') AND retired.retired_at IS NOT NULL
 AND (retired.retired_at>=receipt.removed_at OR retired.executed_at>=x.executed_at
 -- Dependent replays share the original report's withdrawal timestamp.
 OR EXISTS(SELECT 1 FROM property_receipts original WHERE original.run_id=retired.run_id
 AND original.removed_at=receipt.removed_at))) AND NOT EXISTS (
 SELECT 1 FROM property_evidences y WHERE y.case_id=x.case_id AND y.source=x.source AND y.environment=x.environment
 AND y.mode='explore' AND NOT y.removed AND y.executed_at>x.executed_at
 AND json_extract(y.execution,'$.rule_revision')=json_extract(t.property,'$.rule_revision')
 AND (y.retired_at IS NOT NULL OR (json_extract(y.execution,'$.status')='PASS'
 AND json_extract(y.execution,'$.goal_revision')=json_extract(t.property,'$.goal_revision'))))) pending_removal,
 EXISTS(SELECT 1 FROM property_evidences x WHERE x.case_id=t.id AND x.mode='explore'
 AND json_extract(x.execution,'$.rule_revision')<>json_extract(t.property,'$.rule_revision')) historical
 FROM test_cases t WHERE t.kind='property'`).Scan(&rows).Error
	if err != nil {
		return nil, err
	}
	out := make(map[string]*models.PropertySignal, len(rows))
	for _, row := range rows {
		row.NeedsReview = row.OpenFindings+row.Exceptions+row.RetiredRules > 0 || row.PendingRemoval
		out[row.CaseID] = row
	}
	var latest []PropertyEvidence
	err = s.db.Raw(`WITH ranked AS (
 SELECT e.result_id,row_number() OVER (PARTITION BY e.case_id,e.source,e.environment
 ORDER BY e.executed_at DESC,e.report_id DESC) pos
 FROM property_evidences e JOIN test_cases t ON t.id=e.case_id
 WHERE e.mode='explore' AND (NOT e.removed OR e.retired_at IS NOT NULL)
 AND e.scope_rule=json_extract(t.property,'$.rule_revision'))
 SELECT e.*,json_extract(t.property,'$.goal_revision') AS current_goals
 FROM ranked JOIN property_evidences e USING(result_id) JOIN test_cases t ON t.id=e.case_id
 WHERE ranked.pos=1 AND e.retired_at IS NULL ORDER BY e.executed_at DESC,e.report_id DESC,e.source`).Scan(&latest).Error
	if err != nil {
		return nil, err
	}
	for _, ev := range latest {
		row := out[ev.CaseID]
		if row == nil {
			continue
		}
		ev.filterStarterCounts()
		e := ev.Execution
		scope := models.PropertyScope{Source: ev.Source, Environment: ev.Environment, Build: ev.Build, ExecutedAt: ev.ExecutedAt, Status: string(e.Status), HistoricalGoals: e.GoalRevision != ev.CurrentGoals}
		if e.Status != models.StatusSkip && ev.Definition != nil && e.Exploration != nil {
			for _, g := range ev.Definition.Goals {
				if count, ok := e.Exploration.Goals[g.Key]; !ok {
					scope.Unreported++
				} else if count < g.Minimum {
					scope.Missed++
				}
			}
		}
		if len(row.Scopes) == 0 {
			row.Source, row.Environment, row.Build, row.Status = scope.Source, scope.Environment, scope.Build, scope.Status
			row.ExecutedAt = &scope.ExecutedAt
			row.HistoricalGoals = scope.HistoricalGoals
		} else if row.Status != scope.Status {
			row.NeedsReview = true
		}
		if scope.Missed+scope.Unreported > 0 || scope.HistoricalGoals {
			row.NeedsReview = true
		}
		row.Scopes = append(row.Scopes, scope)
	}
	return out, nil
}
