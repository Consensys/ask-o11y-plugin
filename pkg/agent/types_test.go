package agent

import (
	"encoding/json"
	"testing"
)

func TestChatCompletionRequestMarshalUnchangedWithoutExtraFields(t *testing.T) {
	req := ChatCompletionRequest{
		Model:               "base",
		Messages:            []Message{{Role: "user", Content: "<hi> & bye"}},
		Tools:               []OpenAITool{{Type: "function", Function: OpenAIFunction{Name: "t"}}},
		Stream:              true,
		StreamOptions:       &StreamOptions{IncludeUsage: true},
		MaxCompletionTokens: 100,
		ReasoningEffort:     "low",
	}
	type plain ChatCompletionRequest
	want, err := json.Marshal(plain(req))
	if err != nil {
		t.Fatal(err)
	}
	for _, extra := range []map[string]any{nil, {}} {
		req.ExtraFields = extra
		got, err := json.Marshal(req)
		if err != nil {
			t.Fatal(err)
		}
		if string(got) != string(want) {
			t.Fatalf("body changed:\n got %s\nwant %s", got, want)
		}
	}
}

func TestChatCompletionRequestMarshalMergesExtraFields(t *testing.T) {
	req := ChatCompletionRequest{
		Model:    "base",
		Messages: []Message{{Role: "user", Content: "hi"}},
		ExtraFields: map[string]any{
			"user":     "asko11y:1:abc",
			"metadata": map[string]string{"grafana_org": "Main"},
			"model":    "must-not-override",
		},
	}
	b, err := json.Marshal(req)
	if err != nil {
		t.Fatal(err)
	}
	var got map[string]any
	if err := json.Unmarshal(b, &got); err != nil {
		t.Fatal(err)
	}
	if got["user"] != "asko11y:1:abc" {
		t.Fatalf("user = %v", got["user"])
	}
	if meta, _ := got["metadata"].(map[string]any); meta["grafana_org"] != "Main" {
		t.Fatalf("metadata = %v", got["metadata"])
	}
	if got["model"] != "base" {
		t.Fatalf("model = %v, extra field must not override a typed field", got["model"])
	}
	if _, ok := got["messages"]; !ok {
		t.Fatal("messages missing")
	}
}
