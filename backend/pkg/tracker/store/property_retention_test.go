package store

import (
	"encoding/json"
	"fmt"
	"path/filepath"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
	"ttgo/pkg/tracker/models"
)

func TestPropertyWithdrawalRepairRestoreAndAudit(t *testing.T) {
	s, tc, r := reportFixture(t)
	before := filepath.Join(t.TempDir(), "before.db")
	require.NoError(t, s.BackupToFile(before))
	one := importReport(t, s, r)
	id := one.ResultIDs[0]
	n, err := s.TriageRunResult(one.RunID, id, map[string]any{"defect_type": "product_bug"})
	require.NoError(t, err)
	require.EqualValues(t, 1, n)
	d := &models.Defect{Title: "Credit"}
	require.NoError(t, s.CreateDefect(d))
	_, err = s.LinkDefectToResult(d.ID, id, tc.ID)
	require.NoError(t, err)
	require.NoError(t, s.CreateComment(&models.Comment{UserID: newDefectUser(t, s, "test@example.com", "QA", true).ID, TargetType: "result", TargetID: id, Content: "Reproduced"}))
	next := r
	next.ReportID = "second"
	next.ExecutedAt = r.ExecutedAt.Add(time.Minute)
	two := importReport(t, s, next)
	backup := filepath.Join(t.TempDir(), "prior.db")
	require.NoError(t, s.BackupToFile(backup))
	require.NoError(t, s.RemovePropertyReport(two.RunID, "admin", "superseded"))
	h, err := s.PropertyHistory(tc.ID)
	require.NoError(t, err)
	f := h.Findings[0]
	require.Equal(t, r.ReportID, f.LastReport)
	require.Equal(t, "superseded", h.Evidence[0].RemovalReason)
	require.Equal(t, "admin", h.Evidence[0].RemovedBy)
	require.NotNil(t, h.Evidence[0].RemovedAt)
	require.NoError(t, s.ReviewPropertyFinding(f.ID, "qa", ReviewInput{State: "accepted exception", ResultID: id, Reason: "first retained"}))
	impact, err := s.PropertyRemovalImpact(one.RunID)
	require.NoError(t, err)
	require.Equal(t, "accepted exception", impact.Items[0].Support)
	replay := importReport(t, s, replayReport(r, id))
	require.ErrorIs(t, s.RemoveReviewedReport(one.RunID, "admin", "remove", impact.Revision), ErrImpactChanged)
	updated, err := s.PropertyRemovalImpact(one.RunID)
	require.NoError(t, err)
	require.Len(t, updated.Items, 2)
	require.NoError(t, s.RemoveReviewedReport(one.RunID, "admin", "remove", updated.Revision))
	_, err = s.PropertyResult(replay.ResultIDs[0])
	require.ErrorIs(t, err, ErrEvidenceRemoved)
	require.Error(t, s.UpdateRunResult(one.RunID, id, map[string]any{"status": "PASS"}))
	require.Error(t, s.DeleteRunResult(one.RunID, id))
	require.Error(t, s.DeleteTestRuns([]string{one.RunID}))
	require.Error(t, s.DeleteTestCases([]string{tc.ID}))
	for _, path := range []string{backup, before} {
		require.NoError(t, s.RestoreDatabase(path))
		_, _, err = s.ImportPropertyReport(r, "ci")
		require.ErrorIs(t, err, ErrEvidenceRemoved)
		h, err = s.PropertyHistory(tc.ID)
		require.NoError(t, err)
		if path == backup {
			require.Equal(t, "withdrawn", h.Findings[0].State)
			require.Equal(t, "withdrawn", h.Decisions[0].State)
			require.Equal(t, "admin", h.Decisions[0].ActorName)
			for _, row := range h.Evidence {
				require.True(t, row.Removed)
			}
		}
	}
}

