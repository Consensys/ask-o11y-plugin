import React, { useEffect, useLayoutEffect, useRef, useState, useCallback, useMemo } from 'react';
import { Alert, useTheme2 } from '@grafana/ui';

import { useChat } from './hooks/useChat';
import { useKeyboardNavigation } from './hooks/useKeyboardNavigation';
import { useEmbeddingAllowed } from './hooks/useEmbeddingAllowed';
import { useChatScene } from './hooks/useChatScene';
import { useChatSurface } from './hooks/useChatSurface';
import { useIsWideViewport } from './hooks/useIsWideViewport';
import { useSidePanelState } from './hooks/useSidePanelState';
import { ChatInterfaceState } from './scenes/ChatInterfaceScene';
import { GrafanaPageState } from './scenes/GrafanaPageScene';
import {
  SessionSidebar,
  NewChatButton,
  HistoryButton,
  SaveToMemoryButton,
  ModelSelector,
  McpConnectionsButton,
} from './components';
import { ChatInputRef } from './components/ChatInput/ChatInput';
import { ChatErrorBoundary } from '../ErrorBoundary';
import type { SessionMetadata } from './hooks/useSessionManager';
import type { ChatMessage } from './types';
import type { AppPluginSettings } from '../../types/plugin';
import {
  formatModelLabel,
  formatModelSelectionLabel,
  listLLMModelOptions,
  type LLMModelOption,
  type LLMModelSelection,
} from '../../services/llmModels';
import { listSkills, toSkillCommands, type SkillCommand } from '../../services/skillsClient';

interface ChatProps {
  pluginSettings: AppPluginSettings;
  readOnly?: boolean;
  initialSession?: { id?: string; messages?: ChatMessage[] };
  initialMessage?: string;
  initialMessageType?: 'chat' | 'investigation' | 'performance';
  initialSkill?: string;
  sessionIdFromUrl: string | null;
  onSessionIdChange: (sessionId: string | null) => void;
}

