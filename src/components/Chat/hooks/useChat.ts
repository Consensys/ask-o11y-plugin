import { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import { config } from '@grafana/runtime';
import { AgentApprovalItem, ChatMessage, GrafanaPageRef, RenderedToolCall } from '../types';
import { useSessionManager } from './useSessionManager';
import { ValidationService } from '../../../services/validation';
import { parseGrafanaLinks } from '../utils/grafanaLinkParser';
import {
  runAgentDetached,
  reconnectToAgentRun,
  cancelAgentRun,
  resolveAgentApproval,
  getAgentRunStatus,
  type AgentCallbacks,
  type ApprovalRequestEvent,
  type ApprovalResolvedEvent,
  type ContentEvent,
  type EvidenceEvent,
  type FinalReportEvent,
  type MCPUnavailableEvent,
  type RunStartedEvent,
  type ToolCallStartEvent,
  type ToolCallResultEvent,
  type ToolsActivatedEvent,
} from '../../../services/agentClient';
import { getSession } from '../../../services/backendSessionClient';
import type { AppPluginSettings } from '../../../types/plugin';
import type { LLMModelSelection } from '../../../services/llmModels';

interface InitialSessionData {
  id?: string;
  messages?: ChatMessage[];
}

/**
 * Parses a leading slash command: `/skill-name rest of message`. The token is
 * only treated as a skill command when it matches a known skill name;
 * anything else (e.g. a pasted path) passes through verbatim.
 */
function parseSlashSkill(text: string, skillNames: string[]): { skill: string | null; message: string } {
  if (!text.startsWith('/')) {
    return { skill: null, message: text };
  }
  const match = text.match(/^\/([a-z0-9-]+)(?:\s+|$)/i);
  const token = match?.[1]?.toLowerCase();
  if (token && skillNames.includes(token)) {
    return { skill: token, message: text.slice(1 + token.length).trim() };
  }
  return { skill: null, message: text };
}

function updateLastAssistantMessage(history: ChatMessage[], updater: (msg: ChatMessage) => ChatMessage): ChatMessage[] {
  return history.map((msg, idx) => (idx === history.length - 1 && msg.role === 'assistant' ? updater(msg) : msg));
}

export function useChat(
  pluginSettings: AppPluginSettings,
  sessionIdFromUrl: string | null,
  onSessionIdChange: (sessionId: string | null) => void,
  initialSession?: InitialSessionData,
  readOnly?: boolean,
  initialMessage?: string,
  initialMessageType?: 'chat' | 'investigation' | 'performance',
  selectedModel: LLMModelSelection = 'auto',
  initialSkill?: string,
  skillNames: string[] = [],
  reasoningEffort: 'default' | 'low' | 'medium' | 'high' = 'default'
) {
  const orgId = String(config.bootData.user.orgId || '1');

  // A ?skill= deep link activates its skill on the next (auto-sent) message
  // via this one-shot ref — the skill catalog may not have loaded yet when
  // the deep link auto-sends, so it must not depend on parseSlashSkill.
  // A skill without a message only prefills the input (see currentInput).
  const autoSkillRef = useRef<string | null>(initialSkill ?? null);

  const initialMessages = initialSession?.messages || [];
  const [chatHistory, setChatHistory] = useState<ChatMessage[]>(initialMessages);

  const hasInitializedRef = useRef(false);
  const initialSessionIdRef = useRef<string | undefined>(initialSession?.id);
  const initialMessageCountRef = useRef<number>(initialSession?.messages?.length ?? 0);

  useEffect(() => {
    if (!initialSession?.messages || initialSession.messages.length === 0) {
      return;
    }

    const sessionIdChanged = initialSessionIdRef.current !== initialSession.id;
    const messageCountChanged = initialMessageCountRef.current !== initialSession.messages.length;
    const shouldUpdate = !hasInitializedRef.current || sessionIdChanged || messageCountChanged;

    if (shouldUpdate) {
      setChatHistory(initialSession.messages);
      hasInitializedRef.current = true;
      initialSessionIdRef.current = initialSession.id;
      initialMessageCountRef.current = initialSession.messages.length;
      isAutoScrollRef.current = true;
      setIsAutoScroll(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialSession?.id, initialSession?.messages?.length]);

  const [currentInput, setCurrentInput] = useState(
    // ?skill= deep link without a message: prefill the slash command, no auto-send.
    initialSkill && !initialMessage ? `/${initialSkill} ` : ''
  );
  const [isGenerating, setIsGenerating] = useState(false);
  const [conversationType, setConversationType] = useState<'chat' | 'investigation' | 'performance'>(
    initialMessageType || 'chat'
  );
  const [isReconnecting, setIsReconnecting] = useState(false);
  const chatContainerRef = useRef<HTMLDivElement>(null);
  const cleanupRef = useRef<(() => void) | null>(null);

  const chatContainerCallbackRef = useCallback((node: HTMLDivElement | null) => {
    cleanupRef.current?.();
    cleanupRef.current = null;
    (chatContainerRef as React.MutableRefObject<HTMLDivElement | null>).current = node;

    if (!node) {
      return;
    }

    const el = node;
    const SCROLL_THRESHOLD = 50;
    let lastScrollTop = el.scrollTop;

    function scrollToBottom(): void {
      if (isAutoScrollRef.current) {
        el.scrollTop = el.scrollHeight;
      }
    }

    function handleScroll(): void {
      const cur = el.scrollTop;
      const atBottom = el.scrollHeight - cur - el.clientHeight < SCROLL_THRESHOLD;
      const scrolledUp = cur < lastScrollTop;
      lastScrollTop = cur;

      if (atBottom) {
        isAutoScrollRef.current = true;
        setIsAutoScroll(true);
      } else if (scrolledUp) {
        isAutoScrollRef.current = false;
        setIsAutoScroll(false);
      }
    }

    const ro = new ResizeObserver(scrollToBottom);
    ro.observe(el, { box: 'border-box' });
    Array.from(el.children).forEach((child) => ro.observe(child));

    const mo = new MutationObserver((mutations) => {
      for (const m of mutations) {
        for (const n of m.addedNodes) {
          if (n instanceof Element) {
            ro.observe(n);
          }
        }
      }
      scrollToBottom();
    });
    mo.observe(el, { childList: true, subtree: false });

    el.addEventListener('scroll', handleScroll, { passive: true });
    scrollToBottom();

    cleanupRef.current = () => {
      ro.disconnect();
      mo.disconnect();
      el.removeEventListener('scroll', handleScroll);
    };
  }, []);

  useEffect(
    () => () => {
      cleanupRef.current?.();
    },
    []
  );

  const bottomSpacerRef = useRef<HTMLDivElement>(null);
  const [isAutoScroll, setIsAutoScroll] = useState(true);
  const isAutoScrollRef = useRef(true);
  const [retryCount, setRetryCount] = useState(0);
  const [toolCalls, setToolCalls] = useState<Map<string, RenderedToolCall>>(new Map());
  // A queued turn keeps its composer skill: the mode that was selected when the
  // user sent it must survive until the queued run actually starts.
  const [messageQueue, setMessageQueue] = useState<Array<{ text: string; skill?: string }>>([]);
  // mcpUnavailable is set once per run when the backend confirms MCP is down
  // (multiple distinct tools hit transport errors). Surfaced as a banner.
  const [mcpUnavailable, setMcpUnavailable] = useState<string | null>(null);
  const queuedForSessionRef = useRef<string | null>(null);

  const abortControllerRef = useRef<AbortController | null>(null);
  const activeRunIdRef = useRef<string | null>(null);
  const activeSessionIdRef = useRef<string | null>(null);
  const pendingRunSessionIdRef = useRef<string | null>(null);
  const approvalInFlightRef = useRef<Set<string>>(new Set());
  // load_skill tool-call IDs → requested skill name, so a successful result
  // can surface the self-loaded skill as a chip on the assistant message.
  const pendingSkillLoadsRef = useRef<Map<string, string>>(new Map());

  const sessionManager = useSessionManager(
    orgId,
    chatHistory,
    setChatHistory,
    sessionIdFromUrl,
    onSessionIdChange,
    readOnly
  );

  const hasLoadedFromUrlRef = useRef(false);
  useEffect(() => {
    if (sessionIdFromUrl && !readOnly && !hasLoadedFromUrlRef.current && chatHistory.length === 0 && !initialMessage) {
      hasLoadedFromUrlRef.current = true;
      sessionManager.loadSession(sessionIdFromUrl).catch(() => {});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionIdFromUrl, readOnly, initialMessage]);

  useEffect(() => {
    return () => {
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
    };
  }, []);

  const appendErrorMessage = (content: string): void => {
    setChatHistory((prev) => [...prev, { role: 'assistant', content }]);
  };

  const getRunningToolCallsCount = useCallback((): number => {
    return Array.from(toolCalls.values()).filter((tc) => tc.running).length;
  }, [toolCalls]);

  const makeCallbacks = useCallback(
    (abortController: AbortController, hadErrorRef: { current: boolean }): AgentCallbacks => ({
      onContent: (event: ContentEvent) => {
        if (abortController.signal.aborted) {
          return;
        }
        setChatHistory((prev) =>
          updateLastAssistantMessage(prev, (msg) => {
            const accumulated = msg.content + event.content;
            return {
              ...msg,
              content: accumulated,
              pageRefs: parseGrafanaLinks(accumulated),
            };
          })
        );
      },
      onToolCallStart: (event: ToolCallStartEvent) => {
        if (abortController.signal.aborted) {
          return;
        }
        if (event.name === 'load_skill') {
          try {
            const parsed = JSON.parse(event.arguments || '{}');
            if (typeof parsed?.skill === 'string' && parsed.skill) {
              pendingSkillLoadsRef.current.set(event.id, parsed.skill);
            }
          } catch {
            // Malformed arguments surface as a tool error on the result event.
          }
        }
        setToolCalls((prev) => {
          const next = new Map(prev);
          next.set(event.id, { name: event.name, arguments: event.arguments, running: true });
          return next;
        });
      },
      onToolCallResult: (event: ToolCallResultEvent) => {
        if (abortController.signal.aborted) {
          return;
        }
        setToolCalls((prev) => {
          const next = new Map(prev);
          const existing = next.get(event.id);
          next.set(event.id, {
            name: event.name,
            arguments: existing?.arguments || '',
            running: false,
            error: event.isError ? event.content : undefined,
            response: event.isError ? undefined : { content: [{ type: 'text', text: event.content }] },
          });
          return next;
        });
        if (!event.isError && pendingSkillLoadsRef.current.has(event.id)) {
          const skillName = pendingSkillLoadsRef.current.get(event.id);
          pendingSkillLoadsRef.current.delete(event.id);
          if (skillName) {
            setChatHistory((prev) =>
              updateLastAssistantMessage(prev, (msg) => {
                const skills = msg.skills ?? [];
                if (skills.some((skill) => skill.name === skillName)) {
                  return msg;
                }
                return { ...msg, skills: [...skills, { name: skillName }] };
              })
            );
          }
        }
      },
      onDone: () => {
        // Terminal event; stream completion is handled by the reconnect loop.
      },
      onRunStarted: (event: RunStartedEvent) => {
        if (abortController.signal.aborted || !event.skills?.length) {
          return;
        }
        setChatHistory((prev) =>
          updateLastAssistantMessage(prev, (msg) => ({
            ...msg,
            skills: event.skills?.map((skill) => ({ name: skill.name, description: skill.description })),
          }))
        );
      },
      onToolsActivated: (event: ToolsActivatedEvent) => {
        if (abortController.signal.aborted || !event.tools?.length) {
          return;
        }
        setChatHistory((prev) =>
          updateLastAssistantMessage(prev, (msg) => {
            const current = msg.discoveredTools ?? [];
            const known = new Set(current.map((tool) => tool.name));
            const added = event.tools.filter((tool) => !known.has(tool.name));
            if (added.length === 0) {
              return msg;
            }
            return { ...msg, discoveredTools: [...current, ...added] };
          })
        );
      },
      onReconnect: () => {
        setChatHistory((prev) =>
          updateLastAssistantMessage(prev, (msg) => ({
            ...msg,
            content: '',
            pageRefs: undefined,
          }))
        );
        setToolCalls(new Map());
      },
      onError: (message: string) => {
        hadErrorRef.current = true;
        setChatHistory((prev) =>
          updateLastAssistantMessage(prev, (msg) => ({
            ...msg,
            error: message,
          }))
        );
      },
      onMCPUnavailable: (event: MCPUnavailableEvent) => {
        setMcpUnavailable(event.message);
      },
      onEvidence: (event: EvidenceEvent) => {
        if (abortController.signal.aborted) {
          return;
        }
        setChatHistory((prev) =>
          updateLastAssistantMessage(prev, (msg) => {
            const evidence = msg.evidence || [];
            const existingIndex = evidence.findIndex((item) => item.id === event.id);
            const nextEvidence =
              existingIndex >= 0
                ? evidence.map((item, index) => (index === existingIndex ? event : item))
                : [...evidence, event];
            return { ...msg, evidence: nextEvidence };
          })
        );
      },
      onApprovalRequest: (event: ApprovalRequestEvent) => {
        if (abortController.signal.aborted) {
          return;
        }
        const runId = activeRunIdRef.current || undefined;
        setChatHistory((prev) =>
          updateLastAssistantMessage(prev, (msg) => {
            const approvals = msg.approvals || [];
            if (approvals.some((approval) => approval.approvalId === event.approvalId)) {
              return msg;
            }
            return { ...msg, approvals: [...approvals, { ...event, runId }] };
          })
        );
      },
      onApprovalResolved: (event: ApprovalResolvedEvent) => {
        if (abortController.signal.aborted) {
          return;
        }
        setChatHistory((prev) =>
          updateLastAssistantMessage(prev, (msg) => ({
            ...msg,
            approvals: (msg.approvals || []).map((approval) =>
              approval.approvalId === event.approvalId
                ? {
                    ...approval,
                    decision: event.decision,
                    comment: event.comment,
                    resolvedAt: event.resolvedAt,
                    resolving: false,
                    error: undefined,
                  }
                : approval
            ),
          }))
        );
      },
      onFinalReport: (event: FinalReportEvent) => {
        if (abortController.signal.aborted) {
          return;
        }
        setChatHistory((prev) =>
          updateLastAssistantMessage(prev, (msg) => ({
            ...msg,
            finalReport: event,
          }))
        );
      },
    }),
    []
  );

  const resolveApproval = useCallback(
    async (
      approval: AgentApprovalItem,
      decision: 'approved' | 'rejected',
      approvalScope: 'once' | 'always' = 'once'
    ): Promise<void> => {
      const runId = approval.runId || activeRunIdRef.current;
      if (!runId || approval.decision) {
        return;
      }
      const inFlightKey = `${runId}:${approval.approvalId}`;
      if (approvalInFlightRef.current.has(inFlightKey)) {
        return;
      }
      approvalInFlightRef.current.add(inFlightKey);

      setChatHistory((prev) =>
        updateLastAssistantMessage(prev, (msg) => ({
          ...msg,
          approvals: (msg.approvals || []).map((item) =>
            item.approvalId === approval.approvalId ? { ...item, resolving: true, error: undefined } : item
          ),
        }))
      );

      try {
        const resolved = await resolveAgentApproval(
          runId,
          approval.approvalId,
          decision,
          undefined,
          orgId,
          approvalScope
        );
        setChatHistory((prev) =>
          updateLastAssistantMessage(prev, (msg) => ({
            ...msg,
            approvals: (msg.approvals || []).map((item) =>
              item.approvalId === approval.approvalId
                ? {
                    ...item,
                    decision: resolved.decision,
                    comment: resolved.comment,
                    resolvedAt: resolved.resolvedAt,
                    resolving: false,
                    error: undefined,
                  }
                : item
            ),
          }))
        );
      } catch (error) {
        try {
          const run = await getAgentRunStatus(runId, orgId);
          const resolved = run.trace?.approvals?.find(
            (item) => item.approvalId === approval.approvalId && item.decision
          );
          if (resolved) {
            setChatHistory((prev) =>
              updateLastAssistantMessage(prev, (msg) => ({
                ...msg,
                approvals: (msg.approvals || []).map((item) =>
                  item.approvalId === approval.approvalId
                    ? {
                        ...item,
                        decision: resolved.decision,
                        comment: resolved.comment,
                        resolvedAt: resolved.resolvedAt,
                        resolving: false,
                        error: undefined,
                      }
                    : item
                ),
              }))
            );
            return;
          }
        } catch {
          // Keep the original approval error below; the refresh is best effort.
        }
        setChatHistory((prev) =>
          updateLastAssistantMessage(prev, (msg) => ({
            ...msg,
            approvals: (msg.approvals || []).map((item) =>
              item.approvalId === approval.approvalId
                ? {
                    ...item,
                    resolving: false,
                    error: error instanceof Error ? error.message : 'Failed to resolve approval',
                  }
                : item
            ),
          }))
        );
      } finally {
        approvalInFlightRef.current.delete(inFlightKey);
      }
    },
    [orgId]
  );

  const sendMessage = async (explicitInput?: string, explicitSkill?: string): Promise<void> => {
    const inputToSend = explicitInput ?? currentInput;
    if (!inputToSend.trim()) {
      return;
    }

    isAutoScrollRef.current = true;
    setIsAutoScroll(true);

    let validatedInput: string;
    try {
      validatedInput = ValidationService.validateChatInput(inputToSend);
    } catch (error) {
      appendErrorMessage(`Input validation error: ${error instanceof Error ? error.message : 'Invalid input'}`);
      return;
    }

    const { skill: slashSkill, message: messageText } = parseSlashSkill(validatedInput, skillNames);
    if (slashSkill && !messageText) {
      appendErrorMessage('Add a message after the skill command — e.g. /querying-profiles find CPU hot spots');
      return;
    }

    // Skill precedence: an explicit slash command in the text, then a
    // caller-provided skill (retry reusing the original turn's skill), then
    // the one-shot ?skill= deep-link activation.
    const runSkill = slashSkill ?? explicitSkill ?? autoSkillRef.current;

    if (isGenerating) {
      // Only queue messages for the current session to prevent chat leaking
      if (!queuedForSessionRef.current || queuedForSessionRef.current === sessionManager.currentSessionId) {
        setMessageQueue((prev) => [...prev, { text: validatedInput, skill: runSkill ?? undefined }]);
        queuedForSessionRef.current = sessionManager.currentSessionId;
      }
      setCurrentInput('');
      return;
    }
    autoSkillRef.current = null;

    const userMessage: ChatMessage = { role: 'user', content: messageText, skill: runSkill ?? undefined };
    const newChatHistory = [...chatHistory, userMessage];
    setChatHistory(newChatHistory);
    setCurrentInput('');
    setIsGenerating(true);
    setToolCalls(new Map());
    setMcpUnavailable(null);

    setChatHistory((prev) => [...prev, { role: 'assistant', content: '', toolCalls: [] }]);

    const abortController = new AbortController();
    abortControllerRef.current = abortController;
    const hadErrorRef = { current: false };

    const messageType = conversationType;
    if (conversationType !== 'chat') {
      setConversationType('chat');
    }
    const sessionModel = sessionManager.sessions.find((s) => s.id === sessionManager.currentSessionId)?.model;
    const runModel = sessionModel || (selectedModel === 'auto' ? undefined : selectedModel);

    try {
      const result = await runAgentDetached({
        message: messageText,
        type: messageType,
        skills: runSkill ? [runSkill] : undefined,
        sessionId: sessionManager.currentSessionId || undefined,
        model: runModel,
        reasoningEffort: reasoningEffort === 'default' ? undefined : reasoningEffort,
        orgId,
        orgName: config.bootData.user.orgName || '',
        scopeOrgId: config.bootData.user.orgName || '',
      });

      if (abortController.signal.aborted) {
        cancelAgentRun(result.runId, orgId).catch(() => {});
        return;
      }

      activeRunIdRef.current = result.runId;

      if (result.sessionId && !sessionManager.currentSessionId) {
        pendingRunSessionIdRef.current = result.sessionId;
        sessionManager.setCurrentSessionIdDirect(result.sessionId);
        onSessionIdChange(result.sessionId);
      }

      const callbacks = makeCallbacks(abortController, hadErrorRef);
      await reconnectToAgentRun(result.runId, callbacks, orgId, abortController.signal);

      activeRunIdRef.current = null;

      if (!readOnly) {
        sessionManager.refreshSessions().catch(() => {});
      }

      if (hadErrorRef.current) {
        setRetryCount((prev) => prev + 1);
      } else {
        setRetryCount(0);
      }
    } catch (error) {
      activeRunIdRef.current = null;

      if (error instanceof DOMException && error.name === 'AbortError') {
        setChatHistory((prev) =>
          updateLastAssistantMessage(prev, (msg) => ({
            ...msg,
            content: msg.content + '\n\n*[Generation stopped]*',
          }))
        );
        return;
      }
      setChatHistory((prev) =>
        updateLastAssistantMessage(prev, (msg) => ({
          ...msg,
          error: error instanceof Error ? error.message : 'An unexpected error occurred',
        }))
      );
      setRetryCount((prev) => prev + 1);
    } finally {
      setIsGenerating(false);
      if (abortControllerRef.current === abortController) {
        abortControllerRef.current = null;
      }
    }
  };

  // Re-send the most recent user prompt after a failed run. Appends a fresh
  // turn rather than mutating the failed one, avoiding stale-closure issues
  // with sendMessage's history handling.
  const retryLastMessage = (): void => {
    if (isGenerating) {
      return;
    }
    const lastUserMessage = [...chatHistory].reverse().find((message) => message.role === 'user');
    if (!lastUserMessage?.content) {
      return;
    }
    // Re-send with the turn's original skill so a retried skill-activated
    // request does not degrade to plain chat.
    void sendMessage(lastUserMessage.content, lastUserMessage.skill);
  };

  useEffect(() => {
    if (toolCalls.size > 0) {
      const toolCallsArray = Array.from(toolCalls.values());
      setChatHistory((prev) => updateLastAssistantMessage(prev, (msg) => ({ ...msg, toolCalls: toolCallsArray })));
    }
  }, [toolCalls]);

  const stopGeneration = useCallback((): void => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
    const runId = activeRunIdRef.current;
    if (runId) {
      cancelAgentRun(runId, orgId).catch(() => {});
      activeRunIdRef.current = null;
    }
    setMessageQueue([]);
  }, [orgId]);

  // Reconnect to an active run on mount / session change (using backend activeRunId)
  const hasAttemptedReconnectRef = useRef<string | null>(null);
  useEffect(() => {
    const sessionId = sessionManager.currentSessionId;
    if (!sessionId || readOnly || isGenerating) {
      return;
    }

    if (hasAttemptedReconnectRef.current === sessionId) {
      return;
    }

    hasAttemptedReconnectRef.current = sessionId;

    let cancelled = false;
    const abortController = new AbortController();

    const reconnect = async () => {
      try {
        const session = await getSession(sessionId);
        if (cancelled || !session.activeRunId) {
          return;
        }

        const activeRunId = session.activeRunId;

        setIsReconnecting(true);
        setIsGenerating(true);
        setToolCalls(new Map());

        setChatHistory((prev) => {
          const lastMsg = prev[prev.length - 1];
          if (lastMsg?.role === 'assistant' && lastMsg.content === '') {
            return prev;
          }
          return [...prev, { role: 'assistant', content: '', toolCalls: [] }];
        });

        abortControllerRef.current = abortController;
        activeRunIdRef.current = activeRunId;

        const hadErrorRef = { current: false };
        const callbacks = makeCallbacks(abortController, hadErrorRef);
        await reconnectToAgentRun(activeRunId, callbacks, orgId, abortController.signal);
      } catch (err) {
        if (!cancelled) {
          setChatHistory((prev) =>
            updateLastAssistantMessage(prev, (msg) => ({
              ...msg,
              error: err instanceof Error ? err.message : 'Failed to reconnect to the previous response.',
            }))
          );
        }
      } finally {
        if (!cancelled) {
          activeRunIdRef.current = null;
          setIsReconnecting(false);
          setIsGenerating(false);
          if (abortControllerRef.current === abortController) {
            abortControllerRef.current = null;
          }
        }
      }
    };

    reconnect();

    return () => {
      cancelled = true;
      // Only abort if we're not actively generating (to avoid aborting mid-stream when sessionId is set)
      if (!isGenerating) {
        abortController.abort();
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionManager.currentSessionId, readOnly]);

  // Drain queued messages after generation completes.
  useEffect(() => {
    if (!isGenerating && messageQueue.length > 0) {
      // Only process queued messages if they belong to the current session
      if (queuedForSessionRef.current === sessionManager.currentSessionId) {
        const [nextMessage, ...remaining] = messageQueue;
        setMessageQueue(remaining);
        sendMessage(nextMessage.text, nextMessage.skill);
      } else {
        // Clear queue if session changed to prevent chat leaking
        setMessageQueue([]);
        queuedForSessionRef.current = null;
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isGenerating, messageQueue.length, sessionManager.currentSessionId]);

  // Abort active generation and clear queue when switching sessions to prevent chat leaking
  useEffect(() => {
    const prevSessionId = activeSessionIdRef.current;
    const nextSessionId = sessionManager.currentSessionId;
    activeSessionIdRef.current = nextSessionId;

    if (pendingRunSessionIdRef.current === nextSessionId) {
      pendingRunSessionIdRef.current = null;
      return;
    }

    if (
      prevSessionId !== nextSessionId &&
      (abortControllerRef.current || activeRunIdRef.current || messageQueue.length > 0)
    ) {
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
        abortControllerRef.current = null;
      }
      if (activeRunIdRef.current) {
        cancelAgentRun(activeRunIdRef.current, orgId).catch(() => {});
        activeRunIdRef.current = null;
      }
      setIsGenerating(false);
      setToolCalls(new Map());
      setMessageQueue([]);
      queuedForSessionRef.current = null;
    }
  }, [sessionManager.currentSessionId, orgId, messageQueue.length]);

  const handleKeyPress = (e: React.KeyboardEvent): void => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendMessage();
    }
  };

  const clearChat = (): void => {
    stopGeneration();
    setChatHistory([]);
    setCurrentInput('');
    setToolCalls(new Map());
    setMessageQueue([]);
    sessionManager.createNewSession();
  };

  const autoSendStateRef = useRef<'idle' | 'creating-session' | 'ready-to-send' | 'sent'>('idle');
  const [autoSendTrigger, setAutoSendTrigger] = useState(0);

  useEffect(() => {
    if (!initialMessage || readOnly) {
      return;
    }

    const state = autoSendStateRef.current;

    if (state === 'idle') {
      autoSendStateRef.current = 'creating-session';
      if (!sessionIdFromUrl) {
        sessionManager.createNewSession();
      }
      setAutoSendTrigger((prev) => prev + 1);
      return;
    }

    if (state === 'creating-session' && chatHistory.length === 0 && !isGenerating) {
      autoSendStateRef.current = 'ready-to-send';
      setCurrentInput(initialMessage);
      return;
    }

    if (state === 'ready-to-send' && currentInput === initialMessage && !isGenerating) {
      autoSendStateRef.current = 'sent';
      sendMessage();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialMessage, readOnly, chatHistory.length, isGenerating, currentInput, autoSendTrigger]);

  const detectedPageRefs = useMemo((): Array<GrafanaPageRef & { messageIndex: number }> => {
    for (let i = chatHistory.length - 1; i >= 0; i--) {
      const msg = chatHistory[i];
      if (msg.role === 'assistant' && msg.pageRefs && msg.pageRefs.length > 0) {
        return msg.pageRefs.map((ref) => ({ ...ref, messageIndex: i }));
      }
    }
    return [];
  }, [chatHistory]);

  return {
    chatHistory,
    currentInput,
    isGenerating,
    isReconnecting,
    chatContainerRef: chatContainerCallbackRef,
    toolCalls,
    conversationType,
    setConversationType,
    setCurrentInput,
    sendMessage,
    retryLastMessage,
    handleKeyPress,
    clearChat,
    getRunningToolCallsCount,
    mcpUnavailable,
    dismissMcpUnavailable: () => setMcpUnavailable(null),
    isAutoScroll,
    sessionManager,
    retryCount,
    bottomSpacerRef: bottomSpacerRef as React.RefObject<HTMLDivElement>,
    detectedPageRefs,
    messageQueue,
    stopGeneration,
    resolveApproval,
  };
}
