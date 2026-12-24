package tests

import (
	"encoding/json"
	"errors"
	"io"
	"log"
	"net/http"
	"ttgo/internal/api/authctx"
	"ttgo/internal/api/httpx"
	"ttgo/pkg/tracker/models"
	"ttgo/pkg/tracker/store"
)

// handleListVersions returns all version history entries for a test case, newest first.
// GET /api/tests/{id}/versions
func (h *Handler) ListVersions(w http.ResponseWriter, r *http.Request) {
	testCaseID := r.PathValue("id")
	versions, err := h.store.ListVersions(testCaseID)
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, err)
		return
	}
	log.Printf("versions list: testCaseID=%s count=%d", testCaseID, len(versions))
	httpx.JSON(w, http.StatusOK, versions)
}

// handleGetVersion returns a single version entry for a test case.
// GET /api/tests/{id}/versions/{vid}
func (h *Handler) GetVersion(w http.ResponseWriter, r *http.Request) {
	testCaseID := r.PathValue("id")
	versionID := r.PathValue("vid")
	v, err := h.store.GetVersion(testCaseID, versionID)
	if err != nil {
		httpx.Error(w, http.StatusNotFound, err)
		return
	}
	httpx.JSON(w, http.StatusOK, v)
}

// handleRestoreVersion restores a test case to a previous version snapshot.
// @Summary Restore a saved test case
// @Description Provide the current edit token to reject a stale restore. Omitting it retains the legacy unconditional restore.
// @Tags tests
// @Accept json
// @Produce json
// @Param id path string true "Test case ID"
// @Param vid path string true "Version ID"
// @Param body body object{expected_edit_token=string} false "Edit precondition"
// @Success 200 {object} models.TestCase
// @Failure 400 {object} map[string]string
// @Failure 403 {object} map[string]string
// @Failure 409 {object} map[string]interface{}
// @Router /tests/{id}/versions/{vid}/restore [post]
func (h *Handler) RestoreVersion(w http.ResponseWriter, r *http.Request) {
	testCaseID := r.PathValue("id")
	versionID := r.PathValue("vid")

	var userID, userName string
	if u := authctx.UserFromRequest(r); u != nil {
		userID = u.ID
		userName = u.DisplayName
	}

	var req struct {
		ExpectedEditToken string `json:"expected_edit_token"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil && !errors.Is(err, io.EOF) {
		httpx.Error(w, http.StatusBadRequest, err)
		return
	}
	updated, err := h.store.RestoreTestCaseChecked(testCaseID, versionID, userID, userName, req.ExpectedEditToken)
	if errors.Is(err, store.ErrEditConflict) {
		writeCaseConflict(w, updated)
		return
	}
	if err != nil {
		if propertyError(w, err) {
			return
		}
		httpx.Error(w, http.StatusInternalServerError, err)
		return
	}
	updated.EditToken = models.TestCaseEditToken(updated)
	log.Printf("versions restore: testCaseID=%s versionID=%s userID=%s", testCaseID, versionID, userID)
	httpx.JSON(w, http.StatusOK, updated)
}
