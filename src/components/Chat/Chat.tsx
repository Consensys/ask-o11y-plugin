import React, { useEffect, useRef, useState, useCallback, useMemo } from 'react';
import { Alert, useTheme2 } from '@grafana/ui';

import { useChat } from './hooks/useChat';
import { useKeyboardNavigation } from './hooks/useKeyboardNavigation';
import { useEmbeddingAllowed } from './hooks/useEmbeddingAllowed';
import { useChatScene } from './hooks/useChatScene';
import { useSidePanelState } from './hooks/useSidePanelState';
import { ChatInterfaceState } from './scenes/ChatInterfaceScene';
import {
  SessionSidebar,
  NewChatButton,
  HistoryButton,
  SaveToMemoryButton,
  ModelSelector,
  McpConnectionsButton,
} from './components';
import { SidePanel } from './components/SidePanel/SidePanel';
import { useNarrowWorkspace, WorkspaceLayout } from './components/Workspace/WorkspaceLayout';
import { WorkspacePane, WorkspacePaneTab } from './components/Workspace/WorkspacePane';
import { EvidencePanel } from './components/Evidence/EvidencePanel';
import { ReasoningEffortSelect } from './components/ModelSelector/ReasoningEffortSelect';
import { buildRunOverrides, ChatMode, composeRunMessage } from './components/ChatInput/composerModes';
import type { ContextAttachment } from './components/ChatInput/contextSources';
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
  type ReasoningEffort,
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
  /** Context attached by a Grafana handoff, added to the first message sent. */
  contextPrefix?: string;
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
  contextPrefix,
}: ChatProps): React.ReactElement | null {
  const theme = useTheme2();
  const allowEmbedding = useEmbeddingAllowed();
  const [modelOptions, setModelOptions] = useState<LLMModelOption[]>([]);
  const [selectedModel, setSelectedModel] = useState<LLMModelSelection>('auto');
  const [skillCommands, setSkillCommands] = useState<SkillCommand[]>([]);
  const [mode, setMode] = useState<ChatMode>('chat');
  const [attachments, setAttachments] = useState<ContextAttachment[]>([]);
  const [reasoningEffort, setReasoningEffort] = useState<ReasoningEffort>('default');
  const [pendingContextPrefix, setPendingContextPrefix] = useState<string | undefined>(contextPrefix);
  const narrow = useNarrowWorkspace();

  useEffect(() => {
    setPendingContextPrefix(contextPrefix);
  }, [contextPrefix]);

  // Below 768px the rail and the pane are drawers closed over the chat: a
  // window that narrows must not leave a full-screen empty drawer open.
  useEffect(() => {
    if (narrow) {
      setIsPaneOpen(false);
      setIsHistoryOpen(false);
    }
  }, [narrow]);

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

  const runOverrides = buildRunOverrides({ mode, selectedModel });

  const {
    chatHistory,
    currentInput,
    isGenerating,
    chatContainerRef,
    setCurrentInput,
    sendMessage,
    retryLastMessage,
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
    runOverrides.model,
    initialSkill,
    skillNames,
    reasoningEffort
  );

  const chatInputRef = useRef<ChatInputRef>(null);
  // Docked history panel is shown by default in the interactive chat so past
  // conversations are discoverable; hidden in read-only/shared views.
  const [isHistoryOpen, setIsHistoryOpen] = useState(!readOnly);
  const [isPaneOpen, setIsPaneOpen] = useState(false);
  const [paneTab, setPaneTab] = useState<WorkspacePaneTab>('evidence');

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

  // The composer contributes the mode's skill and the attachment labels to the
  // run. A slash command in the text still wins inside useChat.
  const sendWithComposer = useCallback(() => {
    const text = composeRunMessage({ input: currentInput, attachments, contextPrefix: pendingContextPrefix });
    if (text === null) {
      return;
    }
    setAttachments([]);
    setPendingContextPrefix(undefined);
    void sendMessage(text, runOverrides.skill);
  }, [attachments, currentInput, pendingContextPrefix, runOverrides.skill, sendMessage]);

  const handleComposerKeyPress = useCallback(
    (event: React.KeyboardEvent) => {
      if (event.key === 'Enter' && !event.shiftKey) {
        event.preventDefault();
        sendWithComposer();
      }
    },
    [sendWithComposer]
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
      sendMessage: sendWithComposer,
      handleKeyPress: handleComposerKeyPress,
      chatContainerRef,
      chatInputRef,
      bottomSpacerRef,
      leftSlot: (
        <div className="flex items-end gap-2">
          {hasMessages && <NewChatButton onConfirm={clearChat} isGenerating={isGenerating} />}
          {modelSelector && (
            <div className="flex flex-col gap-0.5">
              <span className="text-[10px] uppercase tracking-wide text-secondary">Model</span>
              {modelSelector}
            </div>
          )}
          {!readOnly && (
            <div className="flex flex-col gap-0.5">
              <span className="text-[10px] uppercase tracking-wide text-secondary">Reasoning</span>
              <ReasoningEffortSelect
                value={reasoningEffort}
                disabled={isGenerating}
                onChange={setReasoningEffort}
              />
            </div>
          )}
        </div>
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
      onFollowUpPick: (text: string) => handleSuggestionClick(text),
      mode,
      onModeChange: setMode,
      attachments,
      onAttachmentsChange: setAttachments,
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
      sendWithComposer,
      handleComposerKeyPress,
      chatContainerRef,
      chatInputRef,
      bottomSpacerRef,
      hasMessages,
      modelSelector,
      reasoningEffort,
      skillCommands,
      graphitiEnabled,
      clearChat,
      openHistory,
      readOnly,
      handleSuggestionClick,
      messageQueue.length,
      mode,
      attachments,
      stopGeneration,
      resolveApproval,
      retryLastMessage,
    ]
  );

  const { scene: chatScene, error: chatSceneError } = useChatScene(chatInterfaceState);

  // A detected Grafana page opens the pane on its Page tab; the evidence tab
  // stays one click away and keeps its selection.
  useEffect(() => {
    if (showSidePanel) {
      setIsPaneOpen(true);
      setPaneTab('page');
    }
  }, [showSidePanel]);

  const chatColumn = chatScene ? <chatScene.Component model={chatScene} /> : null;

  const lastAssistantMessage = [...chatHistory].reverse().find((message) => message.role === 'assistant');
  const hasReport = Boolean(lastAssistantMessage?.finalReport);

  // A finished report is the signal that the canvas has something to show.
  useEffect(() => {
    if (hasReport) {
      setIsPaneOpen(true);
    }
  }, [hasReport]);

  const pane = (
    <WorkspacePane
      activeTab={paneTab}
      onTabChange={setPaneTab}
      evidence={<EvidencePanel messages={chatHistory} />}
      page={
        <SidePanel
          isOpen
          onClose={() => {
            // Closing the embedded page collapses the workspace pane; the chat
            // takes the width back.
            handleSidePanelClose();
            setIsPaneOpen(false);
          }}
          pageRefs={visiblePageRefs}
          onRemoveTab={handleRemoveTab}
          embedded
          kioskModeEnabled={kioskModeEnabled}
        />
      }
    />
  );

  return (
    <div
      ref={containerRef}
      className="w-full h-full"
      role="main"
      aria-label="Chat interface"
      style={{
        backgroundColor: theme.colors.background.canvas,
      }}
    >
      {chatSceneError ? (
        <Alert severity="error" title="Chat failed to load" className="m-4">
          {chatSceneError}
        </Alert>
      ) : (
        <WorkspaceLayout
          railOpen={isHistoryOpen}
          paneOpen={isPaneOpen}
          onToggleRail={() => setIsHistoryOpen((open) => !open)}
          onTogglePane={() => setIsPaneOpen((open) => !open)}
          paneSide={chatPanelPosition}
          rail={
            <SessionSidebar
              sessionManager={sessionManager}
              currentSessionId={sessionManager.currentSessionId}
              isOpen={isHistoryOpen}
              onClose={() => setIsHistoryOpen(false)}
              docked={!readOnly}
            />
          }
          chat={chatColumn}
          pane={pane}
        />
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
