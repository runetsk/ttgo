package runs

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"
	"ttgo/internal/api/authctx"
	"ttgo/internal/api/httpx"
	apiws "ttgo/internal/api/websocket"
	"ttgo/pkg/tracker/store"

	"gorm.io/gorm"
)

// Reject duplicate keys, explicit nulls (especially null counts) and deeply
// nested JSON before Go's decoder can silently collapse them.
func validPropertyJSON(d *json.Decoder, depth int) bool {
	if depth > 12 {
		return false
	}
	tok, err := d.Token()
	if err != nil || tok == nil {
		return false
	}
	if tok == json.Delim('{') || tok == json.Delim('[') {
		keys := map[string]bool{}
		for d.More() {
			if tok == json.Delim('{') {
				k, err := d.Token()
				key, ok := k.(string)
				if err != nil || !ok || key != strings.ToLower(key) || keys[key] {
					return false
				}
				keys[key] = true
			}
			if !validPropertyJSON(d, depth+1) {
				return false
			}
		}
		// Do not invent a duration or measured counts when a producer omits them.
		if depth == 2 && keys["case_id"] && !keys["duration_ms"] {
			return false
		}
		if depth == 3 && keys["budget"] && (!keys["accepted"] || !keys["discarded"] || !keys["shrinks"]) {
			return false
		}
		_, err = d.Token()
		return err == nil
	}
	return true
}

func readPropertyJSON(w http.ResponseWriter, r *http.Request, v any) bool {
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 1<<20))
	if err != nil {
		httpx.Error(w, 413, errors.New("property request exceeds 1 MiB"))
		return false
	}
	d := json.NewDecoder(bytes.NewReader(body))
	d.DisallowUnknownFields()
	if !validPropertyJSON(json.NewDecoder(bytes.NewReader(body)), 0) || d.Decode(v) != nil || d.Decode(new(any)) != io.EOF {
		httpx.Error(w, 400, errors.New("invalid property JSON or unexpected fields"))
		return false
	}
	return true
}

func propertyError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, store.ErrReportClock):
		httpx.JSON(w, 400, map[string]string{"error": err.Error(), "code": "clock_skew"})
	case errors.Is(err, store.ErrReportInvalid):
		if strings.HasSuffix(err.Error(), "check runner clocks") {
			httpx.JSON(w, 400, map[string]string{"error": err.Error(), "code": "replay_clock"})
			return
		}
		httpx.Error(w, 400, err)
	case errors.Is(err, store.ErrReportsOff):
		httpx.Error(w, 403, err)
	case errors.Is(err, gorm.ErrRecordNotFound):
		httpx.Error(w, 404, err)
	case errors.Is(err, store.ErrReportConflict), errors.Is(err, store.ErrImpactChanged):
		httpx.Error(w, 409, err)
	case errors.Is(err, store.ErrEvidenceRemoved):
		httpx.Error(w, 410, err)
	default:
		httpx.Error(w, 500, errors.New("property evidence operation failed"))
	}
}

// @Summary Import one immutable exploration or direct replay
// @Tags runs
// @Security BearerAuth
// @Accept json
// @Produce json
// @Param body body store.PropertyReport true "Property report schema 1"
// @Success 201 {object} store.PropertyReceipt
// @Success 200 {object} store.PropertyReceipt
// @Failure 400,403,409,410,413 {object} object{error=string}
// @Router /runs/property-reports [post]
func (h *Handler) ImportPropertyReport(w http.ResponseWriter, r *http.Request) {
	var report store.PropertyReport
	if !readPropertyJSON(w, r, &report) {
		return
	}
	token := authctx.TokenFromContext(r.Context())
	if token == nil || token.Scope != "write" || token.PropertySource == "" || token.PropertySource != report.Source {
		httpx.Error(w, 403, errors.New("use a write token assigned to this property source"))
		return
	}
	receipt, created, err := h.store.ImportPublishedReport(report, authctx.ActorID(r.Context()), token.Description+" ("+token.ID+")")
	if err != nil {
		propertyError(w, err)
		return
	}
	if created {
		if run, err := h.store.GetTestRun(receipt.RunID); err == nil && run != nil {
			if h.hub != nil {
				h.hub.Broadcast(apiws.NewEvent(apiws.EventRunCreated, "runs:*", run))
			}
			if h.notifyRunCompleted != nil {
				h.notifyRunCompleted(r.Context(), run)
			}
		}
		h.propertyChanged("", receipt.RunID, "")
		httpx.JSON(w, 201, receipt)
		return
	}
	httpx.JSON(w, 200, receipt)
}

// @Summary Read property history without inline examples
// @Tags runs
// @Security BearerAuth
// @Produce json
// @Param id path string true "Property case ID"
// @Success 200 {object} store.PropertyHistory
// @Router /property-history/{id} [get]
func (h *Handler) PropertyHistory(w http.ResponseWriter, r *http.Request) {
	history, err := h.store.PropertyHistory(r.PathValue("id"))
	if err != nil {
		propertyError(w, err)
		return
	}
	httpx.JSON(w, 200, history)
}

