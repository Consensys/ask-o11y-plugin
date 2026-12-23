import type { MCPServerConfig } from '../../../types/plugin';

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

/** LLM request field limits. Mirror pkg/plugin/llm_request_fields.go. */
export const MAX_LLM_REQUEST_FIELDS = 8;
export const LLM_REQUEST_FIELD_NAME_PATTERN = /^[a-z_][a-z0-9_]{0,63}(\.[A-Za-z0-9_-]{1,64})?$/;
export const RESERVED_LLM_REQUEST_FIELDS = [
  'model',
  'messages',
  'tools',
  'stream',
  'stream_options',
  'max_completion_tokens',
  'reasoning_effort',
];
export const LLM_REQUEST_FIELDS_SALT_KEY = 'llmRequestFieldsSalt';
export const LLM_REQUEST_FIELD_VARIABLES = [
  '.UserLogin',
  '.UserEmail',
  '.UserName',
  '.UserRole',
  '.UserID',
  '.OrgID',
  '.OrgName',
  '.RunID',
  '.SessionID',
  '.Workflow',
  '.Salt',
];

/** Server types offered in the MCP server form. */
export const MCP_TYPE_OPTIONS: Array<{ label: string; value: NonNullable<MCPServerConfig['type']> }> = [
  { label: 'OpenAPI', value: 'openapi' },
  { label: 'Standard MCP', value: 'standard' },
  { label: 'SSE', value: 'sse' },
  { label: 'Streamable HTTP', value: 'streamable-http' },
];

/** Service graph size limits and retention defaults. */
export const DEFAULT_SERVICE_GRAPH_MAX_NODES = 100;
export const DEFAULT_SERVICE_GRAPH_MAX_EDGES = 200;
export const SERVICE_GRAPH_MAX_NODES_LIMIT = 500;
export const SERVICE_GRAPH_MAX_EDGES_LIMIT = 1000;
export const DEFAULT_SESSION_TTL_DAYS = 90;
export const DEFAULT_GRAPHITI_EPISODE_TTL_DAYS = 30;
export const TTL_DAYS_LIMIT = 3650;

export const GRAPHITI_SCAN_INTERVAL_OPTIONS = [
  { label: 'Off', value: 'off' },
  { label: 'Every 5 minutes', value: '5m' },
  { label: 'Every 15 minutes', value: '15m' },
  { label: 'Every 30 minutes', value: '30m' },
  { label: 'Every hour', value: '1h' },
  { label: 'Every 3 hours', value: '3h' },
  { label: 'Every 12 hours', value: '12h' },
  { label: 'Every 24 hours', value: '24h' },
];