func TestPropertyLinkedInputsNeedSeparateVerification(t *testing.T) {
	s, tc, r := reportFixture(t)
	first := importReport(t, s, r)
	one, err := s.PropertyResult(first.ResultIDs[0])
	require.NoError(t, err)
	r.ReportID = "second"
	r.Results[0].Example = json.RawMessage(`{"kind":"credit","input":[0,0,1],"expected":2,"actual":3}`)
	second := importReport(t, s, r)
	two, err := s.PropertyResult(second.ResultIDs[0])
	require.NoError(t, err)
	link := ReviewInput{State: "duplicate", PrimaryID: one.FindingID, ResultID: two.ResultID, Reason: "same cause"}
	require.NoError(t, s.ReviewPropertyFinding(two.FindingID, "qa", link))
	pass := importReport(t, s, replayReport(r, one.ResultID))
	require.NoError(t, s.ReviewPropertyFinding(one.FindingID, "qa", ReviewInput{State: "verified", ResultID: pass.ResultIDs[0], Reason: "B"}))
	signals, err := s.propertySignals()
	require.NoError(t, err)
	require.Equal(t, 1, signals[tc.ID].OpenFindings)
	rp := replayReport(r, two.ResultID)
	rp.ReportID = "second-replay"
	rp.Results[0].Example = json.RawMessage(`{"kind":"credit","input":[0,0,1],"expected":2,"actual":2}`)
	otherPass := importReport(t, s, rp)
	require.NoError(t, s.ReviewPropertyFinding(two.FindingID, "qa", ReviewInput{State: "verified", ResultID: otherPass.ResultIDs[0], Reason: "own input"}))
	r.ReportID = "later"
	r.ExecutedAt = rp.ExecutedAt.Add(time.Minute)
	link.ResultID = importReport(t, s, r).ResultIDs[0]
	require.ErrorIs(t, s.ReviewPropertyFinding(two.FindingID, "qa", link), ErrReportInvalid)
	r.Environment = "staging"
	r.ReportID = "unrelated"
	other, err := s.PropertyResult(importReport(t, s, r).ResultIDs[0])
	require.NoError(t, err)
	link.PrimaryID = other.FindingID
	require.ErrorIs(t, s.ReviewPropertyFinding(two.FindingID, "qa", link), ErrReportInvalid)
}

func TestPropertyConcurrentReviewAndRemoval(t *testing.T) {
	s, tc, r := reportFixture(t)
	orig := importReport(t, s, r)
	ev, err := s.PropertyResult(orig.ResultIDs[0])
	require.NoError(t, err)
	later := r
	later.ReportID = "later"
	later.ExecutedAt = r.ExecutedAt.Add(time.Minute)
	review := func() error {
		return s.ReviewPropertyFinding(ev.FindingID, "qa", ReviewInput{State: "accepted exception", ResultID: ev.ResultID, Reason: "old"})
	}
	results := make(chan error, 2)
	for i := 0; i < 2; i++ {
		go func() { results <- review() }()
	}
	a, b := <-results, <-results
	require.NotEqual(t, a == nil, b == nil)
	importReport(t, s, later)
	h, err := s.PropertyHistory(tc.ID)
	require.NoError(t, err)
	require.Equal(t, "open", h.Findings[0].State)
	rp := replayReport(r, ev.ResultID)
	pass := importReport(t, s, rp)
	later.ReportID = "newer"
	later.ExecutedAt = rp.ExecutedAt.Add(time.Minute)
	go func() {
		results <- s.ReviewPropertyFinding(ev.FindingID, "qa", ReviewInput{State: "verified", ResultID: pass.ResultIDs[0], Reason: "B"})
	}()
	importReport(t, s, later)
	if err := <-results; err != nil {
		require.ErrorIs(t, err, ErrReportInvalid)
	}
	h, err = s.PropertyHistory(tc.ID)
	require.NoError(t, err)
	require.Equal(t, "open", h.Findings[0].State)
	rp.ReportID = "race"
	go func() { _, _, err := s.ImportPropertyReport(rp, "ci"); results <- err }()
	require.NoError(t, s.RemovePropertyReport(orig.RunID, "admin", "withdraw"))
	if err := <-results; err != nil {
		require.ErrorIs(t, err, ErrEvidenceRemoved)
	}
	h, err = s.PropertyHistory(tc.ID)
	require.NoError(t, err)
	for _, row := range h.Evidence {
		if row.Mode == "replay" {
			require.True(t, row.Removed)
		}
	}
}

