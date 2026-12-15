/**
 * Tests for `config.ts` — pure environment validation, no network.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  DEFAULT_HEALTH_PORT,
  DEFAULT_LOG_LEVEL,
  DEFAULT_PLUGIN_ID,
  DEFAULT_RUN_TIMEOUT_SECONDS,
  loadConfig,
  normalizeBaseUrl,
  requireSlackToken,
  stripOuterQuotes,
} from './config.ts';

const BOT = 'xoxb-1234-5678-abcdef';
const APP = 'xapp-1-A0123-456-abcdef';
const GRAFANA_URL = 'https://grafana.example.com';
const GRAFANA_TOKEN = 'glsa_0123456789abcdef';

/** The four variables every valid configuration needs. */
const BASE = {
  SLACK_BOT_TOKEN: BOT,
  SLACK_APP_TOKEN: APP,
  GRAFANA_URL,
  GRAFANA_TOKEN,
};

test('missing SLACK_BOT_TOKEN throws a message that names the variable', () => {
  assert.throws(
    () => loadConfig({ ...BASE, SLACK_BOT_TOKEN: undefined }),
    /Missing required env: SLACK_BOT_TOKEN/
  );
});

test('missing SLACK_APP_TOKEN throws a message that names the variable', () => {
  assert.throws(
    () => loadConfig({ ...BASE, SLACK_APP_TOKEN: undefined }),
    /Missing required env: SLACK_APP_TOKEN/
  );
});

test('a bot token in SLACK_APP_TOKEN names the variable, the prefix and the swap', () => {
  assert.throws(
    () => loadConfig({ ...BASE, SLACK_APP_TOKEN: BOT }),
    (e: unknown) => {
      const m = (e as Error).message;
      assert.match(m, /SLACK_APP_TOKEN/);
      assert.match(m, /xapp-/);
      assert.match(m, /swapped/);
      return true;
    }
  );
});

test('an app token in SLACK_BOT_TOKEN names the variable, the prefix and the swap', () => {
  assert.throws(
    () => loadConfig({ ...BASE, SLACK_BOT_TOKEN: APP }),
    (e: unknown) => {
      const m = (e as Error).message;
      assert.match(m, /SLACK_BOT_TOKEN/);
      assert.match(m, /xoxb-/);
      assert.match(m, /swapped/);
      return true;
    }
  );
});

test('a signing secret is rejected by prefix', () => {
  assert.throws(
    () => requireSlackToken({ SLACK_BOT_TOKEN: 'a1b2c3d4e5f6' }, 'SLACK_BOT_TOKEN', 'xoxb-'),
    /must start with xoxb-/
  );
});

test('one pair of outer quotes is stripped', () => {
  assert.equal(stripOuterQuotes('"xoxb-abc"'), 'xoxb-abc');
  assert.equal(stripOuterQuotes("'xapp-abc'"), 'xapp-abc');
  assert.equal(stripOuterQuotes('  " xoxb-abc "  '), 'xoxb-abc');
});

test('a quoted token is accepted and unquoted', () => {
  const config = loadConfig({
    ...BASE,
    SLACK_BOT_TOKEN: `"${BOT}"`,
    SLACK_APP_TOKEN: `'${APP}'`,
  });
  assert.equal(config.botToken, BOT);
  assert.equal(config.appToken, APP);
});

test('only one pair of quotes is stripped', () => {
  assert.equal(stripOuterQuotes('""xoxb-abc""'), '"xoxb-abc"');
});

test('health port and log level fall back to defaults', () => {
  const config = loadConfig(BASE);
  assert.equal(config.healthPort, DEFAULT_HEALTH_PORT);
  assert.equal(config.logLevel, DEFAULT_LOG_LEVEL);
  assert.deepEqual(Object.keys(config).sort(), [
    'appToken',
    'botToken',
    'grafanaPublicUrl',
    'grafanaToken',
    'grafanaUrl',
    'healthPort',
    'logLevel',
    'orgName',
    'pluginId',
    'runTimeoutSeconds',
  ]);
});

test('health port and log level are read when set', () => {
  const config = loadConfig({
    ...BASE,
    HEALTH_PORT: '9099',
    LOG_LEVEL: 'debug',
  });
  assert.equal(config.healthPort, 9099);
  assert.equal(config.logLevel, 'debug');
});

