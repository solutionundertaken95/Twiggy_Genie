import { useQueryClient } from '@tanstack/react-query';
import type { GenieAction, GenieStateDto } from '@twiggy/shared';
import { readUIMessageStream, type UIMessageChunk } from 'ai';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiRequestError, errorMessage } from '@/lib/api';
import { cartKey } from '@/features/cart/cart-api';
import {
  conversationKey,
  conversationsKey,
  fetchConversation,
  type GenieMessage,
} from './genie-api';
import { sseJsonStream } from './sse';

const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/$/, '');

/** Same wording the server stores for button actions, so live and reloaded chats match. */
const ACTION_TEXT: Record<GenieAction, string> = {
  confirm_order: 'Confirm order',
  cancel_order_preview: "Don't place the order",
  approve_over_budget: 'I approve going over my budget for this order.',
};

export type GenieInput = { message: string } | { action: GenieAction };
type Status = 'loading' | 'ready' | 'streaming';

/**
 * One Genie conversation in the browser.
 *
 * - `send` posts either typed text or a button action to /api/genie/chat. Consent
 *   ("place the order", "go over budget") is only ever sent as an action from a real click.
 * - The reply is an AI SDK UI message stream (SSE). We parse it, read the conversation id
 *   from the first `data-conversation` part, and let `readUIMessageStream` assemble the
 *   assistant message (text, tool activity, order cards) as it arrives.
 * - The server is the source of truth: after each turn we re-read the conversation state
 *   (is a preview waiting for confirmation?) and refresh the cart and orders.
 */
export function useGenieChat(
  conversationId: string | undefined,
  onConversationCreated: (id: string) => void,
) {
  const queryClient = useQueryClient();
  const [messages, setMessages] = useState<GenieMessage[]>([]);
  const [state, setState] = useState<GenieStateDto | null>(null);
  const [status, setStatus] = useState<Status>(conversationId ? 'loading' : 'ready');
  const [error, setError] = useState<string | null>(null);
  // The id this hook is currently showing. When the server creates a conversation we update
  // the URL; that must not trigger a reload of the chat we are already streaming into.
  const activeIdRef = useRef<string | undefined>(undefined);
  const abortRef = useRef<AbortController | null>(null);

  const refreshState = useCallback(
    async (id: string) => {
      const conversation = await queryClient.fetchQuery({
        queryKey: conversationKey(id),
        queryFn: () => fetchConversation(id),
        staleTime: 0,
      });
      if (activeIdRef.current === id) setState(conversation.state);
    },
    [queryClient],
  );

  // Load (or reset) when the user opens a different conversation. The id can change without a
  // remount (a new chat adopts its server id mid-stream), so the reset has to happen here.
  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    if (conversationId === activeIdRef.current) return;
    abortRef.current?.abort();
    activeIdRef.current = conversationId;
    setError(null);
    setState(null);
    setMessages([]);
    if (!conversationId) {
      setStatus('ready');
      return;
    }
    setStatus('loading');
    let cancelled = false;
    fetchConversation(conversationId)
      .then((conversation) => {
        if (cancelled) return;
        setMessages(conversation.messages);
        setState(conversation.state);
        setStatus('ready');
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(errorMessage(err));
        setStatus('ready');
      });
    return () => {
      cancelled = true;
    };
  }, [conversationId]);
  /* eslint-enable react-hooks/set-state-in-effect */

  // Stop any reply still streaming when the page closes.
  useEffect(() => () => abortRef.current?.abort(), []);

  const send = useCallback(
    async (input: GenieInput) => {
      if (status === 'streaming') return;
      const text = 'message' in input ? input.message.trim() : ACTION_TEXT[input.action];
      if (!text) return;

      setError(null);
      setStatus('streaming');
      const userMessage: GenieMessage = {
        id: `local-${crypto.randomUUID()}`,
        role: 'user',
        parts: [{ type: 'text', text }],
      };
      setMessages((current) => [...current, userMessage]);
      // Buttons on an old preview card stop working the moment a new turn starts.
      setState((current) => (current ? { ...current, pendingPreview: null } : current));

      const controller = new AbortController();
      abortRef.current = controller;
      let turnConversationId = activeIdRef.current;

      try {
        const response = await fetch(`${API_BASE_URL}/api/genie/chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          signal: controller.signal,
          body: JSON.stringify({ conversationId: turnConversationId, ...input }),
        });
        if (!response.ok || !response.body) {
          const body = (await response.json().catch(() => null)) as {
            error?: { code: string; message: string };
          } | null;
          throw new ApiRequestError(
            response.status,
            'UNKNOWN',
            body?.error?.message ?? 'Genie could not answer right now.',
          );
        }

        const chunks = response.body
          .pipeThrough(new TextDecoderStream())
          .pipeThrough(sseJsonStream())
          .pipeThrough(
            new TransformStream<unknown, UIMessageChunk>({
              transform(chunk, out) {
                const typed = chunk as UIMessageChunk;
                // Transient part: tells a brand-new chat which conversation it belongs to.
                if (typed.type === 'data-conversation') {
                  const id = (typed.data as { id: string }).id;
                  if (activeIdRef.current !== id) {
                    turnConversationId = id;
                    activeIdRef.current = id;
                    onConversationCreated(id);
                  }
                  return;
                }
                out.enqueue(typed);
              },
            }),
          );

        let assistantId: string | null = null;
        for await (const message of readUIMessageStream<GenieMessage>({
          stream: chunks,
          onError: (err) => setError(err instanceof Error ? err.message : String(err)),
        })) {
          const id = (assistantId ??= message.id);
          setMessages((current) => {
            const index = current.findIndex((m) => m.id === id);
            if (index === -1) return [...current, message];
            const next = current.slice();
            next[index] = message;
            return next;
          });
        }
      } catch (err) {
        if (!controller.signal.aborted) setError(errorMessage(err));
      } finally {
        if (abortRef.current === controller) abortRef.current = null;
        setStatus('ready');
        // Genie may have changed the cart or placed an order through MCP.
        void queryClient.invalidateQueries({ queryKey: cartKey });
        void queryClient.invalidateQueries({ queryKey: ['orders'] });
        void queryClient.invalidateQueries({ queryKey: conversationsKey });
        if (turnConversationId) void refreshState(turnConversationId).catch(() => undefined);
      }
    },
    [status, queryClient, onConversationCreated, refreshState],
  );

  const stop = useCallback(() => abortRef.current?.abort(), []);

  return { messages, state, status, error, send, stop };
}
