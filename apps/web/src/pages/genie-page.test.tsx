import { fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { emptyCart, json, mockApi, onboardedProfile, signedInUser } from '@/test/mock-api';
import { renderAt } from '@/test/render';

const CONVERSATION_ID = '7b0c7d5e-1f43-4a8e-9d1e-2a4f6b8c0d12';

const preview = {
  restaurantName: 'Spice Route',
  items: [{ name: 'Paneer Tikka', quantity: 1, lineTotalRupees: 250 }],
  totalRupees: 250,
  etaMinutes: 32,
  deliveryAddressLabel: 'Home',
  expiresAt: new Date(Date.now() + 300_000).toISOString(),
  highValueConfirmationRequired: false,
};

/** An SSE body in the exact format of the AI SDK's UI message stream. */
function sse(chunks: unknown[]): Response {
  const text = chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join('') + 'data: [DONE]\n\n';
  return new Response(text, { headers: { 'Content-Type': 'text/event-stream' } });
}

describe('Genie chat', () => {
  it('streams a reply with tool activity and a preview card, and Confirm sends a button action', async () => {
    const chatBodies: Array<Record<string, unknown>> = [];
    mockApi({
      'GET /api/auth/get-session': () => json({ user: signedInUser }),
      'GET /api/me/profile': () => json({ data: onboardedProfile }),
      'GET /api/cart': () => json({ data: emptyCart }),
      'GET /api/health': () => json({ data: { status: 'ok', version: '0.1.0' } }),
      'GET /api/genie/conversations/': () =>
        json({
          data: {
            id: CONVERSATION_ID,
            title: 'Paneer',
            messages: [],
            state: {
              maxTotalRupees: null,
              overBudgetApproved: false,
              pendingPreview: preview,
              lastOrderId: null,
            },
          },
        }),
      'GET /api/genie/conversations': () => json({ data: [] }),
      'POST /api/genie/chat': (_url, init) => {
        chatBodies.push(JSON.parse(init?.body as string) as Record<string, unknown>);
        if (chatBodies.length > 1) {
          return sse([
            { type: 'data-conversation', data: { id: CONVERSATION_ID }, transient: true },
            { type: 'start', messageId: 'a2' },
            {
              type: 'data-order-placed',
              data: {
                orderId: 'o1',
                code: 'TG-ABC123',
                totalRupees: 250,
                estimatedDeliveryAt: new Date().toISOString(),
              },
            },
            { type: 'finish' },
          ]);
        }
        return sse([
          { type: 'data-conversation', data: { id: CONVERSATION_ID }, transient: true },
          { type: 'start', messageId: 'a1' },
          {
            type: 'tool-input-available',
            toolCallId: 't1',
            toolName: 'search_restaurants',
            input: { query: 'paneer' },
            dynamic: true,
          },
          { type: 'tool-output-available', toolCallId: 't1', output: { ok: true }, dynamic: true },
          { type: 'text-start', id: 'x1' },
          { type: 'text-delta', id: 'x1', delta: 'Found **Paneer Tikka** for ₹250.' },
          { type: 'text-end', id: 'x1' },
          { type: 'data-order-preview', data: preview },
          { type: 'finish' },
        ]);
      },
    });

    const { router } = renderAt('/genie');
    fireEvent.change(await screen.findByLabelText('Message Genie'), {
      target: { value: 'paneer please' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));

    expect(await screen.findByText('Searched restaurants')).toBeInTheDocument();
    expect(await screen.findByText('Paneer Tikka', { selector: 'strong' })).toBeInTheDocument();
    expect(chatBodies[0]).toEqual({ message: 'paneer please' });
    // The new conversation id moves into the URL so a refresh keeps the chat.
    await waitFor(() => expect(router.state.location.pathname).toBe(`/genie/${CONVERSATION_ID}`));

    // Consent is a real click that sends an action, never model-generated text.
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm order' }));
    expect(await screen.findByText('Order TG-ABC123 placed')).toBeInTheDocument();
    expect(chatBodies[1]).toEqual({ conversationId: CONVERSATION_ID, action: 'confirm_order' });
  });
});