test('an empty value counts as missing, not as a token', () => {
  assert.throws(
    () => loadConfig({ ...BASE, SLACK_BOT_TOKEN: '   ' }),
    /Missing required env: SLACK_BOT_TOKEN/
  );
});

test('a bad health port names HEALTH_PORT', () => {
  assert.throws(() => loadConfig({ ...BASE, HEALTH_PORT: 'eighty' }), /HEALTH_PORT/);
  assert.throws(() => loadConfig({ ...BASE, HEALTH_PORT: '70000' }), /HEALTH_PORT/);
});

test('a bad log level names LOG_LEVEL', () => {
  assert.throws(() => loadConfig({ ...BASE, LOG_LEVEL: 'verbose' }), /LOG_LEVEL/);
});

test('missing GRAFANA_URL and GRAFANA_TOKEN name their variables', () => {
  assert.throws(
    () => loadConfig({ ...BASE, GRAFANA_URL: undefined }),
    /Missing required env: GRAFANA_URL/
  );
  assert.throws(
    () => loadConfig({ ...BASE, GRAFANA_TOKEN: undefined }),
    /Missing required env: GRAFANA_TOKEN/
  );
});

test('that token to the left of the plugin is accepted, any non-empty', () => {
  const config = loadConfig({ ...BASE, GRAFANA_TOKEN: 'only-a-token' });
  assert.equal(config.grafanaToken, 'only-a-token');
});

test('GRAFANA_URL loses every trailing slash and a quoted value is unquoted', () => {
  assert.equal(normalizeBaseUrl('https://g.example.com/'), 'https://g.example.com');
  assert.equal(normalizeBaseUrl('https://g.example.com///'), 'https://g.example.com');
  assert.equal(loadConfig({ ...BASE, GRAFANA_URL: '"https://g.example.com/"' }).grafanaUrl, 'https://g.example.com');
});

test('a GRAFANA_URL of only slashes is rejected', () => {
  assert.throws(() => loadConfig({ ...BASE, GRAFANA_URL: '///' }), /GRAFANA_URL/);
});

test('plugin id and org name fall back, and are read when set', () => {
  const fallback = loadConfig(BASE);
  assert.equal(fallback.pluginId, DEFAULT_PLUGIN_ID);
  assert.equal(fallback.orgName, '');

  const set = loadConfig({ ...BASE, PLUGIN_ID: 'my-app-id', ORG_NAME: 'consensys' });
  assert.equal(set.pluginId, 'my-app-id');
  assert.equal(set.orgName, 'consensys');
});

test('GRAFANA_PUBLIC_URL falls back to GRAFANA_URL, is read when set, and must be http(s)', () => {
  assert.equal(loadConfig(BASE).grafanaPublicUrl, GRAFANA_URL);
  assert.equal(loadConfig({ ...BASE, GRAFANA_PUBLIC_URL: '   ' }).grafanaPublicUrl, GRAFANA_URL);
  assert.equal(
    loadConfig({ ...BASE, GRAFANA_PUBLIC_URL: '"https://public.example.com/"' }).grafanaPublicUrl,
    'https://public.example.com'
  );
  assert.equal(
    loadConfig({ ...BASE, GRAFANA_PUBLIC_URL: 'http://grafana:3000' }).grafanaPublicUrl,
    'http://grafana:3000'
  );
  for (const bad of ['grafana:3000', 'ftp://g.example.com', 'not a url', '///']) {
    assert.throws(
      () => loadConfig({ ...BASE, GRAFANA_PUBLIC_URL: bad }),
      /GRAFANA_PUBLIC_URL/
    );
  }
});

test('run timeout falls back, reads a value, and enforces the 30..3600 range', () => {
  assert.equal(loadConfig(BASE).runTimeoutSeconds, DEFAULT_RUN_TIMEOUT_SECONDS);
  assert.equal(loadConfig({ ...BASE, RUN_TIMEOUT_SECONDS: '90' }).runTimeoutSeconds, 90);
  for (const bad of ['29', '3601', '0', 'sixty', '90.5']) {
    assert.throws(() => loadConfig({ ...BASE, RUN_TIMEOUT_SECONDS: bad }), /RUN_TIMEOUT_SECONDS/);
  }
});
