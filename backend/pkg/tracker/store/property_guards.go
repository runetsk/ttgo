package store

import (
	"fmt"
	"gorm.io/gorm"
)

// Cover all generic writers, including bulk operations, retries, folder
// cascades and case unlinking. Triage, defect links and comments stay usable.
// The receipt is sealed only after the last result is written.
func installPropertyGuards(db *gorm.DB) error {
	for _, guard := range []struct{ name, event, column string }{
		{"add", "INSERT ON run_results", "NEW.test_run_id"},
		{"remove", "DELETE ON run_results", "OLD.test_run_id"},
		{"facts", "UPDATE OF id,test_run_id,test_case_id,test_name_snapshot,attempt_number,status,duration_ms,start_time,end_time,error_message,stack_trace,failure_type,screenshots,video,trace_url,log_text,browser,os,environment,app_version,steps,metadata,created_at ON run_results", "OLD.test_run_id"},
		{"move", "UPDATE OF test_run_id ON run_results", "NEW.test_run_id"},
		{"run", "UPDATE OF id,status,created_at ON test_runs", "OLD.id"},
		{"delete", "DELETE ON test_runs", "OLD.id"},
	} {
		query := fmt.Sprintf(`CREATE TRIGGER IF NOT EXISTS property_guard_v2_%s BEFORE %s
   WHEN EXISTS (SELECT 1 FROM property_receipts WHERE run_id=%s AND status<>'')
   BEGIN SELECT RAISE(ABORT,'protected property evidence'); END`, guard.name, guard.event, guard.column)
		if err := db.Exec(query).Error; err != nil {
			return err
		}
	}
	if err := db.Exec(`CREATE INDEX IF NOT EXISTS idx_property_original ON property_evidences(json_extract(execution,'$.original_id')) WHERE removed=false`).Error; err != nil {
		return err
	}
	if err := db.Exec(`UPDATE property_evidences SET scope_rule=json_extract(execution,'$.rule_revision')
        WHERE NOT removed AND coalesce(scope_rule,'')=''`).Error; err != nil {
		return err
	}
	return repairWithdrawnFindings(db)
}
