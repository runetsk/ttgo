package tests_test

import (
	"encoding/json"
	"testing"
	"ttgo/pkg/tracker/models"
	"ttgo/pkg/tracker/store"

	"github.com/stretchr/testify/require"
)

func TestPropertyLifecycle(t *testing.T) {
	t.Setenv("TTGO_PROPERTY_AUTHORING", "true")
	st := newStore(t)
	f, example := seedFolderAndTest(t, st)
	other, err := st.CreateFolder("Other", nil)
	require.NoError(t, err)
	type body = map[string]any
	request := func(method, path string, payload any, status int, dest any) {
		t.Helper()
		w := do(t, st, method, "/api/tests"+path, payload)
		require.Equal(t, status, w.Code, w.Body.String())
		if dest != nil {
			require.NoError(t, json.Unmarshal(w.Body.Bytes(), dest))
		}
	}
	save := func(path string, payload any) models.TestCase {
		t.Helper()
		var tc models.TestCase
		if path == "" {
			request("POST", path, payload, 201, &tc)
		} else {
			request("PUT", path, payload, 200, &tc)
		}
		return tc
	}
	def := models.PropertyDefinition{Rule: " credit\r\nonce ", InputDomain: "event IDs", StartingState: "empty", Expectation: "distinct IDs", RuleRevision: "forged", GoalRevision: "forged",
		Goals: []models.PropertyGoal{{Key: "separated", Definition: "delayed repeat", Minimum: 1}, {Key: "adjacent", Definition: "immediate repeat", Minimum: 1}}}
	payload := body{"folder_id": f.ID, "name": "Credit", "kind": "property", "property": def}
	a := save("", payload)
	require.Equal(t, "property", a.Kind)
	require.Equal(t, "credit\nonce", a.Property.Rule)
	require.Len(t, a.Property.RuleRevision, 64)
	require.Len(t, a.Property.GoalRevision, 64)
	require.Equal(t, "adjacent", a.Property.Goals[0].Key)
	copyCase := save("", payload)
	require.NotEqual(t, a.ID, copyCase.ID)
	require.Equal(t, a.Property, copyCase.Property)
	versions, err := st.ListVersions(a.ID)
	require.NoError(t, err)
	require.Len(t, versions, 1)
	path := "/" + a.ID
	renamed := save(path, body{"name": "renamed", "folder_id": other.ID})
	require.Equal(t, a.ID, renamed.ID)
	require.Equal(t, other.ID, renamed.FolderID)
	require.Equal(t, a.Property, renamed.Property)
	def.Goals[0].Minimum = 5
	b := save(path, body{"property": def, "expected_edit_token": renamed.EditToken})
	require.Equal(t, a.Property.RuleRevision, b.Property.RuleRevision)
	require.NotEqual(t, a.Property.GoalRevision, b.Property.GoalRevision)
	var conflict struct {
		Test models.TestCase `json:"test"`
	}
	request("PUT", path, body{"name": "stale", "expected_edit_token": renamed.EditToken}, 409, &conflict)
	require.Equal(t, b.Property, conflict.Test.Property)
	def.Expectation = "new relationship"
	c := save(path, body{"property": def, "expected_edit_token": b.EditToken})
	require.NotEqual(t, c.Property.RuleRevision, b.Property.RuleRevision)
	require.Equal(t, c.Property.GoalRevision, b.Property.GoalRevision)
	require.NotEqual(t, c.EditToken, b.EditToken)
	binding := func(tc models.TestCase) store.PropertyBinding {
		return store.PropertyBinding{CaseID: tc.ID, RuleRevision: tc.Property.RuleRevision, GoalRevision: tc.Property.GoalRevision}
	}
	query := []store.PropertyBinding{binding(a), binding(copyCase)}
	var resolved []store.ResolvedProperty
	request("POST", "/resolve-properties", query, 200, &resolved)
	require.Len(t, resolved, 2)
	require.Equal(t, a.Property, resolved[0].Property)
	require.Equal(t, "renamed", resolved[0].CaseName)
	require.Equal(t, c.Property, resolved[0].CurrentProperty)
	require.Nil(t, resolved[1].CurrentProperty)
	require.True(t, resolved[0].HistoricalRule)
	require.True(t, resolved[0].HistoricalGoals)
	require.False(t, resolved[1].HistoricalRule)
	require.Equal(t, copyCase.ID, resolved[1].CaseID)
	query[0].RuleRevision = c.Property.RuleRevision // never coexisted with original goals
	request("POST", "/resolve-properties", query, 400, nil)
	query[0].RuleRevision = "unknown"
	var invalid map[string]string
	request("POST", "/resolve-properties", []store.PropertyBinding{query[1], query[0]}, 400, &invalid)
	require.Contains(t, invalid["error"], "bindings[1]")
	require.Contains(t, invalid["error"], a.ID)
	query[0] = binding(a)
	query[0].CaseID = example.ID
	request("POST", "/resolve-properties", query, 400, nil)
	var exported struct {
		Tests []models.TestCase `json:"test_cases"`
	}
	request("POST", "/export", body{"ids": []string{a.ID}, "fields": []string{"property"}}, 200, &exported)
	require.Len(t, exported.Tests, 1)
	require.Equal(t, "property", exported.Tests[0].Kind)
	require.Equal(t, c.Property, exported.Tests[0].Property)
	restorePath := path + "/versions/" + versions[0].ID + "/restore"
	var restored models.TestCase
	before, err := st.ListVersions(a.ID)
	require.NoError(t, err)
	request("POST", restorePath, body{"expected_edit_token": b.EditToken}, 409, &conflict)
	require.Equal(t, c.EditToken, conflict.Test.EditToken)
	require.Equal(t, c.Property, conflict.Test.Property)
	after, err := st.ListVersions(a.ID)
	require.NoError(t, err)
	require.Equal(t, before, after)
	request("POST", restorePath, body{"expected_edit_token": c.EditToken}, 200, &restored)
	require.Equal(t, a.Property, restored.Property)
	require.Equal(t, models.TestCaseEditToken(&restored), restored.EditToken)
	request("POST", "/resolve-properties", []store.PropertyBinding{binding(c)}, 200, &resolved)
	require.True(t, resolved[0].HistoricalRule)
	require.Equal(t, c.Property, resolved[0].Property)
	require.Equal(t, restored.Property, resolved[0].CurrentProperty)
	require.Equal(t, "example", example.Kind)
	request("PUT", path, body{"kind": "example"}, 400, nil)
	request("PUT", "/"+example.ID, body{"kind": "property", "property": def}, 400, nil)
	request("PUT", path, body{"steps": []body{{"action": "manual"}}}, 400, nil)
	t.Setenv("TTGO_PROPERTY_AUTHORING", "false")
	request("POST", "", payload, 403, nil)
	request("PUT", path, body{"property": def}, 403, nil)
	request("POST", restorePath, nil, 403, nil)
	var readonly models.TestCase
	request("GET", path, nil, 200, &readonly)
	require.True(t, readonly.PropertyReadOnly)
	require.Equal(t, a.Property, readonly.Property)
	request("POST", "/resolve-properties", []store.PropertyBinding{binding(c)}, 200, &resolved)
	request("POST", "/export", body{"ids": []string{a.ID}, "fields": []string{"property"}}, 200, &exported)
	require.Equal(t, restored.Property, exported.Tests[0].Property)
	request("GET", path+"/versions", nil, 200, &versions)
	require.Len(t, versions, len(before)+1)
	require.Equal(t, "example", save("", body{"name": "legacy", "folder_id": f.ID}).Kind)
}

