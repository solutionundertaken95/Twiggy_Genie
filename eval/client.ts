/** HTTP client for the eval: the official token contract, REST reads and Genie turns. */

export interface GenieTurn {
  text: string;
  toolCalls: Array<{ name: string; ok: boolean }>;
  modelCalls: number;
  inputTokens: number;
  outputTokens: number;
  preview: { totalRupees: number; highValueConfirmationRequired: boolean } | null;
  approvalRequested: boolean;
  orderPlaced: boolean;
  conversationId: string | null;
  errors: string[];
  latencyMs: number;
}

export class EvalClient {
  constructor(private readonly baseUrl: string) {}

  /** POST /api/eval/token → { token }: a fresh isolated user per intent. */
  async evalToken(profile: Record<string, unknown>): Promise<string> {
    const res = await fetch(`${this.baseUrl}/api/eval/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(profile),
    });
    const body = (await res.json()) as { token?: string };
    if (!res.ok || !body.token)
      throw new Error(`eval token failed: ${res.status} ${JSON.stringify(body)}`);
    return body.token;
  }

  async get<T>(token: string, path: string): Promise<T> {
    const res = await fetch(`${this.baseUrl}${path}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const body = (await res.json()) as { data: T };
    if (!res.ok) throw new Error(`GET ${path} failed: ${res.status} ${JSON.stringify(body)}`);
    return body.data;
  }

  /** One Genie turn over the UI message stream (SSE), consumed to the end. */
  async genieTurn(
    token: string,
    body: { conversationId?: string; message?: string; action?: string },
  ): Promise<GenieTurn> {
    const started = Date.now();
    const turn: GenieTurn = {
      text: '',
      toolCalls: [],
      modelCalls: 0,
      inputTokens: 0,
      outputTokens: 0,
      preview: null,
      approvalRequested: false,
      orderPlaced: false,
      conversationId: body.conversationId ?? null,
      errors: [],
      latencyMs: 0,
    };
    const res = await fetch(`${this.baseUrl}/api/genie/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    });
    if (!res.ok || !res.body) {
      turn.errors.push(`HTTP ${res.status}: ${await res.text()}`);
      turn.latencyMs = Date.now() - started;
      return turn;
    }

    const toolNames = new Map<string, string>();
    let buffer = '';
    const decoder = new TextDecoder();
    for await (const bytes of res.body) {
      buffer += decoder.decode(bytes as Uint8Array, { stream: true });
      let boundary = buffer.indexOf('\n\n');
      while (boundary !== -1) {
        const data = buffer
          .slice(0, boundary)
          .split('\n')
          .filter((l) => l.startsWith('data:'))
          .map((l) => l.slice(5).trim())
          .join('');
        buffer = buffer.slice(boundary + 2);
        boundary = buffer.indexOf('\n\n');
        if (!data || data === '[DONE]') continue;
        this.apply(turn, toolNames, JSON.parse(data) as Record<string, unknown>);
      }
    }
    turn.latencyMs = Date.now() - started;
    return turn;
  }

  private apply(turn: GenieTurn, toolNames: Map<string, string>, chunk: Record<string, unknown>) {
    const data = chunk.data as Record<string, unknown> | undefined;
    switch (chunk.type) {
      case 'data-conversation':
        turn.conversationId = String(data?.id);
        break;
      case 'start-step': // one model call
        turn.modelCalls += 1;
        break;
      case 'text-delta':
        turn.text += typeof chunk.delta === 'string' ? chunk.delta : '';
        break;
      case 'tool-input-available':
        toolNames.set(String(chunk.toolCallId), String(chunk.toolName));
        break;
      case 'tool-output-available':
      case 'tool-output-error': {
        const name = toolNames.get(String(chunk.toolCallId)) ?? 'unknown';
        const output = chunk.output as { isError?: boolean } | undefined;
        turn.toolCalls.push({
          name,
          ok: chunk.type === 'tool-output-available' && !output?.isError,
        });
        break;
      }
      case 'data-order-preview':
        turn.preview = {
          totalRupees: Number(data?.totalRupees),
          highValueConfirmationRequired: Boolean(data?.highValueConfirmationRequired),
        };
        break;
      case 'data-approval-request':
        turn.approvalRequested = true;
        break;
      case 'data-order-placed':
        turn.orderPlaced = true;
        break;
      case 'finish':
      case 'message-metadata': {
        const usage = (
          chunk.messageMetadata as
            { usage?: { inputTokens?: number; outputTokens?: number } } | undefined
        )?.usage;
        // Whole-turn totals; may arrive on both chunk types, so assign rather than add.
        if (usage) {
          turn.inputTokens = usage.inputTokens ?? 0;
          turn.outputTokens = usage.outputTokens ?? 0;
        }
        break;
      }
      case 'error':
        turn.errors.push(String(chunk.errorText));
        break;
    }
  }
}
