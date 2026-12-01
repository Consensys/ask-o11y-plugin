package agent

import (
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
// The description states the supported jq subset and the token budget so the
// model narrows a read instead of pulling a whole artifact back.
func readArtifactToolSpec() OpenAITool {
	return OpenAITool{
		Type: "function",
		Function: OpenAIFunction{
			Name:        readArtifactToolName,
			Description: "Reads part of a stored tool result. Use the id from a [artifact: aN] line. The jq argument supports only: . (identity), .field, .field.sub (chained members), .[N] (index, negative from the end), .[N:M] (slice, open ends allowed), .[] (iterate array elements or object values), and | (pipe). No functions, arithmetic, select or regex. .[] yields one item per element, so use it to page a large array; . on an array yields the array as a single item. Plain-text artifacts are string-sliced with .[N:M].",
			Parameters: map[string]interface{}{
				"type": "object",
				"properties": map[string]interface{}{
					"id": map[string]interface{}{
						"type":        "string",
						"description": "Artifact id from the [artifact: aN] line, for example a3",
					},
					"jq": map[string]interface{}{
						"type":        "string",
						"description": "Expression from the supported subset; omit or use . for the whole value",
					},
					"limit": map[string]interface{}{
						"type":        "integer",
						"description": "Token budget for the response (default 4000, maximum 8000)",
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
