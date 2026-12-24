package api

import (
	"fmt"
	"strings"
	"testing"
	"time"
	"ttgo/pkg/tracker/models"
	"ttgo/pkg/tracker/store"

	"github.com/stretchr/testify/require"
)

func TestPropertyNotificationRecovery(t *testing.T) {
	t.Chdir(t.TempDir())
	t.Setenv("TTGO_PROPERTY_AUTHORING", "true")
	t.Setenv("TTGO_PROPERTY_REPORTS", "true")
	db, err := store.New("notify.db")
	require.NoError(t, err)
	defer db.Close()
	folder, err := db.CreateFolder("property", nil)
	require.NoError(t, err)
	tc := &models.TestCase{Kind: "property", Name: "Check", FolderID: folder.ID, Property: &models.PropertyDefinition{Rule: "rule", Expectation: "equal", StartingState: "empty", InputDomain: "digits"}}
	require.NoError(t, db.CreateTestCase(tc))
	hash := strings.Repeat("a", 64)
	r := store.PropertyReport{Source: "ci", Schema: 1, ReportID: "notify", Build: "B", Environment: "dev", Mode: "explore", ExecutedAt: time.Now().UTC(), Results: []store.PropertyExecution{{
		PropertyBinding: store.PropertyBinding{CaseID: tc.ID, RuleRevision: tc.Property.RuleRevision, GoalRevision: tc.Property.GoalRevision},
		Framework:       "fast-check", Version: "4.11.0", Check: hash, Setup: hash, Generator: hash, Status: "PASS", Exploration: &store.Exploration{Budget: 10, Accepted: 10},
	}}}
	receipt, _, err := db.ImportPropertyReport(r, "ci")
	require.NoError(t, err)
	srv := &Server{store: db, webhookQueue: make(chan *WebhookEvent, 1)}
	srv.resumePropertyNotifications()
	require.Len(t, srv.webhookQueue, 1)
	event := <-srv.webhookQueue
	require.Equal(t, receipt.RunID, event.RunID)
	srv.dispatchWebhook(event)
	srv.resumePropertyNotifications()
	require.Empty(t, srv.webhookQueue)
	require.True(t, event.property)
	for i := 0; i < 150; i++ {
		r.ReportID = fmt.Sprintf("burst%d", i)
		_, _, err := db.ImportPropertyReport(r, "ci")
		require.NoError(t, err)
	}
	srv.webhookQueue = make(chan *WebhookEvent, 100)
	srv.resumePropertyNotifications()
	require.Len(t, srv.webhookQueue, 100)
	srv.resumePropertyNotifications()
	for len(srv.webhookQueue) > 0 {
		srv.dispatchWebhook(<-srv.webhookQueue)
	}
	srv.resumePropertyNotifications()
	require.Len(t, srv.webhookQueue, 50)
	for len(srv.webhookQueue) > 0 {
		srv.dispatchWebhook(<-srv.webhookQueue)
	}
	ids, err := db.PendingPropertyNotifications()
	require.NoError(t, err)
	require.Empty(t, ids)
}
