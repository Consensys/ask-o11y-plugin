export const BUILTIN_MCP_SERVER_ID = 'mcp-grafana';
export const MCP_SERVER_TIMEOUT_SECONDS_LIMIT = 3600;

/** Token budgets for the Runtime section. Shared with the shell's validation. */
export const DEFAULT_MAX_TOTAL_TOKENS = 64000;
export const MIN_TOTAL_TOKENS = 1000;
export const MAX_TOTAL_TOKENS = 1000000;

/** Tool-discovery defaults, shared with the shell's initial state. */
export const DEFAULT_TOOL_SEARCH_MODE = 'auto';
export const DEFAULT_TOOL_SEARCH_BUDGET_TOKENS = 6000;
export const TOOL_SEARCH_BUDGET_TOKENS_LIMIT = 100000;
export const TOOL_SEARCH_MODES = [
  { label: 'Auto', value: 'auto', description: 'Turn discovery on only when the tool definitions exceed the budget' },
  { label: 'On', value: 'on', description: 'Always discover tools on demand' },
  { label: 'Off', value: 'off', description: 'Always send every tool definition' },
];

/** Server types offered in the MCP server form. */
export const MCP_TYPE_OPTIONS = [
  { label: 'OpenAPI', value: 'openapi' },
  { label: 'Standard MCP', value: 'standard' },
  { label: 'SSE', value: 'sse' },
  { label: 'Streamable HTTP', value: 'streamable-http' },
];
