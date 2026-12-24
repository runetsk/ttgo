package tests

import (
	"encoding/json"
	"errors"
	"net/http"
	"ttgo/internal/api/httpx"
	"ttgo/pkg/tracker/models"
	"ttgo/pkg/tracker/store"
)

func propertyError(w http.ResponseWriter, err error) bool {
	switch {
	case errors.Is(err, models.ErrInvalidProperty), errors.Is(err, store.ErrUnknownRevision):
		httpx.Error(w, http.StatusBadRequest, err)
	case errors.Is(err, store.ErrPropertyReadOnly):
		httpx.Error(w, http.StatusForbidden, err)
	default:
		return false
	}
	return true
}

// ResolveProperties godoc
// @Summary Resolve saved property bindings without recording results
// @Description Matches each exact case and revision pair in request order. Returns the case name and the pinned definition. For historical pairs, current_property includes the current definition from the same transaction.
// @Tags tests
// @Accept json
// @Produce json
// @Param body body []store.PropertyBinding true "Saved bindings"
// @Success 200 {array} store.ResolvedProperty
// @Failure 400 {object} map[string]string
// @Router /tests/resolve-properties [post]
func (h *Handler) ResolveProperties(w http.ResponseWriter, r *http.Request) {
	var bindings []store.PropertyBinding
	if err := json.NewDecoder(r.Body).Decode(&bindings); err != nil || len(bindings) == 0 || len(bindings) > httpx.MaxBulkIDs {
		httpx.JSON(w, http.StatusBadRequest, map[string]string{"error": "provide 1 to 500 property bindings"})
		return
	}
	resolved, err := h.store.ResolveProperties(bindings)
	if err != nil {
		if !propertyError(w, err) {
			httpx.Error(w, http.StatusInternalServerError, err)
		}
		return
	}
	httpx.JSON(w, http.StatusOK, resolved)
}