func TestPropertySkewAndOmittedReplay(t *testing.T) {
	s, _, r := reportFixture(t)
	base := importReport(t, s, r)
	rp := replayReport(r, base.ResultIDs[0])
	e := &rp.Results[0]
	e.Status = "FAIL"
	e.FailureType = "mismatch"
	e.Reason = "mismatch"
	e.ActualOmitted = true
	e.Example = json.RawMessage(`{"kind":"credit","input":[0,1,0],"expected":2}`)
	row, err := s.PropertyResult(importReport(t, s, rp).ResultIDs[0])
	require.NoError(t, err)
	require.True(t, row.Execution.ActualOmitted)
	require.Equal(t, "reproduced", row.Comparison)
	for _, seconds := range []int{-120, -5, 5, 120} {
		r.ReportID = fmt.Sprintf("clock%d", seconds)
		r.ExecutedAt = time.Now().UTC().Add(time.Duration(seconds) * time.Second)
		_, _, err := s.ImportPropertyReport(r, "ci")
		if seconds > 5 {
			require.ErrorIs(t, err, ErrReportClock)
		} else {
			require.NoError(t, err)
		}
	}
}

func TestPropertyYearOfEvidenceAndMixedScopes(t *testing.T) {
	s, tc, r := reportFixture(t)
	r.ExecutedAt = r.ExecutedAt.Add(-365 * 24 * time.Hour)
	e := &r.Results[0]
	e.Status = "PASS"
	e.Example = nil
	e.Reason = ""
	e.FailureType = ""
	e.Exploration = &Exploration{Budget: 30, Accepted: 30, Goals: map[string]int{"retry": 0}}
	for i := 0; i < 365; i++ {
		r.ExecutedAt = r.ExecutedAt.Add(24 * time.Hour)
		r.ReportID = fmt.Sprintf("daily%d", i)
		importReport(t, s, r)
	}
	r.Environment = "stage"
	e.Status = "ERROR"
	e.Reason = "setup"
	e.Exploration = &Exploration{Budget: 1}
	for _, offset := range []int{-1, 1} {
		r.ReportID = fmt.Sprintf("stage%d", offset)
		r.ExecutedAt = r.ExecutedAt.Add(time.Duration(offset*2+1) * time.Minute)
		importReport(t, s, r)
		start := time.Now()
		h, err := s.PropertyHistory(tc.ID)
		require.NoError(t, err)
		raw, err := json.Marshal(h)
		require.NoError(t, err)
		duration := time.Since(start)
		start = time.Now()
		signals, err := s.propertySignals()
		require.NoError(t, err)
		t.Logf("%d rows, %d bytes, read + JSON %s, signals %s", len(h.Evidence), len(raw), duration, time.Since(start))
		sig := signals[tc.ID]
		require.True(t, sig.NeedsReview)
		require.Len(t, sig.Scopes, 2)
		for _, scope := range sig.Scopes {
			if scope.Environment == "dev" {
				require.Equal(t, 1, scope.Missed)
			} else {
				require.Equal(t, 1, scope.Unreported)
			}
		}
		if offset < 0 {
			require.Equal(t, "PASS", sig.Status)
		} else {
			require.Equal(t, "ERROR", sig.Status)
		}
	}
}

func TestPropertyPreviewIncludesReopenedDuplicate(t *testing.T) {
	s, _, r := reportFixture(t)
	orig := importReport(t, s, r)
	a, err := s.PropertyResult(orig.ResultIDs[0])
	require.NoError(t, err)
	r.ReportID = "other"
	r.Results[0].Example = json.RawMessage(`{"kind":"credit","input":[0,0,1],"expected":2,"actual":3}`)
	b, err := s.PropertyResult(importReport(t, s, r).ResultIDs[0])
	require.NoError(t, err)
	old, err := s.PropertyRemovalImpact(orig.RunID)
	require.NoError(t, err)
	require.Equal(t, []FindingTransition{{a.FindingID, "open", "withdrawn"}}, old.Transitions)
	require.NoError(t, s.ReviewPropertyFinding(b.FindingID, "qa", ReviewInput{State: "duplicate", PrimaryID: a.FindingID, ResultID: b.ResultID, Reason: "related"}))
	require.ErrorIs(t, s.RemoveReviewedReport(orig.RunID, "admin", "stale", old.Revision), ErrImpactChanged)
	updated, err := s.PropertyRemovalImpact(orig.RunID)
	require.NoError(t, err)
	require.Contains(t, updated.Transitions, FindingTransition{b.FindingID, "duplicate", "open"})
	require.NoError(t, s.RemoveReviewedReport(orig.RunID, "admin", "withdraw", updated.Revision))
}

