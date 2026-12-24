package runs

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
	"ttgo/internal/api/authctx"
	"ttgo/pkg/tracker/models"
	"ttgo/pkg/tracker/store"

	"github.com/stretchr/testify/require"
)

func TestPropertyReportWireAndNotifier(t *testing.T) {
	t.Chdir(t.TempDir())
	t.Setenv("TTGO_PROPERTY_AUTHORING", "true")
	t.Setenv("TTGO_PROPERTY_REPORTS", "true")
	s, err := store.New("wire.db")
	require.NoError(t, err)
	defer s.Close()
	f, err := s.CreateFolder("Examples", nil)
	require.NoError(t, err)
	tc := &models.TestCase{Kind: "property", Name: "Integer", FolderID: f.ID, Property: &models.PropertyDefinition{Rule: "integer", Expectation: "equal", InputDomain: "digits", StartingState: "empty"}}
	require.NoError(t, s.CreateTestCase(tc))
	const example = "30023997515803311"
	const rounded = "30023997515803310"
	calls := 0
	h := NewHandlerWithNotifier(s, nil, func(_ context.Context, run *models.TestRun) {
		calls++
		require.Equal(t, models.StatusFail, run.Status)
		raw, err := json.Marshal(run)
		require.NoError(t, err)
		require.NotContains(t, string(raw), example)
		require.NotContains(t, string(raw), rounded)
		ev, err := s.PropertyResult(run.RunResults[0].ID)
		require.NoError(t, err)
		require.Contains(t, string(ev.Execution.Example), example)
	})
	post := func(body string, handler http.HandlerFunc) int {
		r := httptest.NewRequest("POST", "/api/runs/property-reports", bytes.NewBufferString(body))
		w := httptest.NewRecorder()
		handler(w, r.WithContext(authctx.WithToken(r.Context(), &models.ApiToken{ID: "ci", Scope: "write", PropertySource: "qa"})))
		require.NotContains(t, w.Body.String(), example)
		return w.Code
	}
	hash := strings.Repeat("a", 64)
	r := store.PropertyReport{Source: "qa", Schema: 1, ReportID: "job", Environment: "test", Build: "A", Mode: "explore", ExecutedAt: time.Now().UTC(), Results: []store.PropertyExecution{{
		PropertyBinding: store.PropertyBinding{CaseID: tc.ID, RuleRevision: tc.Property.RuleRevision, GoalRevision: tc.Property.GoalRevision},
		Framework:       "fast-check", Version: "4.11.0", Check: hash, Setup: hash, Generator: hash, Status: "FAIL", FailureType: "mismatch", Reason: "mismatch",
		Exploration: &store.Exploration{Budget: 100, Accepted: 4, Reduction: "complete"}, Example: json.RawMessage(`{"kind":"integer","input":"30023997515803311","expected":"30023997515803311","actual":"30023997515803310"}`),
	}}}
	raw, err := json.Marshal(r)
	require.NoError(t, err)
	body := string(raw)
	for _, bad := range []string{body + "{}", strings.Replace(body, `"accepted":4`, `"accepted":null`, 1), strings.Replace(body, `"discarded":0,`, "", 1), strings.Replace(body, `"duration_ms":0,`, "", 1), strings.Replace(body, `"schema":1`, `"schema":2,"schema":1`, 1)} {
		require.Equal(t, 400, post(bad, h.ImportPropertyReport))
	}
	require.Equal(t, 413, post(strings.Repeat(" ", 1<<20)+body, h.ImportPropertyReport))
	require.Equal(t, 403, post(strings.Replace(body, `"source":"qa"`, `"source":"other"`, 1), h.ImportPropertyReport))
	require.Equal(t, 400, post(strings.Replace(body, `"status":"FAIL"`, `"status":"FAIL","Status":"PASS"`, 1), h.ImportPropertyReport))
	require.Equal(t, 201, post(body, h.ImportPropertyReport))
	require.Equal(t, 200, post(body, h.ImportPropertyReport))
	require.Equal(t, 409, post(strings.Replace(body, `"build":"A"`, `"build":"B"`, 1), h.ImportPropertyReport))
	require.Equal(t, 1, calls)
	history, err := s.PropertyHistory(tc.ID)
	require.NoError(t, err)
	for _, source := range []string{"other", "qa"} {
		req := httptest.NewRequest("GET", "/api/property-results/id", nil)
		req.SetPathValue("id", history.Evidence[0].ResultID)
		w := httptest.NewRecorder()
		h.PropertyResult(w, req.WithContext(authctx.WithToken(req.Context(), &models.ApiToken{Scope: "write", PropertySource: source})))
		if source == "other" {
			require.Equal(t, 403, w.Code)
			require.NotContains(t, w.Body.String(), example)
		} else {
			require.Equal(t, 200, w.Code)
		}
	}
	require.Equal(t, 403, post("{}", h.ReviewPropertyFinding))
	require.Equal(t, 403, post("{}", h.RemovePropertyReport))
}
