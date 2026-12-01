import { getBackendSrv } from '@grafana/runtime';
import { lastValueFrom } from 'rxjs';
import type { AppPluginSettings } from '../types/plugin';

/** The parts of the plugin settings response the config page reconciles. */
export interface PluginSettingsResponse {
  jsonData?: AppPluginSettings;
  secureJsonFields?: Record<string, boolean>;
}

/**
 * Reads the settings back from Grafana. The config page calls this after a
 * successful write, because the reload that used to refresh server-derived
 * state (secure header flags, skill overrides) is gone.
 */
export async function fetchPluginSettings(pluginId: string): Promise<PluginSettingsResponse> {
  const response = await lastValueFrom(
    getBackendSrv().fetch<PluginSettingsResponse>({
      url: `/api/plugins/${pluginId}/settings`,
      method: 'GET',
    })
  );

  return response.data ?? {};
}
