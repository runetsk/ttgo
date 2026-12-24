package models

import (
	"testing"

	"github.com/stretchr/testify/require"
)

func TestNormalizeProperty(t *testing.T) {
	valid := func() *TestCase {
		return &TestCase{Kind: KindProperty, Property: &PropertyDefinition{
			Rule: "r", InputDomain: "i", StartingState: "s", Expectation: "e",
		}}
	}
	base := valid()
	require.NoError(t, base.NormalizeDefinition())
	require.Empty(t, base.Property.Goals)
	for _, change := range []func(*PropertyDefinition){
		func(p *PropertyDefinition) { p.Rule += "!" }, func(p *PropertyDefinition) { p.Expectation += "!" },
		func(p *PropertyDefinition) { p.InputDomain += "!" }, func(p *PropertyDefinition) { p.StartingState += "!" },
	} {
		tc := valid()
		change(tc.Property)
		require.NoError(t, tc.NormalizeDefinition())
		require.NotEqual(t, base.Property.RuleRevision, tc.Property.RuleRevision)
		require.Equal(t, base.Property.GoalRevision, tc.Property.GoalRevision)
	}
	tc := valid()
	tc.Property.CodeReference = "a.test.js"
	tc.Property.Rule = " r\n"
	require.NoError(t, tc.NormalizeDefinition())
	require.Equal(t, base.Property.RuleRevision, tc.Property.RuleRevision)
	require.Equal(t, base.Property.GoalRevision, tc.Property.GoalRevision)
	require.NotEqual(t, TestCaseEditToken(base), TestCaseEditToken(tc))
	for _, goals := range [][]PropertyGoal{
		{{"x", "one", 0}}, {{"x", "one", -1}}, {{"x", " ", 1}}, {{"bad key", "one", 1}}, {{"x", "one", 1}, {" x ", "two", 1}},
	} {
		tc := valid()
		tc.Property.Goals = goals
		require.ErrorIs(t, tc.NormalizeDefinition(), ErrInvalidProperty)
	}
	for _, tc := range []*TestCase{{Kind: "other"}, {Kind: KindProperty}, {Kind: KindProperty, Property: &PropertyDefinition{}}, {Property: valid().Property}} {
		require.ErrorIs(t, tc.NormalizeDefinition(), ErrInvalidProperty)
	}
}
