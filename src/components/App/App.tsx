import React, { useEffect, useState } from 'react';
import { Route, Routes } from 'react-router-dom';
import { AppRootProps } from '@grafana/data';
import { AppLoader } from '../AppLoader';
import Home from '../../pages/Home';
import SharedSession from '../../pages/SharedSession';
import { getPluginSettings, seedPluginSettings, subscribePluginSettings } from '../../services/pluginSettings';
import type { AppPluginSettings } from '../../types/plugin';

function App(props: AppRootProps<AppPluginSettings>) {
  // Seed the shared store once from boot data, then read it. After a settings
  // save, boot data is stale; the store holds the newer value and notifies.
  const [pluginSettings, setPluginSettings] = useState<AppPluginSettings>(() => {
    seedPluginSettings(props.meta.jsonData || {});
    return getPluginSettings();
  });
  const [i18nReady, setI18nReady] = useState(false);

  useEffect(() => subscribePluginSettings(() => setPluginSettings(getPluginSettings())), []);

  useEffect(() => {
    const initI18n = async () => {
      try {
        const { initPluginTranslations } = await import('@grafana/i18n');
        await initPluginTranslations('consensys-asko11y-app');
      } catch {
        // Older Grafana versions don't have @grafana/i18n
      } finally {
        setI18nReady(true);
      }
    };
    initI18n();
  }, []);

  if (!i18nReady) {
    return <AppLoader />;
  }

  return (
    <Routes>
      <Route path="/shared/:shareId" element={<SharedSession />} />
      <Route path="*" element={<Home pluginSettings={pluginSettings} />} />
    </Routes>
  );
}

export default App;
