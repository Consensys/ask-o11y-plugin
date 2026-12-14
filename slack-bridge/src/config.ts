/**
 * Pure configuration loading for the Ask O11y Slack bridge.
 *
 * No network calls and no side effects live here, so the rules are unit
 * testable without Slack or a socket.
 */

/** Log levels accepted by `@slack/bolt`. Keep in sync with its `LogLevel`. */
export const LOG_LEVELS = ['debug', 'info', 'warn', 'error'] as const;

export type LogLevel = (typeof LOG_LEVELS)[number];

export type SlackBridgeConfig = {
  botToken: string;
  appToken: string;
  healthPort: number;
  logLevel: LogLevel;
  /** Base URL of the Grafana instance that hosts the plugin, no trailing `/`. */
  grafanaUrl: string;
  /**
   * Address a person's browser uses, no trailing `/`. Only the share link is
   * built from it; every API call uses `grafanaUrl`. Defaults to `grafanaUrl`.
   *
   * Optional in the type so a test can build a config without it; `loadConfig`
   * always sets it.
   */
  grafanaPublicUrl?: string;
  /** Service-account token used as `Authorization: Bearer`. Never logged. */
  grafanaToken: string;
  pluginId: string;
  /** Optional tenant name forwarded with every run start. */
  orgName: string;
  runTimeoutSeconds: number;
};

export const DEFAULT_HEALTH_PORT = 8081;
export const DEFAULT_LOG_LEVEL: LogLevel = 'info';
export const DEFAULT_PLUGIN_ID = 'consensys-asko11y-app';
export const DEFAULT_RUN_TIMEOUT_SECONDS = 600;
export const MIN_RUN_TIMEOUT_SECONDS = 30;
export const MAX_RUN_TIMEOUT_SECONDS = 3600;

export type Env = Record<string, string | undefined>;

/** Trim and strip one pair of surrounding quotes (copied from `.env` / compose). */
export function stripOuterQuotes(raw: string): string {
  let v = raw.trim();
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
    v = v.slice(1, -1).trim();
  }
  return v;
}

/** Read one required variable, or throw a message that names it. */
export function requireEnv(env: Env, name: string): string {
  const v = stripOuterQuotes(env[name] ?? '');
  if (!v) {
    throw new Error(`Missing required env: ${name}`);
  }
  return v;
}

/**
 * Read a Slack token and check its prefix.
 *
 * The prefix is the cheap way to catch the three mistakes that cost the most
 * time: a swapped bot/app token, a signing secret, or a truncated paste.
 */
export function requireSlackToken(
  env: Env,
  name: string,
  prefix: 'xoxb-' | 'xapp-'
): string {
  const value = requireEnv(env, name);
  if (!value.startsWith(prefix)) {
    const other = prefix === 'xoxb-' ? 'xapp-' : 'xoxb-';
    throw new Error(
      `${name} must start with ${prefix} (got "${value.slice(0, 6)}…"). ` +
        `Usually the ${prefix === 'xoxb-' ? 'bot' : 'app-level'} token was swapped with a ${other} token, ` +
        'or a Signing Secret was pasted instead. No signing secret is used in Socket Mode.'
    );
  }
  return value;
}

function readPort(env: Env): number {
  const raw = env.HEALTH_PORT;
  if (raw === undefined || raw.trim() === '') {
    return DEFAULT_HEALTH_PORT;
  }
  const value = stripOuterQuotes(raw);
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`HEALTH_PORT must be an integer between 1 and 65535 (got "${value}")`);
  }
  return port;
}

function readLogLevel(env: Env): LogLevel {
  const raw = env.LOG_LEVEL;
  if (raw === undefined || raw.trim() === '') {
    return DEFAULT_LOG_LEVEL;
  }
  const value = stripOuterQuotes(raw).toLowerCase();
  if (!(LOG_LEVELS as readonly string[]).includes(value)) {
    throw new Error(`LOG_LEVEL must be one of ${LOG_LEVELS.join(', ')} (got "${value}")`);
  }
  return value as LogLevel;
}

/** Strip every trailing `/` so path concatenation stays single-slash. */
export function normalizeBaseUrl(value: string): string {
  return value.replace(/\/+$/, '');
}

function readGrafanaUrl(env: Env): string {
  const value = normalizeBaseUrl(requireEnv(env, 'GRAFANA_URL'));
  if (value === '') {
    throw new Error('GRAFANA_URL must be an http(s) base URL, not only slashes');
  }
  return value;
}

/** Optional string: absent or blank falls back to `fallback`. */
function readOptional(env: Env, name: string, fallback: string): string {
  const raw = env[name];
  if (raw === undefined || raw.trim() === '') {
    return fallback;
  }
  return stripOuterQuotes(raw);
}

/**
 * The address a person's browser uses. It differs from `GRAFANA_URL` whenever
 * the bridge reaches Grafana on a container-internal name (`http://grafana:3000`)
 * that no reader can resolve, so a share link built from `GRAFANA_URL` would
 * point at a host the reader does not have.
 */
function readPublicUrl(env: Env, fallback: string): string {
  const raw = env.GRAFANA_PUBLIC_URL;
  if (raw === undefined || raw.trim() === '') {
    return fallback;
  }
  const value = normalizeBaseUrl(stripOuterQuotes(raw));
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error(`GRAFANA_PUBLIC_URL must be an http(s) base URL (got "${value}")`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`GRAFANA_PUBLIC_URL must be an http(s) base URL (got "${value}")`);
  }
  return value;
}

function readRunTimeout(env: Env): number {
  const raw = env.RUN_TIMEOUT_SECONDS;
  if (raw === undefined || raw.trim() === '') {
    return DEFAULT_RUN_TIMEOUT_SECONDS;
  }
  const value = stripOuterQuotes(raw);
  const seconds = Number(value);
  if (
    !Number.isInteger(seconds) ||
    seconds < MIN_RUN_TIMEOUT_SECONDS ||
    seconds > MAX_RUN_TIMEOUT_SECONDS
  ) {
    throw new Error(
      `RUN_TIMEOUT_SECONDS must be an integer between ${String(MIN_RUN_TIMEOUT_SECONDS)} and ${String(MAX_RUN_TIMEOUT_SECONDS)} (got "${value}")`
    );
  }
  return seconds;
}

/** Validate the environment and return the bridge configuration. */
export function loadConfig(env: Env = process.env): SlackBridgeConfig {
  const grafanaUrl = readGrafanaUrl(env);
  return {
    botToken: requireSlackToken(env, 'SLACK_BOT_TOKEN', 'xoxb-'),
    appToken: requireSlackToken(env, 'SLACK_APP_TOKEN', 'xapp-'),
    healthPort: readPort(env),
    logLevel: readLogLevel(env),
    grafanaUrl,
    grafanaPublicUrl: readPublicUrl(env, grafanaUrl),
    grafanaToken: requireEnv(env, 'GRAFANA_TOKEN'),
    pluginId: readOptional(env, 'PLUGIN_ID', DEFAULT_PLUGIN_ID),
    orgName: readOptional(env, 'ORG_NAME', ''),
    runTimeoutSeconds: readRunTimeout(env),
  };
}
