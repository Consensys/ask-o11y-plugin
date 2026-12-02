import { useState, useEffect, useRef } from 'react';
import { ChatInterfaceScene, ChatInterfaceState } from '../scenes/ChatInterfaceScene';

/**
 * Builds and updates the chat interface scene. The workspace shell owns the
 * layout now, so this hook only keeps the chat column alive and in sync.
 */
export function useChatScene(chatState: ChatInterfaceState): {
  scene: ChatInterfaceScene | null;
  error: string | null;
} {
  const [scene, setScene] = useState<ChatInterfaceScene | null>(null);
  const [error, setError] = useState<string | null>(null);
  const sceneRef = useRef<ChatInterfaceScene | null>(null);
  const deactivateRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (!sceneRef.current) {
      try {
        const chatInterface = new ChatInterfaceScene(chatState);
        deactivateRef.current = chatInterface.activate();
        sceneRef.current = chatInterface;
        setScene(chatInterface);
        setError(null);
      } catch (err) {
        deactivateRef.current = null;
        sceneRef.current = null;
        setScene(null);
        setError(err instanceof Error ? err.message : 'Failed to build the chat interface');
      }
    }

    return () => {
      if (deactivateRef.current) {
        try {
          deactivateRef.current();
        } catch {
          // Deactivation is best effort.
        }
        deactivateRef.current = null;
      }
      sceneRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (sceneRef.current) {
      try {
        sceneRef.current.setState(chatState);
      } catch {
        // Scene state update failed; the UI stays in its current state.
      }
    }
  }, [chatState]);

  return { scene, error };
}
