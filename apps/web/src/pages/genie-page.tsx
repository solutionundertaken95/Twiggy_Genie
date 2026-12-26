import { MessageSquarePlus, SendHorizontal, Sparkles, Square, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { cn } from 'cn';
import { LoadingState } from '@/components/system/page-states';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import {
  useConversations,
  useDeleteConversation,
  type GenieMessage,
} from '@/features/genie/genie-api';
import {
  ApprovalCard,
  GenieText,
  OrderPlacedCard,
  OrderPreviewCard,
  ToolActivity,
} from '@/features/genie/genie-parts';
import { useGenieChat, type GenieInput } from '@/features/genie/use-genie-chat';
import { ToolTrace } from '@/features/genie/tool-trace';

const SUGGESTIONS = [
  'Something spicy and veg under ₹300',
  'Best rated biryani near me',
  'A light dinner for two, no dairy',
  'Reorder my last meal',
];

export function GeniePage() {
  const { conversationId } = useParams();
  const navigate = useNavigate();
  const onCreated = useCallback(
    (id: string) => void navigate(`/genie/${id}`, { replace: true }),
    [navigate],
  );
  const chat = useGenieChat(conversationId, onCreated);
  const [draft, setDraft] = useState('');
  const bottomRef = useRef<HTMLDivElement>(null);
  const streaming = chat.status === 'streaming';

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [chat.messages]);

  const send = (input: GenieInput) => {
    void chat.send(input);
    if ('message' in input) setDraft('');
  };

  // Only the newest preview / approval card can be acted on, and only while the server still has it pending.
  const lastPreviewIndex = findLastPartIndex(chat.messages, 'data-order-preview');
  const lastApprovalIndex = findLastPartIndex(chat.messages, 'data-approval-request');
  const lastIndex = chat.messages.length - 1;

  return (
    <div className="mx-auto flex h-[calc(100dvh-4rem-4rem)] max-w-6xl gap-6 px-4 py-4 sm:px-6 md:h-[calc(100dvh-4rem-3.5rem)]">
      <ConversationList activeId={conversationId} />

      <section
        aria-label="Chat with Genie"
        className="flex min-w-0 flex-1 flex-col rounded-xl border bg-card"
      >
        {conversationId && (
          // Re-read the trace after every finished turn.
          <ToolTrace conversationId={conversationId} refreshKey={chat.messages.length} />
        )}
        <div aria-live="polite" className="flex-1 space-y-4 overflow-y-auto p-4 sm:p-6">
          {chat.status === 'loading' && <LoadingState label="Loading conversation…" />}
          {chat.status !== 'loading' && chat.messages.length === 0 && (
            <div className="flex h-full flex-col items-center justify-center text-center">
              <span className="flex size-12 items-center justify-center rounded-full bg-genie-soft text-genie">
                <Sparkles aria-hidden="true" />
              </span>
              <h1 className="mt-4 text-xl font-bold">What are you craving?</h1>
              <p className="mt-1 max-w-sm text-sm text-muted-foreground">
                Genie finds dishes that fit your diet, allergies and budget, fills your cart, and
                only orders after you confirm.
              </p>
              <div className="mt-6 flex max-w-lg flex-wrap justify-center gap-2">
                {SUGGESTIONS.map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => send({ message: s })}
                    className="rounded-full border px-3 py-1.5 text-sm transition-colors hover:border-genie hover:text-genie"
                  >
                    {s}
                  </button>
                ))}
              </div>
            </div>
          )}

          {chat.messages.map((message, messageIndex) => (
            <MessageView
              key={message.id}
              message={message}
              renderPart={(part, partIndex) => {
                switch (part.type) {
                  case 'text':
                    return message.role === 'user' ? part.text : <GenieText text={part.text} />;
                  case 'dynamic-tool':
                    return <ToolActivity toolName={part.toolName} state={part.state} />;
                  case 'data-order-preview':
                    return (
                      <OrderPreviewCard
                        preview={part.data}
                        actionable={
                          !streaming &&
                          messageIndex === lastPreviewIndex[0] &&
                          partIndex === lastPreviewIndex[1] &&
                          chat.state?.pendingPreview != null
                        }
                        busy={streaming}
                        onConfirm={() => send({ action: 'confirm_order' })}
                        onCancel={() => send({ action: 'cancel_order_preview' })}
                      />
                    );
                  case 'data-approval-request':
                    return (
                      <ApprovalCard
                        request={part.data}
                        actionable={
                          !streaming &&
                          messageIndex === lastIndex &&
                          messageIndex === lastApprovalIndex[0] &&
                          chat.state?.overBudgetApproved === false
                        }
                        busy={streaming}
                        onApprove={() => send({ action: 'approve_over_budget' })}
                      />
                    );
                  case 'data-order-placed':
                    return <OrderPlacedCard order={part.data} />;
                  default:
                    return null;
                }
              }}
            />
          ))}

          {streaming && chat.messages.at(-1)?.role === 'user' && (
            <p className="flex items-center gap-2 text-sm text-genie">
              <Sparkles aria-hidden="true" className="size-4 animate-pulse" />
              Genie is thinking…
            </p>
          )}
          {chat.error && (
            <p
              role="alert"
              className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive"
            >
              {chat.error}
            </p>
          )}
          <div ref={bottomRef} />
        </div>

        <form
          className="flex items-end gap-2 border-t p-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (draft.trim()) send({ message: draft });
          }}
        >
          <Textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                if (draft.trim() && !streaming) send({ message: draft });
              }
            }}
            rows={1}
            maxLength={2000}
            placeholder="Tell Genie what you're craving…"
            aria-label="Message Genie"
            className="max-h-32 min-h-10 resize-none"
          />
          {streaming ? (
            <Button
              type="button"
              variant="outline"
              size="icon"
              aria-label="Stop"
              onClick={chat.stop}
            >
              <Square aria-hidden="true" />
            </Button>
          ) : (
            <Button
              type="submit"
              size="icon"
              aria-label="Send"
              className="bg-genie hover:bg-genie/90"
              disabled={!draft.trim() || chat.status === 'loading'}
            >
              <SendHorizontal aria-hidden="true" />
            </Button>
          )}
        </form>
      </section>
    </div>
  );
}

