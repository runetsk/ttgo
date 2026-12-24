package store

import (
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
	"ttgo/internal/safehttp"
	"ttgo/pkg/tracker/models"
	"ttgo/pkg/tracker/secretbox"

	"github.com/google/uuid"
	"golang.org/x/crypto/bcrypt"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

type Store struct {
	db         *gorm.DB
	mu         sync.RWMutex   // protects db during ReopenDB
	analysisMu sync.Mutex     // serializes version-bumps in CreateAnalysis (ai-failure-analysis)
	httpClient *http.Client   // shared HTTP client for external API calls (Jira, Confluence, etc.)
	box        *secretbox.Box // at-rest encryption for integration/LLM secrets (F-016)
}

// openSecret decrypts a stored secret and reports its status. It never fails: a value that
// can't be decrypted (foreign ciphertext, or plaintext a failed backfill left behind) comes back
// as "" with status undecryptable — never as the stored value — so one bad secret cannot break a
// settings page. Only the call paths that send the secret to a vendor turn that status into an
// error (TokenError / KeyError).
func (s *Store) openSecret(stored string) (plain, status string) {
	if stored == "" {
		return "", models.SecretStatusMissing
	}
	plain, err := s.decryptSecretStrict(stored)
	if err != nil {
		return "", models.SecretStatusUndecryptable
	}
	return plain, models.SecretStatusOK
}

// sealSecret encrypts a new secret for storage, fail-closed: an error means nothing may be
// written (models.ErrSecretNotSaved), never that the plaintext is stored instead.
func (s *Store) sealSecret(plain string) (string, error) {
	enc, err := s.encryptSecretStrict(plain)
	if err != nil {
		return "", fmt.Errorf("%w: %w", models.ErrSecretNotSaved, err)
	}
	return enc, nil
}

// ErrEncryptionUnavailable is returned by the strict helpers when no encryption box is
// loaded. No secret may be stored or read as plaintext.
var ErrEncryptionUnavailable = errors.New("secret encryption is unavailable")

// ErrSecretNotEncrypted: a strict-read secret was found stored as plaintext.
var ErrSecretNotEncrypted = errors.New("stored secret is not encrypted")

// encryptSecretStrict is the fail-closed counterpart of encryptSecret: an empty value
// passes through, everything else must encrypt or the write is refused.
func (s *Store) encryptSecretStrict(v string) (string, error) {
	if v == "" {
		return "", nil
	}
	if s.box == nil {
		return "", ErrEncryptionUnavailable
	}
	return s.box.Encrypt(v)
}

// decryptSecretStrict is the fail-closed counterpart of decryptSecret: a stored value
// that does not decrypt is an error, never returned as-is.
func (s *Store) decryptSecretStrict(v string) (string, error) {
	if v == "" {
		return "", nil
	}
	if s.box == nil {
		return "", ErrEncryptionUnavailable
	}
	// Box.Decrypt deliberately passes plaintext (no sentinel) through unchanged for the
	// legacy secrets (secretbox.go:112). Strict means a stored value must be ciphertext.
	if !secretbox.IsEncrypted(v) {
		return "", ErrSecretNotEncrypted
	}
	return s.box.Decrypt(v)
}

// gormLogger builds the GORM logger shared by every store connection. It mirrors
// gorm's built-in default (Warn level, 200ms slow-query threshold) but enables
// IgnoreRecordNotFoundError so expected ErrRecordNotFound results — e.g. the
// failure-analysis worker polling an empty job queue every few seconds — don't
// spam the logs. Genuine SQL errors are not ErrRecordNotFound and still log.
func gormLogger(w io.Writer) logger.Interface {
	return logger.New(
		log.New(w, "\r\n", log.LstdFlags),
		logger.Config{
			ParameterizedQueries:      true,
			SlowThreshold:             200 * time.Millisecond,
			LogLevel:                  logger.Warn,
			IgnoreRecordNotFoundError: true,
			Colorful:                  true,
		},
	)
}

// createBatchSize caps the rows one INSERT writes when a slice is created. Unbatched, GORM writes
// the whole slice as one multi-row INSERT binding a variable per column per row, and SQLite
// refuses a statement past 32766 variables ("too many SQL variables"): copying a run of ~1,000
// results, or creating a run from a category that large, failed. 200 rows of the widest table
// (run_result_analyses, 46 columns) bind ~9,200; TestCreateBatchFitsWidestTable keeps that true.
// Inside a transaction GORM writes the batches under a savepoint, so a slice still lands whole or
// not at all.
const createBatchSize = 200

// gormConfig is the GORM configuration every store connection opens with.
func gormConfig() *gorm.Config {
	return &gorm.Config{Logger: gormLogger(os.Stdout), CreateBatchSize: createBatchSize}
}

func New(dsn string) (*Store, error) {
	// Add busy timeout, WAL mode, and foreign keys for performance and integrity
	dsnWithParams := fmt.Sprintf("%s?_busy_timeout=5000&_journal_mode=wal&_foreign_keys=on", dsn)
	registerSQLiteDriver()
	db, err := gorm.Open(sqlite.New(sqlite.Config{DriverName: customDriverName, DSN: dsnWithParams}), gormConfig())
	if err != nil {
		return nil, fmt.Errorf("failed to connect to database: %w", err)
	}

	// 015-database-backups: ensure backups directory exists
	if err := os.MkdirAll("backups", 0755); err != nil {
		return nil, fmt.Errorf("failed to create backups directory: %w", err)
	}

	// Keep the key file BESIDE the database so it shares the DB's persisted
	// volume and survives container recreation / a DB restore. A bare relative
	// path put it in the process CWD (e.g. an ephemeral container layer), so a
	// rebuild regenerated the key and made every stored secret undecryptable.
	// An explicit TTGO_ENCRYPTION_KEY env var still overrides the file.
	keyPath := filepath.Join(filepath.Dir(dsn), "secret.key")
	box, err := secretbox.LoadOrCreate("TTGO_ENCRYPTION_KEY", keyPath)
	if err != nil {
		return nil, fmt.Errorf("failed to load encryption key: %w", err)
	}

	s := &Store{
		db: db,
		// SSRF-guarded client for outbound integration calls (Jira/Confluence).
		// Blocks cloud-metadata/link-local but allows self-hosted private hosts (F-003).
		httpClient: safehttp.IntegrationClient(15 * time.Second),
		box:        box,
	}

	if err := s.bootstrapDB(); err != nil {
		return nil, err
	}

	return s, nil
}

// bootstrapDB runs all schema migrations, indexes, FTS setup, and template seeding.
// Called on initial startup and after ReopenDB to ensure the DB is fully initialized.
func (s *Store) bootstrapDB() error {
	db := s.db

	// Snapshot provenance (spec B1): decide before AutoMigrate adds suggested_is_clone whether
	// this is the boot that introduces it. Only that boot runs the backfill below, so rows left
	// unknown by the conservative rules are never revisited.
	needProvenanceBackfill := db.Migrator().HasTable("run_results") && !hasColumn(db, "run_results", "suggested_is_clone")

	if err := migrateDefects(db); err != nil {
		return fmt.Errorf("failed to migrate defects: %w", err)
	}

	// T006: removed duplicate &models.CustomFieldValue{}
	// T008: added new models for API tokens, webhooks, analytics
	// 004-user-auth: added User and UserSession models
	if err := db.AutoMigrate(
		&models.Folder{},
		&models.Category{},
		&models.TestCase{},
		&models.CategoryTestCase{},
		&models.TestStep{},
		&models.CustomFieldDefinition{},
		&models.CustomFieldValue{},
		&models.AuditLog{},
		&models.RunFolder{},
		&PropertyReceipt{}, &PropertyEvidence{}, &propertySample{}, &PropertyFinding{}, &PropertyDecision{},
		&models.TestRun{},
		&models.RunResult{},
		&models.ApiToken{},
		&models.WebhookConfig{},
		&models.WebhookDispatchLog{},
		&models.RunMetric{},
		&models.FlakyStat{},
		&models.User{},
		&models.UserSession{},
		&models.DemoSeed{},
		&models.TestCaseVersion{},           // 006-test-case-versioning
		&models.Requirement{},               // 007-req-traceability
		&models.RequirementTestCaseLink{},   // 007-req-traceability
		&models.JiraConfig{},                // 007-req-traceability / 008-jira-integration
		&models.Defect{},                    // native-defects
		&models.DefectLink{},                // native-defects
		&models.LLMProviderConfig{},         // 010-ai-test-generation
		&models.AIGenTemplate{},             // 010-ai-test-generation
		&models.AIGenCoverageConfig{},       // 010-ai-test-generation: coverage levels
		&models.ConfluenceConfig{},          // 011-jira-confluence-import
		&models.Backup{},                    // 015-database-backups
		&models.BackupSchedule{},            // 015-database-backups
		&models.Comment{},                   // comments on runs and results
		&models.RunResultAnalysis{},         // ai-failure-analysis: versioned analysis records
		&models.RunAnalysisJob{},            // ai-failure-analysis: batch/auto job tracking
		&models.SemanticPair{},              // typesafe wave 4: semantic pair record and memory
		&models.AIFailureAnalysisSettings{}, // ai-failure-analysis: admin config singleton
		&models.AIFeatureSettings{},         // ai-features-toggle: global AI master switch
		&models.AIGenerationRun{},           // ai-generation-improvements: durable runs
		&models.AIGeneratedDraft{},          // ai-generation-improvements: persisted drafts
		&models.AIGenerationEvent{},         // ai-generation-improvements: lifecycle events
		&models.AIGenerationAttempt{},       // ai-generation stage 6: per-attempt usage
		&models.AIBudgetSettings{},          // ai-generation stage 6: soft cost budgets
		&models.TypeSafeSettings{},          // typesafe: vendor settings singleton
		&models.AIAnalysisCostEvent{},       // failure-analysis cost ledger (one row per billable call)
	); err != nil {
		return fmt.Errorf("failed to migrate schema: %w", err)
	}

	if err := installPropertyGuards(db); err != nil {
		return err
	}
	// Dead-code cleanup: drop orphaned executions table (replaced by run_results).
	db.Exec(`DROP TABLE IF EXISTS executions`)

	// 016-retries: partial unique index for attempt_number (GORM can't do partial indexes via tags)
	db.Exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_run_results_attempt ON run_results(test_run_id, test_case_id, attempt_number) WHERE test_case_id IS NOT NULL`)

	// ai-failure-analysis: composite index so "latest version per run_result" is a single-row lookup.
	if err := db.Exec(`CREATE INDEX IF NOT EXISTS idx_run_result_analyses_result_version
		ON run_result_analyses (run_result_id, version DESC)`).Error; err != nil {
		return fmt.Errorf("failed to create run_result_analyses index: %w", err)
	}

	db.Exec(`DROP INDEX IF EXISTS uq_defect_link`)
	if err := db.Exec(`CREATE UNIQUE INDEX IF NOT EXISTS uq_defect_link_result
		ON defect_links (defect_id, run_result_id) WHERE run_result_id IS NOT NULL`).Error; err != nil {
		return fmt.Errorf("failed to create defect_links result index: %w", err)
	}
	if err := db.Exec(`CREATE UNIQUE INDEX IF NOT EXISTS uq_defect_link_testcase
		ON defect_links (defect_id, test_case_id) WHERE run_result_id IS NULL`).Error; err != nil {
		return fmt.Errorf("failed to create defect_links testcase index: %w", err)
	}

	// ai-failure-analysis: at most one active (queued/running) analysis job per run,
	// enforced at the DB level so concurrent enqueues cannot both insert (F-008).
	if err := db.Exec(`CREATE UNIQUE INDEX IF NOT EXISTS uq_run_analysis_active
		ON run_analysis_jobs (test_run_id) WHERE status IN ('queued','running')`).Error; err != nil {
		return fmt.Errorf("failed to create run_analysis_jobs active-job index: %w", err)
	}

	// typesafe wave 4: a person's split of a signature pair is recorded once.
	if err := db.Exec(`CREATE UNIQUE INDEX IF NOT EXISTS uq_semantic_pairs_human
		ON semantic_pairs (sig_a, sig_b) WHERE source = 'human'`).Error; err != nil {
		return fmt.Errorf("failed to create semantic_pairs human index: %w", err)
	}

	// 007-req-traceability: one requirement per imported source, so concurrent
	// imports of the same source key cannot create duplicates (F-054).
	if err := db.Exec(`CREATE UNIQUE INDEX IF NOT EXISTS uq_requirement_source
		ON requirements (source_type, source_key) WHERE source_key != ''`).Error; err != nil {
		return fmt.Errorf("failed to create requirements source unique index: %w", err)
	}

	// FTS5 must be compiled into the SQLite driver via the sqlite_fts5 build
	// tag. Fail fast with an actionable message instead of the cryptic
	// "no such module: fts5" that surfaces below otherwise.
	if !fts5BuildTagSet {
		return fmt.Errorf("FTS5 unavailable: this binary was built without the sqlite_fts5 build tag; run `make setup` (sets GOFLAGS) or build via `make build`/`make test` — see CLAUDE.md")
	}

	// T009+T010: create FTS5 tables, triggers, and performance indexes
	if err := createFTS5Tables(db); err != nil {
		return fmt.Errorf("failed to create FTS5 tables: %w", err)
	}
	if err := createPerformanceIndexes(db); err != nil {
		return fmt.Errorf("failed to create performance indexes: %w", err)
	}

	// Backfill FTS index for any pre-existing test cases (e.g. after DB upgrade)
	if err := db.Exec(`
		INSERT OR IGNORE INTO test_cases_fts(rowid, name, description)
		SELECT rowid, name, description FROM test_cases
	`).Error; err != nil {
		return fmt.Errorf("failed to backfill FTS index: %w", err)
	}

	// 010-ai-test-generation: seed the default prompt template on startup and
	// refresh stale built-in defaults. GetOrCreateDefaultTemplate now performs
	// the refresh (see refreshDefaultTemplate), so no extra sync is needed here.
	if _, err := s.GetOrCreateDefaultTemplate(); err != nil {
		return fmt.Errorf("failed to seed AI generation template: %w", err)
	}

	// ai-failure-analysis: seed default settings on startup if not present,
	// and keep default_prompt_template column in sync so "Reset to default" works.
	if err := s.seedFailureAnalysisSettings(); err != nil {
		return fmt.Errorf("failed to seed AI failure analysis settings: %w", err)
	}

	if err := s.seedTypeSafeSettings(); err != nil {
		return fmt.Errorf("failed to seed TypeSafe settings: %w", err)
	}

	// typesafe: legacy analyses/snapshots predate the engine and persisted-suggestion
	// columns. Both backfills are idempotent (their WHERE clauses become false once run).
	if err := s.backfillAnalysisSuggestions(); err != nil {
		return fmt.Errorf("failed to backfill analysis suggestions: %w", err)
	}
	if err := s.backfillSnapshotEngine(); err != nil {
		return fmt.Errorf("failed to backfill snapshot engine: %w", err)
	}
	if err := s.backfillFailedAnalyses(); err != nil {
		return fmt.Errorf("failed to backfill failed analyses: %w", err)
	}
	if needProvenanceBackfill {
		if err := s.backfillSnapshotProvenance(); err != nil {
			return fmt.Errorf("failed to backfill snapshot provenance: %w", err)
		}
	}

	// Encrypt any pre-existing plaintext integration/LLM secrets at rest (F-016).
	if err := s.backfillEncryptSecrets(); err != nil {
		return fmt.Errorf("failed to backfill secret encryption: %w", err)
	}

	// Sign any pre-existing (unsigned) backup files so id-restore can fail closed
	// on unsigned/tampered backups without rejecting legitimate legacy ones (F-017).
	if err := s.backfillBackupSignatures(); err != nil {
		return fmt.Errorf("failed to backfill backup signatures: %w", err)
	}

	return nil
}

// backfillBackupSignatures signs completed backups that have no signature yet.
func (s *Store) backfillBackupSignatures() error {
	if s.box == nil {
		return nil
	}
	var backups []models.Backup
	if err := s.db.Where("status = ? AND (signature = '' OR signature IS NULL)", "completed").Find(&backups).Error; err != nil {
		return err
	}
	for _, b := range backups {
		path := filepath.Join("backups", "backup-"+b.ID+".db")
		if _, err := os.Stat(path); err != nil {
			continue // file gone — nothing to sign (restore would fail anyway)
		}
		sig, err := s.SignFile(path)
		if err != nil || sig == "" {
			continue
		}
		if err := s.SetBackupSignature(b.ID, sig); err != nil {
			return err
		}
	}
	return nil
}

// backfillEncryptSecrets encrypts any config secrets still stored in plaintext.
// Idempotent (skips already-encrypted values), so it is safe to run on every boot
// and after a restore.
func (s *Store) backfillEncryptSecrets() error {
	if s.box == nil {
		return nil
	}
	encryptColumn := func(model interface{}, id, column, value string) error {
		if value == "" || secretbox.IsEncrypted(value) {
			return nil
		}
		enc, err := s.encryptSecretStrict(value)
		if err != nil {
			// Leave the row as it is: strict reads report it as undecryptable until it is re-entered.
			log.Printf("secrets: could not encrypt %s for %s: %v", column, id, err)
			return nil
		}
		return s.db.Model(model).Where("id = ?", id).Update(column, enc).Error
	}

	var jira models.JiraConfig
	if err := s.db.First(&jira, "id = ?", jiraConfigSingletonID).Error; err == nil {
		if err := encryptColumn(&models.JiraConfig{}, jira.ID, "api_token", jira.APIToken); err != nil {
			return err
		}
	}
	var conf models.ConfluenceConfig
	if err := s.db.First(&conf, "id = ?", confluenceConfigSingletonID).Error; err == nil {
		if err := encryptColumn(&models.ConfluenceConfig{}, conf.ID, "api_token", conf.APIToken); err != nil {
			return err
		}
	}
	var providers []models.LLMProviderConfig
	if err := s.db.Find(&providers).Error; err != nil {
		return err
	}
	for _, p := range providers {
		if err := encryptColumn(&models.LLMProviderConfig{}, p.ID, "api_key", p.APIKey); err != nil {
			return err
		}
	}
	var ts models.TypeSafeSettings
	if err := s.db.First(&ts, "id = ?", models.TypeSafeSettingsID).Error; err == nil {
		if err := encryptColumn(&models.TypeSafeSettings{}, ts.ID, "api_key", ts.APIKey); err != nil {
			return err
		}
	}
	return nil
}

// DB exposes the underlying *gorm.DB for raw operations (e.g., PRAGMA calls).
func (s *Store) DB() *gorm.DB {
	return s.db
}

// Close closes the underlying database connection, releasing the SQLite file
// handle (and its WAL/SHM sidecars). Tests that back the store with a temp-file
// DB should call this via t.Cleanup before the temp dir is removed: on Windows an
// open handle prevents t.TempDir() cleanup from deleting the file.
func (s *Store) Close() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	sqlDB, err := s.db.DB()
	if err != nil {
		return fmt.Errorf("failed to get underlying sql.DB: %w", err)
	}
	return sqlDB.Close()
}

// ReopenDB closes the current database connection and reopens it at the given DSN.
// This is used after a restore operation replaces the database file on disk.
// Thread-safe: acquires an exclusive lock to prevent concurrent DB access during swap.
func (s *Store) ReopenDB(dsn string) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	// Close the existing connection
	sqlDB, err := s.db.DB()
	if err != nil {
		return fmt.Errorf("failed to get underlying sql.DB: %w", err)
	}
	if err := sqlDB.Close(); err != nil {
		return fmt.Errorf("failed to close database: %w", err)
	}
	return s.reopenDatabase(dsn)
}

func (s *Store) reopenDatabase(dsn string) error {
	// Reopen with the same parameters and custom-function driver.
	dsnWithParams := fmt.Sprintf("%s?_busy_timeout=5000&_journal_mode=wal&_foreign_keys=on", dsn)
	registerSQLiteDriver()
	db, err := gorm.Open(sqlite.New(sqlite.Config{DriverName: customDriverName, DSN: dsnWithParams}), gormConfig())
	if err != nil {
		return fmt.Errorf("failed to reopen database: %w", err)
	}

	s.db = db

	// Re-run full bootstrap (schema, indexes, FTS, templates) against the restored DB
	if err := s.bootstrapDB(); err != nil {
		return fmt.Errorf("failed to bootstrap after reopen: %w", err)
	}

	return nil
}

// SeedAdminIfNeeded creates an initial admin user if none exists and the
// ADMIN_* credentials are provided. With no credentials it logs a notice and
// returns nil — a fresh instance is bootstrapped via the first-run setup
// screen instead (POST /api/auth/setup), and an instance that has users but
// no active admin (only reachable by editing the DB directly) is recovered
// by setting the env vars.
func (s *Store) SeedAdminIfNeeded(adminEmail, adminPassword string) error {
	var count int64
	s.db.Model(&models.User{}).Where("role = ? AND active = ?", "admin", true).Count(&count)
	if count > 0 {
		return nil // at least one active admin exists already
	}

	if strings.TrimSpace(adminEmail) == "" || strings.TrimSpace(adminPassword) == "" {
		log.Println("No admin user exists yet: complete first-run setup in the browser, or set ADMIN_EMAIL and ADMIN_PASSWORD to seed one at startup")
		return nil
	}

	hash, err := bcrypt.GenerateFromPassword([]byte(adminPassword), 12)
	if err != nil {
		return fmt.Errorf("failed to hash admin password: %w", err)
	}

	admin := &models.User{
		ID:             uuid.New().String(),
		Email:          strings.ToLower(strings.TrimSpace(adminEmail)),
		DisplayName:    "Admin",
		HashedPassword: string(hash),
		Role:           "admin",
		Active:         true,
	}
	if err := s.db.Create(admin).Error; err != nil {
		return fmt.Errorf("failed to seed admin user: %w", err)
	}
	return nil
}

// backfillAnalysisSuggestions fills suggested_defect_type on generative analyses written
// before the column existed, using the legacy verdict -> defect_type map. Rows already
// carrying a value, typesafe rows, and unknown verdicts are untouched, so re-running is a no-op.
func (s *Store) backfillAnalysisSuggestions() error {
	return s.db.Exec(`
		UPDATE run_result_analyses
		   SET suggested_defect_type = CASE verdict
		         WHEN 'product_bug'    THEN 'product_bug'
		         WHEN 'flaky_test'     THEN 'automation_bug'
		         WHEN 'test_data'      THEN 'automation_bug'
		         WHEN 'environment'    THEN 'system_issue'
		         WHEN 'infrastructure' THEN 'system_issue'
		         ELSE '' END
		 WHERE engine = 'generative' AND suggested_defect_type = ''
		   AND verdict IN ('product_bug','flaky_test','test_data','environment','infrastructure')`).Error
}

// backfillFailedAnalyses marks analyses recorded before decision_status existed that are
// really failed attempts: a provider error (no model name, "analysis failed:" summary) or a
// reply that could not be parsed twice. Idempotent: it only touches rows still marked ok.
func (s *Store) backfillFailedAnalyses() error {
	if err := s.db.Exec(`
		UPDATE run_result_analyses SET decision_status = 'failed', error_category = 'error'
		 WHERE decision_status = 'ok' AND model_name = '' AND summary LIKE 'analysis failed:%'`).Error; err != nil {
		return err
	}
	return s.db.Exec(`
		UPDATE run_result_analyses SET decision_status = 'failed', error_category = 'unparseable'
		 WHERE decision_status = 'ok' AND engine = 'generative' AND summary LIKE 'AI returned unparseable response%'`).Error
}

// backfillSnapshotEngine attributes every pre-existing triage snapshot to the generative
// engine. Numeric confidence is deliberately left NULL: it was never recorded.
func (s *Store) backfillSnapshotEngine() error {
	return s.db.Exec(`
		UPDATE run_results SET suggested_engine = 'generative'
		 WHERE suggested_verdict != '' AND suggested_engine = ''`).Error
}