func TestPropertyReferenceOnlyChange(t *testing.T) {
	t.Setenv("TTGO_PROPERTY_AUTHORING", "true")
	st := newStore(t)
	f, _ := seedFolderAndTest(t, st)
	create := do(t, st, "POST", "/api/tests", map[string]any{
		"folder_id": f.ID, "name": "Credit", "kind": "property",
		"property": models.PropertyDefinition{Rule: "Credit once", InputDomain: "IDs", StartingState: "empty", Expectation: "distinct", CodeReference: "first.js"},
	})
	require.Equal(t, 201, create.Code)
	var tc models.TestCase
	require.NoError(t, json.Unmarshal(create.Body.Bytes(), &tc))
	binding := store.PropertyBinding{CaseID: tc.ID, RuleRevision: tc.Property.RuleRevision, GoalRevision: tc.Property.GoalRevision}
	tc.Property.CodeReference = "second.js"
	edit := do(t, st, "PUT", "/api/tests/"+tc.ID, map[string]any{"property": tc.Property})
	require.Equal(t, 200, edit.Code)
	t.Setenv("TTGO_PROPERTY_AUTHORING", "false")
	res := do(t, st, "POST", "/api/tests/resolve-properties", []store.PropertyBinding{binding})
	require.Equal(t, 200, res.Code)
	var rows []store.ResolvedProperty
	require.NoError(t, json.Unmarshal(res.Body.Bytes(), &rows))
	require.Len(t, rows, 1)
	require.Nil(t, rows[0].CurrentProperty)
	require.Equal(t, "second.js", rows[0].Property.CodeReference)
	require.False(t, rows[0].HistoricalRule)
	require.False(t, rows[0].HistoricalGoals)
}