type Part = GenieMessage['parts'][number];

function MessageView({
  message,
  renderPart,
}: {
  message: GenieMessage;
  renderPart: (part: Part, index: number) => React.ReactNode;
}) {
  const isUser = message.role === 'user';
  const rendered = message.parts
    .map((part, i) => [i, renderPart(part, i)] as const)
    .filter(([, node]) => node !== null && node !== '');
  if (rendered.length === 0) return null;
  return (
    <div className={cn('flex flex-col gap-2', isUser ? 'items-end' : 'items-start')}>
      {rendered.map(([i, node]) =>
        typeof node === 'string' ? (
          <p
            key={i}
            className="max-w-[85%] rounded-2xl rounded-br-sm bg-primary px-4 py-2 text-sm whitespace-pre-wrap text-primary-foreground"
          >
            {node}
          </p>
        ) : message.parts[i]?.type === 'text' ? (
          <div
            key={i}
            className="max-w-[85%] rounded-2xl rounded-bl-sm bg-secondary px-4 py-2 text-sm"
          >
            {node}
          </div>
        ) : (
          <div key={i}>{node}</div>
        ),
      )}
    </div>
  );
}

function findLastPartIndex(messages: GenieMessage[], type: Part['type']): [number, number] {
  for (let m = messages.length - 1; m >= 0; m--) {
    const parts = messages[m]?.parts ?? [];
    for (let p = parts.length - 1; p >= 0; p--) {
      if (parts[p]?.type === type) return [m, p];
    }
  }
  return [-1, -1];
}

function ConversationList({ activeId }: { activeId?: string }) {
  const conversations = useConversations();
  const remove = useDeleteConversation();
  const navigate = useNavigate();
  return (
    <aside aria-label="Conversations" className="hidden w-60 shrink-0 flex-col gap-2 lg:flex">
      <Button asChild variant="outline" className="justify-start border-genie/30 text-genie">
        <Link to="/genie">
          <MessageSquarePlus aria-hidden="true" />
          New chat
        </Link>
      </Button>
      <ul className="space-y-1 overflow-y-auto">
        {conversations.data?.map((c) => (
          <li key={c.id} className="group flex items-center">
            <Link
              to={`/genie/${c.id}`}
              className={cn(
                'flex-1 truncate rounded-md px-3 py-2 text-sm',
                c.id === activeId ? 'bg-genie-soft font-medium text-genie' : 'hover:bg-secondary',
              )}
            >
              {c.title}
            </Link>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={`Delete conversation ${c.title}`}
              className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
              onClick={() =>
                remove.mutate(c.id, {
                  onSuccess: () => c.id === activeId && void navigate('/genie', { replace: true }),
                })
              }
            >
              <Trash2 aria-hidden="true" />
            </Button>
          </li>
        ))}
      </ul>
    </aside>
  );
}
