package agent

import (
	"fmt"

	"consensys-asko11y-app/pkg/mcp"
)

func ConvertMCPToolsToOpenAI(tools []mcp.Tool) []OpenAITool {
	result := make([]OpenAITool, 0, len(tools))
	for _, t := range tools {
		result = append(result, OpenAITool{
			Type: "function",
			Function: OpenAIFunction{
				Name:        t.Name,
				Description: t.Description,
				Parameters:  t.InputSchema,
			},
		})
	}
	return result
}

// readArtifactToolSpec builds the OpenAI tool definition for read_artifact.
// The description pushes filtering and aggregation into the jq program and
// states the token budget, so only the result enters the context.
func readArtifactToolSpec() OpenAITool {
	return OpenAITool{
		Type: "function",
		Function: OpenAIFunction{
			Name:        readArtifactToolName,
			Description: fmt.Sprintf("Reads part of a stored tool result. Use the id from a [artifact: aN] line. The jq argument is a full jq program run on the stored value; filter and aggregate in it so only the result enters the context. Examples: .[] | select(.level == \"error\"); group_by(.pod) | map({pod: .[0].pod, n: length}); sort_by(-.value) | .[:10]; map(.value) | add / length. Each output value is one line: .[] pages an array, while . on an array returns it as one item. A plain-text artifact is one JSON string: use split(\"\\n\"), test(\"regex\") or .[N:M]. The program sees only the artifact (no env, input or modules) and stops after %s.", readArtifactJQTimeout),
			Parameters: map[string]interface{}{
				"type": "object",
				"properties": map[string]interface{}{
					"id": map[string]interface{}{
						"type":        "string",
						"description": "Artifact id from the [artifact: aN] line, for example a3",
					},
					"jq": map[string]interface{}{
						"type":        "string",
						"description": "jq program; omit or use . for the whole value",
					},
					"limit": map[string]interface{}{
						"type":        "integer",
						"description": fmt.Sprintf("Token budget for the response (default %d, maximum %d)", DefaultReadArtifactMaxTokens, readArtifactMaxTokensCeiling),
					},
				},
				"required": []string{"id"},
			},
		},
	}
}

// isMetaTool reports whether a tool name is an internal capability (skill
// loading, tool discovery, artifact reads) and not a data tool exposed by an
// MCP server. Meta-tools change run state, so they must never be served from
// the stall cache, never count as progress, and never become evidence.
func isMetaTool(name string) bool {
	return name == loadSkillToolName || name == searchToolsToolName || name == readArtifactToolName
}
