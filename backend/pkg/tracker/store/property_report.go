package store

import (
	"bytes"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
	"ttgo/pkg/tracker/models"

	"github.com/google/uuid"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

var (
	ErrReportConflict  = errors.New("report ID already used with different content")
	ErrEvidenceRemoved = errors.New("evidence removed")
	ErrReportInvalid   = errors.New("invalid property report")
	ErrReportClock     = errors.New("execution time exceeds the 5 second clock tolerance")
	ErrReportsOff      = errors.New("property reports are disabled")
	reportLabel        = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._+-]{0,127}$`)
	reportDigest       = regexp.MustCompile(`^[a-f0-9]{64}$`)
	decimalText        = regexp.MustCompile(`^(0|-?[1-9][0-9]*)$`)
	shrinkPath         = regexp.MustCompile(`^[0-9]+(:[0-9]+)*$`)
)

func PropertyReportsEnabled() bool { return os.Getenv("TTGO_PROPERTY_REPORTS") == "true" }

type PropertyReport struct {
	Schema      int                 `json:"schema"`
	Source      string              `json:"source"`
	ReportID    string              `json:"report_id"`
	Build       string              `json:"build"`
	Environment string              `json:"environment"`
	Mode        string              `json:"mode"`
	ExecutedAt  time.Time           `json:"executed_at"`
	Results     []PropertyExecution `json:"results" gorm:"-"`
}

type PropertyExecution struct {
	PropertyBinding
	Framework     string                 `json:"framework"`
	Version       string                 `json:"version"`
	Check         string                 `json:"check"`
	Setup         string                 `json:"setup"`
	Generator     string                 `json:"generator"`
	Status        models.ExecutionStatus `json:"status"`
	Reason        string                 `json:"reason,omitempty"`
	FailureType   string                 `json:"failure_type,omitempty"`
	DurationMs    int64                  `json:"duration_ms"`
	Exploration   *Exploration           `json:"exploration,omitempty"`
	OriginalID    string                 `json:"original_id,omitempty"`
	Executions    int                    `json:"executions,omitempty"`
	ActualOmitted bool                   `json:"actual_omitted,omitempty"`
	Example       json.RawMessage        `json:"example,omitempty" swaggertype:"object"`
}

type Exploration struct {
	Budget      int            `json:"budget"`
	Accepted    int            `json:"accepted"`
	Discarded   int            `json:"discarded"`
	Shrinks     int            `json:"shrinks"`
	Goals       map[string]int `json:"goals,omitempty"`
	Seed        *int32         `json:"seed,omitempty"`
	Path        string         `json:"path,omitempty"`
	Reduction   string         `json:"reduction,omitempty"`
	Interrupted bool           `json:"interrupted,omitempty"`
}

// Receipt is reserved before reading definitions. A sealed receipt also protects
// the associated generic run against mutation, including indirect cascades.
type PropertyReceipt struct {
	NotifyPending bool                   `json:"-" gorm:"default:false"`
	Source        string                 `json:"source" gorm:"primaryKey"`
	ReportID      string                 `json:"report_id" gorm:"primaryKey"`
	RunID         string                 `json:"run_id" gorm:"uniqueIndex"`
	ReceivedAt    time.Time              `json:"received_at"`
	Status        models.ExecutionStatus `json:"status"`
	ResultIDs     []string               `json:"result_ids" gorm:"serializer:json"`
	Digest        string                 `json:"-"`
	Publisher     string                 `json:"-"`
	Actor         string                 `json:"-"`
	RemovedAt     *time.Time             `json:"-"`
	RemovedBy     string                 `json:"-"`
	RemovalReason string                 `json:"-"`
}

type PropertyEvidence struct {
	ScopeRule        string                     `json:"scope_rule,omitempty"`
	RetiredAt        *time.Time                 `json:"retired_at,omitempty"`
	RetiredBy        string                     `json:"retired_by,omitempty"`
	RetirementReason string                     `json:"retirement_reason,omitempty"`
	CurrentGoals     string                     `json:"-" gorm:"->;-:migration"`
	Publisher        string                     `json:"publisher,omitempty" gorm:"-"`
	RemovedAt        *time.Time                 `json:"removed_at,omitempty" gorm:"-"`
	RemovedBy        string                     `json:"removed_by,omitempty" gorm:"-"`
	RemovalReason    string                     `json:"removal_reason,omitempty" gorm:"-"`
	ResultID         string                     `json:"result_id" gorm:"primaryKey"`
	RunID            string                     `json:"run_id" gorm:"index"`
	CaseID           string                     `json:"case_id" gorm:"index:idx_property_time,priority:1"`
	ExecutedAt       time.Time                  `json:"executed_at" gorm:"index:idx_property_time,priority:2"`
	ReceivedAt       time.Time                  `json:"received_at"`
	Source           string                     `json:"source"`
	ReportID         string                     `json:"report_id"`
	Environment      string                     `json:"environment"`
	Build            string                     `json:"build"`
	Mode             string                     `json:"mode"`
	FindingID        string                     `json:"finding_id,omitempty" gorm:"index"`
	ReplayOf         string                     `json:"replay_of,omitempty" gorm:"index"`
	Comparison       string                     `json:"comparison,omitempty"`
	HasExample       bool                       `json:"has_example"`
	Removed          bool                       `json:"removed"`
	Execution        PropertyExecution          `json:"execution" gorm:"serializer:json"`
	Definition       *models.PropertyDefinition `json:"definition" gorm:"serializer:json"`
}

type propertySample struct {
	ResultID string `gorm:"primaryKey"`
	Data     []byte
}

type PropertyExample struct {
	Kind     string          `json:"kind"`
	Input    json.RawMessage `json:"input" swaggertype:"object"`
	Expected json.RawMessage `json:"expected" swaggertype:"object"`
	Actual   json.RawMessage `json:"actual,omitempty" swaggertype:"object"`
}

func digestOf(v any) string {
	b, _ := json.Marshal(v)
	return fmt.Sprintf("%x", sha256.Sum256(b))
}

func invalid(reason string) error { return fmt.Errorf("%w: %s", ErrReportInvalid, reason) }

// Only two synthetic shapes have an approved expectation and size bound.
// Canonicalize before grouping. Never sort the delivery sequence.
func validateExample(e PropertyExecution) (*PropertyExample, error) {
	allocation := e.FailureType == "credit-allocation"
	if allocation && (e.Status != models.StatusFail || len(e.Example) == 0 || e.ActualOmitted) {
		return nil, invalid("credit allocation failure requires a complete example")
	}
	if len(e.Example) == 0 {
		return nil, nil
	}
	bad := invalid("invalid synthetic input, expectation or outcome")
	if len(e.Example) > 8192 {
		return nil, bad
	}
	var x PropertyExample
	dec := json.NewDecoder(bytes.NewReader(e.Example))
	dec.DisallowUnknownFields()
	if dec.Decode(&x) != nil || dec.Decode(new(any)) != io.EOF {
		return nil, bad
	}
	if allocation && x.Kind != "credit" {
		return nil, bad
	}
	withActual := allocation || e.Status == models.StatusPass || (e.FailureType == "mismatch" && !e.ActualOmitted)
	if withActual != (len(x.Actual) > 0) {
		return nil, bad
	}
	switch x.Kind {
	case "credit":
		var ids []*int
		if json.Unmarshal(x.Input, &ids) != nil || len(ids) == 0 || len(ids) > 8 {
			return nil, bad
		}
		seen := map[int]bool{}
		for _, id := range ids {
			if id == nil || *id < 0 || *id > 49 {
				return nil, bad
			}
			seen[*id] = true
		}
		if string(x.Expected) != strconv.Itoa(len(seen)) {
			return nil, bad
		}
		x.Input, _ = json.Marshal(ids)
		if withActual {
			n, err := strconv.Atoi(string(x.Actual))
			if err != nil || n < 0 || n > 8 || strconv.Itoa(n) != string(x.Actual) {
				return nil, bad
			}
		}
	case "integer":
		var input, actual string
		if json.Unmarshal(x.Input, &input) != nil {
			return nil, bad
		}
		n, err := strconv.ParseInt(input, 10, 64)
		if err != nil || strconv.FormatInt(n, 10) != input {
			return nil, bad
		}
		x.Input, _ = json.Marshal(input)
		if !bytes.Equal(x.Expected, x.Input) {
			return nil, bad
		}
		if withActual {
			if json.Unmarshal(x.Actual, &actual) != nil || len(actual) > 21 {
				return nil, bad
			}
			// The faulty JS subject may round outside the signed 64-bit range.
			if _, err := strconv.ParseUint(strings.TrimPrefix(actual, "-"), 10, 64); err != nil || !decimalText.MatchString(actual) {
				return nil, bad
			}
			x.Actual, _ = json.Marshal(actual)
		}
	default:
		return nil, bad
	}
	if withActual && (bytes.Equal(x.Expected, x.Actual) != (allocation || e.Status == models.StatusPass)) {
		return nil, bad
	}
	return &x, nil
}

func (e PropertyExecution) validate(mode string, p *models.PropertyDefinition) error {
	if !reportLabel.MatchString(e.Framework) || !reportLabel.MatchString(e.Version) || !reportDigest.MatchString(e.Check) || !reportDigest.MatchString(e.Setup) || !reportDigest.MatchString(e.Generator) || e.DurationMs < 0 || e.DurationMs > 86400000 {
		return invalid("runner identity or duration")
	}
	if e.Status != models.StatusFail && e.FailureType != "" {
		return invalid("unexpected failure type")
	}
	switch e.Status {
	case models.StatusFail:
		if !slices.Contains([]string{"mismatch", "credit-allocation", "forbidden-range-error", "product-exception"}, e.FailureType) || e.Reason != e.FailureType {
			return invalid("unconfirmed violation")
		}
	case models.StatusPass:
		if e.Reason != "" {
			return invalid("pass with failure reason")
		}
	case models.StatusSkip:
		if e.Reason != "skipped" {
			return invalid("skip must be explicit")
		}
	case models.StatusError:
		if !slices.Contains([]string{"setup", "harness", "generator", "timeout", "exhausted", "interrupted", "incomplete", "infrastructure"}, e.Reason) {
			return invalid("unknown error reason")
		}
	default:
		return invalid("unknown outcome")
	}
	a := e.Exploration
	if e.ActualOmitted && (e.FailureType != "mismatch" || mode != "replay") {
		return invalid("only a replay mismatch can omit its actual value")
	}
	if mode == "replay" {
		if a != nil || e.OriginalID == "" || e.Executions != 1 || len(e.Example) == 0 || e.Status == models.StatusSkip {
			return invalid("replay requires one direct execution with an original input")
		}
		return nil
	}
	if e.OriginalID != "" || e.Executions != 0 || a == nil || (len(e.Example) > 0 && e.Status != models.StatusFail) {
		return invalid("expected exploration")
	}
	if a.Budget <= 0 || a.Accepted > a.Budget {
		return invalid("invalid trial budget")
	}
	for _, n := range []int{a.Accepted, a.Budget, a.Discarded, a.Shrinks} {
		if n < 0 || n > 2147483647 {
			return invalid("invalid trial counts")
		}
	}
	if e.Status == models.StatusPass && (a.Accepted != a.Budget || a.Interrupted || a.Shrinks != 0) {
		return invalid("incomplete pass")
	}
	if e.Status == models.StatusSkip && (a.Accepted+a.Discarded+a.Shrinks != 0 || a.Interrupted || len(a.Goals) > 0) {
		return invalid("skipped trials")
	}
	if e.Status == models.StatusFail {
		if a.Accepted == 0 || !slices.Contains([]string{"complete", "interrupted", "changed cause", "unavailable"}, a.Reduction) || (a.Interrupted && a.Reduction == "complete") || (a.Reduction == "interrupted" && !a.Interrupted) {
			return invalid("invalid reduction")
		}
		if a.Path != "" && (a.Seed == nil || len(a.Path) > 1024 || !shrinkPath.MatchString(a.Path) || a.Reduction == "changed cause") {
			return invalid("invalid shrink path")
		}
	} else if a.Path != "" || a.Reduction != "" {
		return invalid("unexpected reduction")
	}
	for key, n := range a.Goals {
		if n < 0 || n > a.Accepted || !slices.ContainsFunc(p.Goals, func(g models.PropertyGoal) bool { return g.Key == key }) {
			return invalid("invalid goal count or key")
		}
	}
	return nil
}

func (s *Store) ImportPropertyReport(r PropertyReport, actor string) (PropertyReceipt, bool, error) {
	return s.ImportPublishedReport(r, actor, actor)
}
func (s *Store) ImportPublishedReport(r PropertyReport, actor, publisher string) (PropertyReceipt, bool, error) {
	var receipt PropertyReceipt
	if !PropertyReportsEnabled() {
		return receipt, false, ErrReportsOff
	}
	now := time.Now().UTC()
	if !reportLabel.MatchString(r.Source) || !reportLabel.MatchString(r.ReportID) || actor == "" {
		return receipt, false, invalid("source or report ID")
	}
	raw, err := json.Marshal(r)
	if err != nil || len(raw) > 1<<20 {
		return receipt, false, invalid("report size or format")
	}
	receipt = PropertyReceipt{NotifyPending: true, Source: r.Source, ReportID: r.ReportID, ReceivedAt: now, RunID: uuid.NewString(), Digest: digestOf(r), Actor: actor, Publisher: publisher}
	created := false
	err = s.db.Transaction(func(tx *gorm.DB) error {
		res := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&receipt)
		if res.Error != nil {
			return res.Error
		}
		if res.RowsAffected == 0 {
			var prior PropertyReceipt
			if err := tx.First(&prior, "source=? AND report_id=?", r.Source, r.ReportID).Error; err != nil {
				return err
			}
			if prior.RemovedAt != nil {
				return ErrEvidenceRemoved
			}
			if prior.Digest != receipt.Digest {
				return ErrReportConflict
			}
			receipt = prior
			return nil
		}
		if r.ExecutedAt.After(time.Now().UTC().Add(5 * time.Second)) {
			return ErrReportClock
		}
		_, offset := r.ExecutedAt.Zone()
		if r.Schema != 1 || !reportLabel.MatchString(r.Environment) || !reportLabel.MatchString(r.Build) || offset != 0 || r.ExecutedAt.Year() < 2000 || len(r.Results) < 1 || len(r.Results) > 500 || (r.Mode != "explore" && r.Mode != "replay") || (r.Mode == "replay" && len(r.Results) != 1) {
			return invalid("schema, build, mode, case count or UTC execution time")
		}
		r.ExecutedAt = r.ExecutedAt.UTC()
		bindings := make([]PropertyBinding, len(r.Results))
		seen := map[string]bool{}
		status := models.StatusSkip
		for i, e := range r.Results {
			if seen[e.CaseID] {
				return invalid("duplicate case")
			}
			seen[e.CaseID] = true
			bindings[i] = e.PropertyBinding
			if models.IsFailureStatus(e.Status) {
				status = models.StatusFail
			} else if e.Status == models.StatusPass && status == models.StatusSkip {
				status = models.StatusPass
			}
		}
		if status == models.StatusSkip {
			return invalid("entire report skipped")
		}
		defs, err := (&Store{db: tx}).ResolveProperties(bindings)
		if errors.Is(err, ErrUnknownRevision) {
			return invalid("unknown case or revision pair")
		}
		if err != nil {
			return err
		}
		run := models.TestRun{ID: receipt.RunID, Name: fmt.Sprintf("Property %s · %s / %s · %s", r.Mode, r.Source, r.Environment, r.Build), Status: status}
		if err := tx.Create(&run).Error; err != nil {
			return err
		}
		for i, e := range r.Results {
			if err := e.validate(r.Mode, defs[i].Property); err != nil {
				return fmt.Errorf("result %d: %w", i+1, err)
			}
			x, err := validateExample(e)
			if err != nil {
				return fmt.Errorf("result %d: %w", i+1, err)
			}
			e.Example = nil
			id := uuid.NewString()
			ev := PropertyEvidence{ScopeRule: e.RuleRevision, ResultID: id, RunID: run.ID, CaseID: e.CaseID, ExecutedAt: r.ExecutedAt, ReceivedAt: now, Source: r.Source, Environment: r.Environment, ReportID: r.ReportID, Build: r.Build, Mode: r.Mode, Execution: e, Definition: defs[i].Property, HasExample: x != nil}
			ev.filterStarterCounts()
			if err := ev.link(tx, x); err != nil {
				return fmt.Errorf("result %d: %w", i+1, err)
			}
			result := models.RunResult{ID: id, TestRunID: run.ID, TestCaseID: &e.CaseID, TestNameSnapshot: defs[i].CaseName, AttemptNumber: 1, Status: e.Status, DurationMs: e.DurationMs, Environment: r.Environment, AppVersion: r.Build, StartTime: r.ExecutedAt, EndTime: r.ExecutedAt.Add(time.Duration(e.DurationMs) * time.Millisecond), FailureType: e.FailureType}
			if models.IsFailureStatus(e.Status) {
				result.ErrorMessage = "Property " + r.Mode + ": " + e.Reason
				result.DefectType = "to_investigate"
			}
			if err := tx.Create(&result).Error; err != nil {
				return err
			}
			if err := tx.Create(&ev).Error; err != nil {
				return err
			}
			if x != nil {
				data, _ := json.Marshal(x)
				if err := tx.Create(&propertySample{ResultID: id, Data: data}).Error; err != nil {
					return err
				}
			}
			receipt.ResultIDs = append(receipt.ResultIDs, id)
		}
		receipt.Status = status
		created = true
		return tx.Save(&receipt).Error
	})
	return receipt, created && err == nil, err
}

// The synthetic job has fixed counters. Preserve minimum-only changes, but
// never give a changed definition credit for samples counted by an old oracle.
// This is applied on reads too, including reports stored before the guard.
func (ev *PropertyEvidence) filterStarterCounts() {
	if ev.Source != "ttgo-starters" || ev.Definition == nil || ev.Execution.Exploration == nil {
		return
	}
	meanings := map[string]string{}
	switch ev.Execution.RuleRevision {
	case "ccedf282e2c0dec6f4ddaddcc89a62918c736e502b4c23bc1caebc6295f2261d":
		meanings["adjacent"] = "Two consecutive deliveries share an ID."
		meanings["separated"] = "An ID repeats after a different ID."
	case "e0878608f6880b8b513b1435a2476516922636bb87bec970128d7387979c3083":
		meanings["negative"] = "The integer is negative."
		meanings["unsafe"] = "The absolute value exceeds 9007199254740991."
	}
	a := *ev.Execution.Exploration
	counts := make(map[string]int)
	for _, g := range ev.Definition.Goals {
		if n, ok := a.Goals[g.Key]; ok && meanings[g.Key] == g.Definition {
			counts[g.Key] = n
		}
	}
	a.Goals = counts
	ev.Execution.Exploration = &a
}

// The receipt commits with the evidence. A crash before dispatch can cause
// another delivery attempt on startup. Consumers must deduplicate by run ID.
func (s *Store) PendingPropertyRun(id string) (*models.TestRun, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	var run models.TestRun
	err := s.db.Table("test_runs").Select("test_runs.*, true AS property_report").Joins("JOIN property_receipts p ON p.run_id=test_runs.id").Where("test_runs.id=? AND p.notify_pending AND p.removed_at IS NULL", id).Take(&run).Error
	return &run, err
}

func (s *Store) PendingPropertyNotifications() ([]string, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	var ids []string
	err := s.db.Model(&PropertyReceipt{}).Where("notify_pending AND removed_at IS NULL").Order("received_at").Limit(200).Pluck("run_id", &ids).Error
	return ids, err
}
func (s *Store) CompletePropertyNotification(id string) error {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.db.Model(&PropertyReceipt{}).Where("run_id=?", id).Update("notify_pending", false).Error
}