func TestPropertyReopenAndScopeExpiry(t *testing.T) {
	s, tc, r := reportFixture(t)
	orig := importReport(t, s, r)
	id := orig.ResultIDs[0]
	ev, err := s.PropertyResult(id)
	require.NoError(t, err)
	decision := func(in ReviewInput) error {
		in.ResultID = id
		in.Reason = "review"
		return s.ReviewPropertyFinding(ev.FindingID, "qa", in)
	}
	require.NoError(t, decision(ReviewInput{State: "accepted exception"}))
	signals, err := s.propertySignals()
	require.NoError(t, err)
	require.Equal(t, 1, signals[tc.ID].Exceptions)
	h, err := s.PropertyHistory(tc.ID)
	require.NoError(t, err)
	reopen := ReviewInput{State: "open", PreviousDecision: h.Decisions[0].ID}
	require.NoError(t, decision(reopen))
	require.NoError(t, decision(ReviewInput{State: "incorrect rule"}))
	require.ErrorIs(t, decision(reopen), ErrReportInvalid)
	require.NoError(t, s.RemovePropertyReport(orig.RunID, "admin", "withdrawn"))
	signals, err = s.propertySignals()
	require.NoError(t, err)
	require.True(t, signals[tc.ID].NeedsReview)
	r.ReportID = "clean"
	r.ExecutedAt = r.ExecutedAt.Add(time.Hour)
	e := &r.Results[0]
	e.Example = nil
	e.Reason = ""
	e.Status = "PASS"
	e.FailureType = ""
	e.Exploration = &Exploration{Budget: 1, Accepted: 1, Goals: map[string]int{"retry": 1}}
	current := importReport(t, s, r)
	signals, err = s.propertySignals()
	require.NoError(t, err)
	require.True(t, signals[tc.ID].Removed)
	require.False(t, signals[tc.ID].NeedsReview)
	require.NoError(t, s.RetirePropertyScope(current.ResultIDs[0], "admin", "end dev"))
	signals, err = s.propertySignals()
	require.NoError(t, err)
	require.Empty(t, signals[tc.ID].Scopes)
	r.ReportID = "return"
	r.ExecutedAt = r.ExecutedAt.Add(time.Second)
	importReport(t, s, r)
	signals, err = s.propertySignals()
	require.NoError(t, err)
	require.Len(t, signals[tc.ID].Scopes, 1)
	require.Error(t, s.RetirePropertyScope(current.ResultIDs[0], "admin", "stale"))
}

func TestPropertyRunsSeparateFromAnalytics(t *testing.T) {
	s, _, r := reportFixture(t)
	orig := importReport(t, s, r)
	importReport(t, s, replayReport(r, orig.ResultIDs[0]))
	r.ReportID = "missed"
	e := &r.Results[0]
	e.Example = nil
	e.Reason = ""
	e.Status = "PASS"
	e.FailureType = ""
	e.Exploration = &Exploration{Budget: 1, Accepted: 1, Goals: map[string]int{"retry": 0}}
	importReport(t, s, r)
	list, _, err := s.GetTestRuns(RunFilter{})
	require.NoError(t, err)
	require.Len(t, list, 3)
	for _, item := range list {
		require.True(t, item.PropertyReport)
	}
	run := models.TestRun{Name: "ordinary"}
	require.NoError(t, s.CreateTestRun(&run))
	for _, status := range []models.ExecutionStatus{"PASS", "FAIL"} {
		require.NoError(t, s.AddRunResult(&models.RunResult{TestRunID: run.ID, Status: status, StartTime: r.ExecutedAt}))
	}
	summary, err := s.GetAnalyticsSummary(time.Time{}, time.Time{}, "")
	require.NoError(t, err)
	require.Equal(t, 0.5, summary.PassRate)
	trend, err := s.GetTrendData(time.Time{}, time.Time{}, "")
	require.NoError(t, err)
	require.Len(t, trend, 1)
	require.Equal(t, 0.5, trend[0].PassRate)
}