function ChatComponent({
  pluginSettings,
  readOnly = false,
  initialSession,
  initialMessage,
  initialMessageType,
  initialSkill,
  sessionIdFromUrl,
  onSessionIdChange,
}: ChatProps): React.ReactElement | null {
  const theme = useTheme2();
  const allowEmbedding = useEmbeddingAllowed();
  const [modelOptions, setModelOptions] = useState<LLMModelOption[]>([]);
  const [selectedModel, setSelectedModel] = useState<LLMModelSelection>('auto');
  const [skillCommands, setSkillCommands] = useState<SkillCommand[]>([]);

  const kioskModeEnabled = pluginSettings?.kioskModeEnabled ?? true;
  const chatPanelPosition = pluginSettings?.chatPanelPosition || 'right';

  useEffect(() => {
    let cancelled = false;
    listLLMModelOptions()
      .then((options) => {
        if (cancelled) {
          return;
        }
        setModelOptions(options);
        setSelectedModel((prev) => (options.some((option) => option.value === prev) ? prev : 'auto'));
      })
      .catch(() => {
        if (!cancelled) {
          setModelOptions([]);
        }
      });
    listSkills()
      .then((skills) => {
        if (!cancelled) {
          setSkillCommands(toSkillCommands(skills));
        }
      })
      .catch(() => {
        // Skills are optional; the slash menu simply stays hidden.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const skillNames = useMemo(() => skillCommands.map((command) => command.name), [skillCommands]);

  const {
    chatHistory,
    currentInput,
    isGenerating,
    chatContainerRef,
    setCurrentInput,
    sendMessage,
    retryLastMessage,
    handleKeyPress,
    clearChat,
    sessionManager,
    bottomSpacerRef,
    detectedPageRefs,
    messageQueue,
    stopGeneration,
    resolveApproval,
  } = useChat(
    pluginSettings,
    sessionIdFromUrl,
    onSessionIdChange,
    readOnly ? initialSession : undefined,
    readOnly,
    initialMessage,
    initialMessageType,
    selectedModel,
    initialSkill,
    skillNames
  );

  const chatInputRef = useRef<ChatInputRef>(null);
  // Docked history panel is shown by default in the interactive chat so past
  // conversations are discoverable; hidden in read-only/shared views.
  // Below the breakpoint the panel is a drawer, so it starts closed and the
  // history control opens it.
  const isWideViewport = useIsWideViewport();
  const [isHistoryOpen, setIsHistoryOpen] = useState(!readOnly && isWideViewport);

  // Re-dock the sidebar when the viewport widens, and close the drawer when it
  // narrows, so a resized window never leaves a panel over chat. This runs in a
  // layout effect, before paint: a plain effect would paint one frame with the
  // sidebar undocked and the drawer still open, which mounts the full-screen
  // overlay over chat.
  useLayoutEffect(() => {
    if (!isWideViewport) {
      setIsHistoryOpen(false);
    } else if (!readOnly) {
      setIsHistoryOpen(true);
    }
  }, [isWideViewport, readOnly]);

  const {
    visiblePageRefs,
    showSidePanel,
    handleRemoveTab,
    handleClose: handleSidePanelClose,
  } = useSidePanelState({
    detectedPageRefs,
    currentSessionId: sessionManager.currentSessionId,
    allowEmbedding,
  });

  const containerRef = useRef<HTMLDivElement>(null);

  const chatSurface = useChatSurface(showSidePanel);

  const openHistory = useCallback(() => {
    setIsHistoryOpen(true);
  }, []);

  useKeyboardNavigation(containerRef);

  const handleSuggestionClick = useCallback(
    (message: string, skill?: string) => {
      setCurrentInput(skill ? `/${skill} ${message}` : message);
      setTimeout(() => {
        chatInputRef.current?.focus();
      }, 100);
    },
    [setCurrentInput]
  );

  const currentSession = sessionManager.sessions.find((s: SessionMetadata) => s.id === sessionManager.currentSessionId);
  const currentSessionTitle = currentSession?.title;
  const sessionModel = currentSession?.model;
  const selectedModelOption = modelOptions.find((option) => option.value === selectedModel);
  const sessionModelOption = modelOptions.find((option) => option.value === sessionModel);
  const currentModelLabel = sessionModel
    ? sessionModelOption?.label || formatModelLabel(sessionModel)
    : chatHistory.length > 0
      ? selectedModelOption?.label || formatModelSelectionLabel(selectedModel)
      : undefined;
  const hasMessages = chatHistory.length > 0;
  const graphitiEnabled = pluginSettings.mcpServers?.some((s) => s.id === 'graphiti' && s.enabled) ?? false;
  const showModelSelector = !readOnly && modelOptions.length > 0 && !sessionModel;
  const modelSelector = useMemo(
    () =>
      showModelSelector ? (
        <ModelSelector
          options={modelOptions}
          value={selectedModel}
          disabled={isGenerating}
          onChange={setSelectedModel}
        />
      ) : undefined,
    [showModelSelector, modelOptions, selectedModel, isGenerating]
  );

  const chatInterfaceState: ChatInterfaceState = useMemo(
    () => ({
      chatHistory,
      currentInput,
      isGenerating,
      currentSessionTitle,
      currentModelLabel,
      setCurrentInput,
      sendMessage,
      handleKeyPress,
      chatContainerRef,
      chatInputRef,
      bottomSpacerRef,
      leftSlot: hasMessages ? (
        <div className="flex items-center gap-2">
          <NewChatButton onConfirm={clearChat} isGenerating={isGenerating} />
          {modelSelector}
        </div>
      ) : (
        modelSelector
      ),
      rightSlot: (
        <div className="flex items-center gap-1">
          {graphitiEnabled && hasMessages && <SaveToMemoryButton messages={chatHistory} />}
          <McpConnectionsButton />
          <HistoryButton onClick={openHistory} sessionCount={sessionManager.sessions.length} />
        </div>
      ),
      readOnly,
      skillCommands,
      onSuggestionClick: handleSuggestionClick,
      queuedMessageCount: messageQueue.length,
      onStopGeneration: stopGeneration,
      onResolveApproval: resolveApproval,
      onRetry: retryLastMessage,
    }),
    [
      chatHistory,
      currentInput,
      isGenerating,
      currentSessionTitle,
      currentModelLabel,
      sessionManager.sessions.length,
      setCurrentInput,
      sendMessage,
      handleKeyPress,
      chatContainerRef,
      chatInputRef,
      bottomSpacerRef,
      hasMessages,
      modelSelector,
      skillCommands,
      graphitiEnabled,
      clearChat,
      openHistory,
      readOnly,
      handleSuggestionClick,
      messageQueue.length,
      stopGeneration,
      resolveApproval,
      retryLastMessage,
    ]
  );

  const grafanaPageState: GrafanaPageState = useMemo(
    () => ({
      pageRefs: visiblePageRefs,
      activeTabIndex: 0,
      kioskModeEnabled,
      onRemoveTab: handleRemoveTab,
      onClose: handleSidePanelClose,
    }),
    [visiblePageRefs, handleRemoveTab, kioskModeEnabled, handleSidePanelClose]
  );

  const { scene: chatScene, error: chatSceneError } = useChatScene(
    // Below the breakpoint the page panel hides, so the two-pane split never
    // squeezes chat into a sliver. The surface itself still reports `docked`.
    showSidePanel && isWideViewport,
    chatInterfaceState,
    grafanaPageState,
    chatPanelPosition
  );

  return (
    <div
      ref={containerRef}
      className="w-full h-full flex"
      role="main"
      aria-label="Chat interface"
      data-chat-surface={chatSurface}
      style={{
        backgroundColor: theme.colors.background.canvas,
      }}
    >
      <SessionSidebar
        sessionManager={sessionManager}
        currentSessionId={sessionManager.currentSessionId}
        isOpen={isHistoryOpen}
        onClose={() => setIsHistoryOpen(false)}
        docked={isWideViewport && !readOnly}
      />

      {chatSceneError && (
        <Alert severity="error" title="Chat failed to load" className="m-4">
          {chatSceneError}
        </Alert>
      )}

      {chatScene && (
        <div data-plugin-split-layout style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
          <chatScene.Component model={chatScene} />
        </div>
      )}
    </div>
  );
}

export function Chat(props: ChatProps): React.ReactElement {
  return (
    <ChatErrorBoundary>
      <ChatComponent {...props} />
    </ChatErrorBoundary>
  );
}
