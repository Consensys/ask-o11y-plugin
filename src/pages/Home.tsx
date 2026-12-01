import React, { useCallback, useMemo } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { Alert, Button, Spinner } from '@grafana/ui';
import { testIds } from '../components/testIds';
import { Chat } from '../components/Chat';
import { useAlertInvestigation } from '../hooks/useAlertInvestigation';
import { useSessionUrl } from '../hooks/useSessionUrl';
import { contextSummary, decodeContext } from '../services/contextPayload';
import { testIds as chatTestIds } from '../components/testIds';
import type { AppPluginSettings } from '../types/plugin';

interface HomeProps {
  pluginSettings: AppPluginSettings;
}

const CONTAINER_STYLE = { height: '100%', maxHeight: '100vh' };

function Home({ pluginSettings }: HomeProps): React.ReactElement {
  const navigate = useNavigate();
  const location = useLocation();
  const investigation = useAlertInvestigation();
  const { sessionIdFromUrl, updateUrlWithSession, clearUrlSession, isValidated } = useSessionUrl();

  // A handoff payload is decoded once per URL change. An invalid payload warns
  // and otherwise opens the normal workspace.
  const contextParam = useMemo(() => new URLSearchParams(location.search).get('context'), [location.search]);
  const workspaceContext = useMemo(() => (contextParam ? decodeContext(contextParam) : undefined), [contextParam]);
  const contextInvalid = Boolean(contextParam) && !workspaceContext;
  const contextChips = workspaceContext ? contextSummary(workspaceContext) : [];
  const contextPrefix = workspaceContext
    ? `Context from Grafana: ${contextSummary(workspaceContext).join(' · ')}`
    : undefined;

  const handleStartNormalChat = useCallback(() => {
    navigate(location.pathname, { replace: true });
  }, [navigate, location.pathname]);

  const handleSessionIdChange = useCallback(
    (newSessionId: string | null) => {
      if (newSessionId) {
        updateUrlWithSession(newSessionId);
      } else {
        clearUrlSession();
      }
    },
    [updateUrlWithSession, clearUrlSession]
  );

  if (!isValidated) {
    return (
      <div className="w-full h-full flex items-center justify-center">
        <Spinner size="sm" />
      </div>
    );
  }

  if (investigation.isInvestigationMode && investigation.error) {
    return (
      <div data-testid={testIds.investigation.error} className="w-full flex flex-col overflow-hidden" style={CONTAINER_STYLE}>
        <div className="p-4">
          <Alert title="Investigation Error" severity="error">
            <p>{investigation.error}</p>
          </Alert>
          <div className="mt-3">
            <Button variant="secondary" size="sm" onClick={handleStartNormalChat}>
              Start Normal Chat
            </Button>
          </div>
        </div>
        <div className="flex-1 flex flex-col min-h-0">
          <Chat pluginSettings={pluginSettings} sessionIdFromUrl={null} onSessionIdChange={handleSessionIdChange} />
        </div>
      </div>
    );
  }

  return (
    <div data-testid={testIds.home.container} className="w-full flex flex-col overflow-hidden" style={CONTAINER_STYLE}>
      {contextInvalid && (
        <div className="p-2">
          <Alert severity="warning" title="Context not attached">
            This link carried a context payload that could not be read. The chat opens normally.
          </Alert>
        </div>
      )}

      {contextChips.length > 0 && (
        <div
          data-testid={chatTestIds.chat.handoffChips}
          className="flex flex-wrap items-center gap-1.5 px-3 py-2 border-b border-weak"
          aria-label="Attached context"
        >
          {contextChips.map((chip) => (
            <span
              key={chip}
              className="rounded-full px-2 py-0.5 text-xs border border-weak text-secondary"
            >
              {chip}
            </span>
          ))}
        </div>
      )}

      <div className="flex-1 flex flex-col min-h-0">
        <Chat
          pluginSettings={pluginSettings}
          contextPrefix={contextPrefix}
          initialMessage={investigation.initialMessage ?? undefined}
          initialMessageType={investigation.initialMessageType ?? undefined}
          initialSkill={investigation.initialSkill ?? undefined}
          sessionIdFromUrl={sessionIdFromUrl}
          onSessionIdChange={handleSessionIdChange}
        />
      </div>
    </div>
  );
}

export default Home;