// @Summary Read a saved synthetic example for review or direct replay
// @Tags runs
// @Security BearerAuth
// @Produce json
// @Param id path string true "Original result ID"
// @Success 200 {object} store.PropertyEvidence
// @Failure 404,410 {object} object{error=string}
// @Router /property-results/{id} [get]
func (h *Handler) PropertyResult(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	result, err := h.store.PropertyResult(r.PathValue("id"))
	if err != nil {
		propertyError(w, err)
		return
	}
	if token := authctx.TokenFromContext(r.Context()); token != nil && token.PropertySource != "" && token.PropertySource != result.Source {
		httpx.Error(w, 403, errors.New("result belongs to a different source"))
		return
	}
	httpx.JSON(w, 200, result)
}

// @Summary Record a signed-in reviewer's finding disposition
// @Tags runs
// @Accept json
// @Param id path string true "Finding ID"
// @Param body body store.ReviewInput true "Decision and supporting result"
// @Success 204
// @Router /property-findings/{id}/decisions [post]
func (h *Handler) ReviewPropertyFinding(w http.ResponseWriter, r *http.Request) {
	user := authctx.UserFromRequest(r)
	if user == nil {
		httpx.Error(w, 403, errors.New("a signed-in reviewer is required"))
		return
	}
	var in store.ReviewInput
	if !readPropertyJSON(w, r, &in) {
		return
	}
	if err := h.store.ReviewPropertyFinding(r.PathValue("id"), user.ID, in); err != nil {
		propertyError(w, err)
		return
	}
	h.propertyChanged(r.PathValue("id"), "", "")
	w.WriteHeader(204)
}

// @Summary Preview a property withdrawal and dependent replays
// @Tags runs
// @Produce json
// @Param id path string true "Run ID"
// @Success 200 {object} store.RemovalImpact
// @Router /property-reports/{id}/impact [get]
func (h *Handler) PropertyRemovalImpact(w http.ResponseWriter, r *http.Request) {
	user := authctx.UserFromRequest(r)
	if user == nil || user.Role != "admin" {
		httpx.Error(w, 403, errors.New("administrator session required"))
		return
	}
	impact, err := h.store.PropertyRemovalImpact(r.PathValue("id"))
	if err != nil {
		propertyError(w, err)
		return
	}
	httpx.JSON(w, 200, impact)
}

// @Summary Remove a report and dependent replays (admin session)
// @Tags runs
// @Accept json
// @Param id path string true "Run ID"
// @Param body body object{reason=string,revision=string} true "Removal reason"
// @Success 204
// @Router /property-reports/{id}/remove [post]
func (h *Handler) RemovePropertyReport(w http.ResponseWriter, r *http.Request) {
	user := authctx.UserFromRequest(r)
	if user == nil || user.Role != "admin" {
		httpx.Error(w, 403, errors.New("administrator session required"))
		return
	}
	var in struct {
		Reason   string `json:"reason"`
		Revision string `json:"revision"`
	}
	if !readPropertyJSON(w, r, &in) {
		return
	}
	if in.Revision == "" {
		httpx.Error(w, 400, errors.New("preview the withdrawal first"))
		return
	}
	if err := h.store.RemoveReviewedReport(r.PathValue("id"), user.ID, in.Reason, in.Revision); err != nil {
		propertyError(w, err)
		return
	}
	h.propertyChanged("", r.PathValue("id"), "")
	w.WriteHeader(204)
}

func (h *Handler) propertyChanged(findingID, runID, resultID string) {
	if h.hub == nil {
		return
	}
	ids, err := h.store.PropertyChangeCases(findingID, runID, resultID)
	if err != nil {
		return
	}
	h.hub.Broadcast(apiws.NewEvent("property_changed", "properties:*", map[string]any{"case_ids": ids}))
}

// @Summary Retire the current property exploration for a source and environment
// @Tags runs
// @Accept json
// @Param id path string true "Latest exploration result ID"
// @Param body body object{reason=string} true "Retirement reason"
// @Success 204
// @Router /property-results/{id}/retire [post]
func (h *Handler) RetirePropertyScope(w http.ResponseWriter, r *http.Request) {
	user := authctx.UserFromRequest(r)
	if user == nil || user.Role != "admin" {
		httpx.Error(w, 403, errors.New("administrator session required"))
		return
	}
	var in struct {
		Reason string `json:"reason"`
	}
	if !readPropertyJSON(w, r, &in) {
		return
	}
	id := r.PathValue("id")
	if err := h.store.RetirePropertyScope(id, user.ID, in.Reason); err != nil {
		propertyError(w, err)
		return
	}
	h.propertyChanged("", "", id)
	w.WriteHeader(204)
}
