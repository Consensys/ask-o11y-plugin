package plugin

import (
	"net/http"
	"strings"
	"unicode/utf8"
)

const (
	agentModelBase  = "base"
	agentModelLarge = "large"
)

func parseAgentModelParam(r *http.Request) (string, bool) {
	model := r.URL.Query().Get("model")
	switch model {
	case "", agentModelBase, agentModelLarge:
		return model, true
	default:
		return "", false
	}
}

// parseReasoningEffort normalises the composer's reasoning effort. An empty or
// "default" value means "let the provider decide", so the field is omitted.
func parseReasoningEffort(value string) (string, bool) {
	switch normalized := strings.ToLower(strings.TrimSpace(value)); normalized {
	case "", "default":
		return "", true
	case "low", "medium", "high":
		return normalized, true
	default:
		return "", false
	}
}

func persistSessionModel(store SessionStoreInterface, sessionID string, userID, orgID int64, model string) error {
	return store.UpdateSession(sessionID, userID, orgID, SessionUpdate{Model: &model})
}

func selectAgentModelForTask(conversationType, message string) string {
	switch strings.ToLower(strings.TrimSpace(conversationType)) {
	case "investigation", "performance", "discovery":
		return agentModelLarge
	}

	normalized := strings.ToLower(message)
	if utf8.RuneCountInString(normalized) > 700 {
		return agentModelLarge
	}

	largeSignals := []string{
		"root cause",
		"rca",
		"incident",
		"alert",
		"outage",
		"regression",
		"latency",
		"error budget",
		"slo",
		"trace",
		"topology",
		"dependency",
		"promql",
		"logql",
		"tempo",
		"loki",
		"mimir",
		"dashboard",
		"correlate",
		"compare",
		"deploy",
		"multi-step",
		"step by step",
		"investigate",
		"why",
	}
	for _, signal := range largeSignals {
		if strings.Contains(normalized, signal) {
			return agentModelLarge
		}
	}

	return agentModelBase
}

// shouldPersistAutoModel reports whether a model chosen by auto or skill
// selection must be stored on the session. Only large is sticky: it marks a
// task complex enough to keep for follow-ups, while a base choice is cheap to
// re-derive from the next message.
func shouldPersistAutoModel(modelSource, effective string) bool {
	return effective == agentModelLarge && (modelSource == "auto" || modelSource == "skill")
}
