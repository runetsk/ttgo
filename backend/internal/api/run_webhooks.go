package api

import (
	"context"
	"log/slog"
	"time"
	"ttgo/pkg/tracker/models"
)

func (s *Server) notifyRunCompleted(ctx context.Context, run *models.TestRun) {
	if s.webhookQueue == nil {
		return
	}

	event := &WebhookEvent{
		property:   run.PropertyReport,
		Event:      "run.completed",
		RunID:      run.ID,
		RunName:    run.Name,
		CategoryID: run.CategoryID,
		Status:     string(run.Status),
		CreatedAt:  run.CreatedAt,
	}

	if event.property {
		if _, queued := s.propertyInFlight.LoadOrStore(run.ID, true); queued {
			return
		}
	}
	select {
	case s.webhookQueue <- event:
	default:
		if event.property {
			s.propertyInFlight.Delete(run.ID)
			return
		}
		slog.WarnContext(ctx, "webhook queue full, dropping event", "run_id", run.ID)
	}
}

func (s *Server) resumePropertyNotifications() {
	ids, err := s.store.PendingPropertyNotifications()
	if err != nil {
		slog.Error("webhook: could not list pending property events", "error", err)
		return
	}
	for _, id := range ids {
		if len(s.webhookQueue) >= cap(s.webhookQueue) {
			return
		}
		if _, busy := s.propertyInFlight.Load(id); busy {
			continue
		}
		run, err := s.store.PendingPropertyRun(id)
		if err != nil || run == nil {
			slog.Warn("webhook: missing property run", "run_id", id)
			continue
		}
		s.notifyRunCompleted(context.Background(), run)
	}
}

func (s *Server) pollPropertyNotifications() {
	defer s.propertyWorker.Done()
	tick := time.NewTicker(30 * time.Second)
	defer tick.Stop()
	for {
		select {
		case <-s.rateStop:
			return
		case <-tick.C:
			s.resumePropertyNotifications()
		}
	}
}
