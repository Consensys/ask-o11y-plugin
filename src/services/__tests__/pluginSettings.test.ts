import {
  getPluginSettings,
  resetPluginSettings,
  seedPluginSettings,
  setPluginSettings,
  subscribePluginSettings,
} from '../pluginSettings';

beforeEach(() => resetPluginSettings());

it('returns an empty object before it is seeded', () => {
  expect(getPluginSettings()).toEqual({});
});

it('seeds once and ignores a later seed', () => {
  seedPluginSettings({ kioskModeEnabled: false });
  seedPluginSettings({ kioskModeEnabled: true });
  expect(getPluginSettings().kioskModeEnabled).toBe(false);
});

it('notifies subscribers when settings are set', () => {
  const listener = jest.fn();
  const unsubscribe = subscribePluginSettings(listener);
  setPluginSettings({ kioskModeEnabled: true });
  expect(listener).toHaveBeenCalledTimes(1);
  unsubscribe();
  setPluginSettings({ kioskModeEnabled: false });
  expect(listener).toHaveBeenCalledTimes(1);
});
