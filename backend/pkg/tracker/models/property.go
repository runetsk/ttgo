package models

import (
	"errors"
	"fmt"
	"regexp"
	"slices"
	"strings"
	"time"
)

const (
	KindExample  = "example"
	KindProperty = "property"
)

var ErrInvalidProperty = errors.New("invalid property definition")
var goalKey = regexp.MustCompile(`^[a-z][a-z0-9_-]{0,63}$`)

type PropertyGoal struct {
	Key        string `json:"key"`
	Definition string `json:"definition"`
	Minimum    int    `json:"minimum"`
}

type PropertyDefinition struct {
	Rule          string         `json:"rule"`
	InputDomain   string         `json:"input_domain"`
	StartingState string         `json:"starting_state"`
	Expectation   string         `json:"expectation"`
	CodeReference string         `json:"code_reference,omitempty"`
	Goals         []PropertyGoal `json:"goals"`
	RuleRevision  string         `json:"rule_revision" readonly:"true"`
	GoalRevision  string         `json:"goal_revision" readonly:"true"`
}

func propertyText(s string) string {
	return strings.TrimSpace(strings.ReplaceAll(strings.ReplaceAll(s, "\r\n", "\n"), "\r", "\n"))
}

// NormalizeDefinition validates a complete definition and replaces any client
// revisions. The explicit v1 shapes keep future metadata out of both identities.
func (tc *TestCase) NormalizeDefinition() error {
	p := tc.Property
	if tc.Kind == "" {
		tc.Kind = KindExample
	}
	if tc.Kind == KindExample && p == nil {
		return nil
	}
	if tc.Kind != KindProperty || p == nil || len(tc.Steps) != 0 {
		return fmt.Errorf("%w: use example with steps or property with a definition", ErrInvalidProperty)
	}
	p.Rule = propertyText(p.Rule)
	p.InputDomain = propertyText(p.InputDomain)
	p.StartingState = propertyText(p.StartingState)
	p.Expectation = propertyText(p.Expectation)
	p.CodeReference = propertyText(p.CodeReference)
	if p.Rule == "" || p.InputDomain == "" || p.StartingState == "" || p.Expectation == "" {
		return fmt.Errorf("%w: rule, input domain, starting state and expectation are required", ErrInvalidProperty)
	}
	if p.Goals == nil {
		p.Goals = []PropertyGoal{}
	}
	seen := make(map[string]bool)
	for i := range p.Goals {
		g := &p.Goals[i]
		g.Key = strings.TrimSpace(g.Key)
		g.Definition = propertyText(g.Definition)
		if !goalKey.MatchString(g.Key) || seen[g.Key] || g.Definition == "" || g.Minimum < 1 || g.Minimum > 2147483647 {
			return fmt.Errorf("%w: goal %d needs a unique lowercase key, definition and positive 32-bit minimum", ErrInvalidProperty, i+1)
		}
		seen[g.Key] = true
	}
	slices.SortFunc(p.Goals, func(a, b PropertyGoal) int { return strings.Compare(a.Key, b.Key) })
	p.RuleRevision = hashShape([]string{"rule-v1", p.Rule, p.InputDomain, p.StartingState, p.Expectation})
	p.GoalRevision = hashShape([]any{"goals-v1", p.Goals})
	return nil
}

type PropertyScope struct {
	Source          string    `json:"source"`
	Environment     string    `json:"environment"`
	Build           string    `json:"build"`
	Status          string    `json:"status"`
	ExecutedAt      time.Time `json:"executed_at"`
	HistoricalGoals bool      `json:"historical_goals,omitempty"`
	Missed          int       `json:"missed"`
	Unreported      int       `json:"unreported"`
}
type PropertySignal struct {
	Exceptions      int             `json:"exceptions,omitempty"`
	RetiredRules    int             `json:"retired_rules,omitempty"`
	PendingRemoval  bool            `json:"-"`
	Scopes          []PropertyScope `json:"scopes,omitempty" gorm:"-"`
	NeedsReview     bool            `json:"needs_review,omitempty"`
	CaseID          string          `json:"-"`
	Status          string          `json:"status"`
	Build           string          `json:"build,omitempty"`
	Source          string          `json:"source,omitempty"`
	Environment     string          `json:"environment,omitempty"`
	ExecutedAt      *time.Time      `json:"executed_at,omitempty"`
	HistoricalGoals bool            `json:"historical_goals,omitempty"`
	OpenFindings    int             `json:"open_findings"`
	Removed         bool            `json:"removed,omitempty"`
	Historical      bool            `json:"historical,omitempty"`
}