func TestPropertyRetirementSurvivesWithdrawal(t *testing.T) {
	for _, scenario := range []string{"retire-then-withdraw", "withdraw-then-retire", "only-withdrawn", "withdraw-replay-tree"} {
		t.Run(scenario, func(t *testing.T) {
			s, tc, r := reportFixture(t)
			e := &r.Results[0]
			e.Example = nil
			e.Reason = ""
			e.Status = "PASS"
			e.FailureType = ""
			e.Exploration = &Exploration{Budget: 1, Accepted: 1, Goals: map[string]int{"retry": 1}}
			var first PropertyReceipt
			if scenario != "only-withdrawn" {
				first = importReport(t, s, r)
			}
			r.ReportID = "new"
			r.ExecutedAt = r.ExecutedAt.Add(time.Minute)
			if scenario == "withdraw-replay-tree" {
				e.Status = "FAIL"
				e.Example = json.RawMessage(`{"kind":"credit","input":[0,1,0],"expected":2,"actual":3}`)
				e.Reason = "mismatch"
				e.FailureType = "mismatch"
				e.Exploration.Reduction = "complete"
			}
			second := importReport(t, s, r)
			if scenario == "withdraw-replay-tree" {
				importReport(t, s, replayReport(r, second.ResultIDs[0]))
				e.Status = "PASS"
				e.Example = nil
				e.Reason = ""
				e.FailureType = ""
				e.Exploration.Reduction = ""
			}
			retire := func(id string) { require.NoError(t, s.RetirePropertyScope(id, "admin", "environment retired")) }
			if scenario == "retire-then-withdraw" || scenario == "withdraw-replay-tree" {
				retire(second.ResultIDs[0])
			}
			backup := filepath.Join(t.TempDir(), "retired.db")
			if scenario == "withdraw-replay-tree" {
				require.NoError(t, s.BackupToFile(backup))
			}
			require.NoError(t, s.RemovePropertyReport(second.RunID, "admin", "incorrect environment"))
			if scenario == "withdraw-replay-tree" {
				before, err := s.PropertyHistory(tc.ID)
				require.NoError(t, err)
				require.Len(t, before.Evidence, 3)
				require.NotNil(t, before.Evidence[0].RemovedAt)
				require.Equal(t, before.Evidence[0].RemovedAt, before.Evidence[1].RemovedAt)
				require.NoError(t, s.RestoreDatabase(backup))
				after, err := s.PropertyHistory(tc.ID)
				require.NoError(t, err)
				require.Len(t, after.Evidence, len(before.Evidence))
				require.Len(t, before.Decisions, 1)
				require.Equal(t, "withdrawn", before.Decisions[0].State)
				require.Len(t, after.Decisions, 1)
				require.Equal(t, before.Decisions[0].CreatedAt, after.Decisions[0].CreatedAt)
				require.Equal(t, *after.Evidence[0].RemovedAt, after.Decisions[0].CreatedAt)
				require.Equal(t, after.Decisions[0].CreatedAt, after.Findings[0].DecisionAt)
				require.Equal(t, before.Decisions[0].Actor, after.Decisions[0].Actor)
				require.Equal(t, before.Decisions[0].Reason, after.Decisions[0].Reason)
				for i, row := range after.Evidence {
					require.Equal(t, before.Evidence[i].RemovedAt, row.RemovedAt)
					require.Equal(t, before.Evidence[i].RemovedBy, row.RemovedBy)
					require.Equal(t, before.Evidence[i].RemovalReason, row.RemovalReason)
				}
			}
			if scenario == "only-withdrawn" {
				retire(second.ResultIDs[0])
			}
			if scenario == "withdraw-then-retire" {
				retire(first.ResultIDs[0])
			}
			signals, err := s.propertySignals()
			require.NoError(t, err)
			require.True(t, signals[tc.ID].Removed)
			require.False(t, signals[tc.ID].NeedsReview)
			require.Empty(t, signals[tc.ID].Scopes)
			r.ReportID = "back"
			r.ExecutedAt = r.ExecutedAt.Add(time.Minute)
			importReport(t, s, r)
			signals, err = s.propertySignals()
			require.NoError(t, err)
			require.Len(t, signals[tc.ID].Scopes, 1)
		})
	}
}
