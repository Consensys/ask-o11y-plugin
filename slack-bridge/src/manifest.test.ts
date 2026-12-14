/**
 * Guard for `slack-app-manifest.json`.
 *
 * The bridge's handlers only work when Slack delivers the matching event. A
 * missing subscription fails silently: the handler exists and never runs. This
 * test pins the exact sets, so any addition is a deliberate edit here too.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

type Manifest = {
  oauth_config?: { scopes?: { bot?: unknown } };
  settings?: {
    event_subscriptions?: { bot_events?: unknown };
    interactivity?: { is_enabled?: unknown };
    socket_mode_enabled?: unknown;
  };
};

function readManifest(): Manifest {
  const text = readFileSync(new URL('../slack-app-manifest.json', import.meta.url), 'utf8');
  const parsed: unknown = JSON.parse(text);
  assert.ok(typeof parsed === 'object' && parsed !== null, 'manifest is a JSON object');
  return parsed as Manifest;
}

function botScopes(manifest: Manifest): string[] {
  const scopes = manifest.oauth_config?.scopes?.bot;
  assert.ok(Array.isArray(scopes), 'oauth_config.scopes.bot is an array');
  const out = scopes.filter((scope): scope is string => typeof scope === 'string');
  assert.equal(out.length, scopes.length, 'every bot scope is a string');
  return out.sort();
}

test('the bot requests exactly the scopes its handlers need', () => {
  assert.deepEqual(botScopes(readManifest()), [
    'app_mentions:read',
    'channels:history',
    'chat:write',
    'im:history',
    'reactions:read',
    'reactions:write',
  ]);
});

test('the bot subscribes exactly the events its handlers serve', () => {
  const events = readManifest().settings?.event_subscriptions?.bot_events;
  assert.ok(Array.isArray(events), 'bot_events is an array');
  const out = events.filter((event): event is string => typeof event === 'string');
  assert.equal(out.length, events.length, 'every bot event is a string');
  assert.deepEqual(out.sort(), ['app_mention', 'message.channels', 'message.im', 'reaction_added']);
});

test('Socket Mode is on, interactivity is off, and no app-level scope leaks in', () => {
  const manifest = readManifest();
  assert.equal(manifest.settings?.socket_mode_enabled, true);
  assert.equal(manifest.settings?.interactivity?.is_enabled, false);
  assert.ok(!botScopes(manifest).includes('connections:write'));
});
