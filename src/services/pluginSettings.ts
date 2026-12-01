import type { AppPluginSettings } from '../types/plugin';

/**
 * In-memory copy of the plugin settings, shared by the config page and the app
 * page for the life of the browser tab.
 *
 * The config page saves without reloading the window. A reload used to refresh
 * the settings the chat reads, so this store takes its place: the save path
 * writes the new value here, and every consumer re-renders from it.
 *
 * The seed is one-shot. `props.meta.jsonData` is captured when the page loads,
 * so after a save it is older than the store; a later seed must not put the old
 * value back.
 */
type PluginSettingsListener = () => void;

let settings: AppPluginSettings = {};
let seeded = false;
const listeners = new Set<PluginSettingsListener>();

/** Writes the boot settings once. Later calls are ignored. */
export function seedPluginSettings(next: AppPluginSettings): void {
  if (seeded) {
    return;
  }
  settings = next;
  seeded = true;
}

/** Returns the current settings. Empty until the store is seeded or set. */
export function getPluginSettings(): AppPluginSettings {
  return settings;
}

/** Replaces the settings and notifies every subscriber. */
export function setPluginSettings(next: AppPluginSettings): void {
  settings = next;
  // A saved value is newer than boot data, so a later seed must not replace it.
  seeded = true;
  for (const listener of listeners) {
    listener();
  }
}

export function subscribePluginSettings(listener: PluginSettingsListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Test setup only: clears the value, the seed flag and the listeners. */
export function resetPluginSettings(): void {
  settings = {};
  seeded = false;
  listeners.clear();
}
