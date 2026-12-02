import React from 'react';
import { SceneObjectBase, SceneObjectState, SceneComponentProps } from '@grafana/scenes';
import { useTheme2 } from '@grafana/ui';
import { ChatInterfaceProps } from '../types';
import { ChatHeader } from '../components/ChatHeader/ChatHeader';
import { ChatHistory } from '../components/ChatHistory/ChatHistory';
import { ChatInput } from '../components/ChatInput/ChatInput';
import { WelcomeMessage } from '../components/WelcomeMessage/WelcomeMessage';
import { QuickSuggestions } from '../components/QuickSuggestions/QuickSuggestions';

/** Scene state extends the props with SceneObjectState for Grafana scenes */
export interface ChatInterfaceState extends SceneObjectState, ChatInterfaceProps {}

function useChatInterface(model: ChatInterfaceScene): ChatInterfaceProps {
  const state = model.useState();
  return {
    chatHistory: state.chatHistory,
    currentInput: state.currentInput,
    isGenerating: state.isGenerating,
    currentSessionTitle: state.currentSessionTitle,
    currentModelLabel: state.currentModelLabel,
    setCurrentInput: state.setCurrentInput,
    sendMessage: state.sendMessage,
    handleKeyPress: state.handleKeyPress,
    chatContainerRef: state.chatContainerRef,
    chatInputRef: state.chatInputRef,
    bottomSpacerRef: state.bottomSpacerRef,
    leftSlot: state.leftSlot,
    rightSlot: state.rightSlot,
    readOnly: state.readOnly,
    onSuggestionClick: state.onSuggestionClick,
    onFollowUpPick: state.onFollowUpPick,
    mode: state.mode,
    onModeChange: state.onModeChange,
    effort: state.effort,
    onEffortChange: state.onEffortChange,
    attachments: state.attachments,
    onAttachmentsChange: state.onAttachmentsChange,
    skillCommands: state.skillCommands,
    queuedMessageCount: state.queuedMessageCount,
    onStopGeneration: state.onStopGeneration,
    onResolveApproval: state.onResolveApproval,
    onRetry: state.onRetry,
  };
}

export class ChatInterfaceScene extends SceneObjectBase<ChatInterfaceState> {
  public static Component = ChatInterfaceRenderer;

  constructor(state: ChatInterfaceState) {
    super(state);
  }
}

function ChatInterfaceRenderer({ model }: SceneComponentProps<ChatInterfaceScene>) {
  const props = useChatInterface(model);
  const theme = useTheme2();

  const {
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
    leftSlot,
    rightSlot,
    readOnly,
    onSuggestionClick,
    onFollowUpPick,
    mode,
    onModeChange,
    effort,
    onEffortChange,
    attachments,
    onAttachmentsChange,
    skillCommands,
    queuedMessageCount,
    onStopGeneration,
    onResolveApproval,
    onRetry,
  } = props;

  const hasMessages = chatHistory.length > 0;

  return (
    <div data-scene-container="chat" style={{ display: 'flex', flexDirection: 'column', height: '100%', width: '100%', overflow: 'hidden' }}>
      {hasMessages ? (
        <>
          {/* Scrollable chat history area */}
          <div
            ref={chatContainerRef}
            className="chat-interface-scroll-container w-full px-4 max-w-4xl mx-auto"
            style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, overflow: 'auto' }}
          >
            <ChatHeader
              isGenerating={isGenerating}
              currentSessionTitle={currentSessionTitle}
              currentModelLabel={currentModelLabel}
            />

            <div
              className="py-6 rounded-lg"
              role="log"
              aria-label="Chat messages"
              aria-live="polite"
              aria-relevant="additions"
              tabIndex={0}
              style={{
                backgroundColor: theme.colors.background.primary,
              }}
            >
              <div className="px-4">
                <ChatHistory
                  chatHistory={chatHistory}
                  isGenerating={isGenerating}
                  onResolveApproval={onResolveApproval}
                  onRetry={onRetry}
                  onFollowUpPick={onFollowUpPick}
                />
                <div ref={bottomSpacerRef} className="h-16" style={{ scrollMarginBottom: '100px' }} />
              </div>
            </div>
          </div>

          {/* Fixed chat input at bottom */}
          {!readOnly && (
            <div
              className="w-full px-4 max-w-4xl mx-auto flex-shrink-0 py-4"
              role="region"
              aria-label="Message input"
              style={{
                backgroundColor: theme.colors.background.canvas,
              }}
            >
              <ChatInput
                ref={chatInputRef}
                currentInput={currentInput}
                isGenerating={isGenerating}
                setCurrentInput={setCurrentInput}
                sendMessage={sendMessage}
                handleKeyPress={handleKeyPress}
                leftSlot={leftSlot}
                rightSlot={rightSlot}
                queuedMessageCount={queuedMessageCount}
                onStopGeneration={onStopGeneration}
                skillCommands={skillCommands}
                mode={mode}
                onModeChange={onModeChange}
                effort={effort}
                onEffortChange={onEffortChange}
                attachments={attachments}
                onAttachmentsChange={onAttachmentsChange}
              />
            </div>
          )}
        </>
      ) : (
        <div className="flex-1 flex flex-col min-h-0 w-full max-w-3xl mx-auto px-4">
          <div className="flex-1 flex flex-col items-center justify-center py-8">
            <WelcomeMessage />

            <div className="w-full mt-10 mb-4" role="region" aria-label="Message input">
              <ChatInput
                ref={chatInputRef}
                currentInput={currentInput}
                isGenerating={isGenerating}
                setCurrentInput={setCurrentInput}
                sendMessage={sendMessage}
                handleKeyPress={handleKeyPress}
                leftSlot={leftSlot}
                rightSlot={rightSlot}
                queuedMessageCount={queuedMessageCount}
                onStopGeneration={onStopGeneration}
                skillCommands={skillCommands}
                mode={mode}
                onModeChange={onModeChange}
                effort={effort}
                onEffortChange={onEffortChange}
                attachments={attachments}
                onAttachmentsChange={onAttachmentsChange}
              />
            </div>

            {/* Quick suggestions */}
            <div className="w-full">
              <QuickSuggestions onSuggestionClick={onSuggestionClick} />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
