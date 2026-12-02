import React, { Suspense, lazy } from 'react';
import { AppPlugin, PluginExtensionPoints, type AppRootProps } from '@grafana/data';
import { locationService } from '@grafana/runtime';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AppLoader, InlineAppLoader } from './components/AppLoader';
import { PluginRoot } from './PluginRoot';
import type { AppConfigProps } from './components/AppConfig/AppConfig';
import type { AppPluginSettings } from './types/plugin';
import {
  encodeContext,
  exploreContextFrom,
  panelContextFrom,
  WorkspaceContext,
} from './services/contextPayload';

const LazyApp = lazy(() => import('./components/App/App'));
const LazyAppConfig = lazy(() => import('./components/AppConfig/AppConfig'));

const App = (props: AppRootProps) => (
  <PluginRoot>
    <ErrorBoundary fallbackTitle="Application Error">
      <Suspense fallback={<AppLoader />}>
        <LazyApp {...props} />
      </Suspense>
    </ErrorBoundary>
  </PluginRoot>
);

const AppConfig = (props: AppConfigProps) => (
  <PluginRoot>
    <ErrorBoundary fallbackTitle="Configuration Error">
      <Suspense fallback={<InlineAppLoader text="Loading configuration..." />}>
        <LazyAppConfig {...props} />
      </Suspense>
    </ErrorBoundary>
  </PluginRoot>
);

/** Opens the one workspace page, optionally carrying a context payload. */
function openWorkspace(context?: WorkspaceContext): void {
  const query = context ? `?context=${encodeContext(context)}` : '';
  locationService.push(`/a/consensys-asko11y-app/${query}`);
}

export const plugin = new AppPlugin<AppPluginSettings>()
  .setRootPage(App)
  .addConfigPage({
    title: 'Configuration',
    icon: 'cog',
    body: AppConfig,
    id: 'configuration',
  })
  .addLink({
    title: 'Ask O11y about this panel',
    description: 'Open Ask O11y with this panel, its queries and its time range as context',
    targets: [PluginExtensionPoints.DashboardPanelMenu],
    icon: 'comment-alt',
    onClick: (_event, helpers) => openWorkspace(panelContextFrom(helpers.context)),
  })
  .addLink({
    title: 'Ask O11y about this query',
    description: 'Open Ask O11y with the current Explore queries and time range',
    targets: [PluginExtensionPoints.ExploreToolbarAction],
    icon: 'comment-alt',
    onClick: (_event, helpers) => openWorkspace(exploreContextFrom(helpers.context)),
  })
  .addLink({
    title: 'Ask O11y: open a chat',
    description: 'Open the Ask O11y workspace',
    targets: [PluginExtensionPoints.CommandPalette],
    icon: 'comment-alt',
    onClick: () => openWorkspace({ source: 'palette' }),
  });
