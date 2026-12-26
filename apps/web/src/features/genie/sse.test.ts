import { describe, expect, it } from 'vitest';
import { sseJsonStream } from './sse';

async function parse(pieces: string[]): Promise<unknown[]> {
  const source = new ReadableStream<string>({
    start(controller) {
      pieces.forEach((piece) => controller.enqueue(piece));
      controller.close();
    },
  });
  const out: unknown[] = [];
  const reader = source.pipeThrough(sseJsonStream()).getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return out;
    out.push(value);
  }
}

describe('sseJsonStream', () => {
  it('parses complete events and ignores the [DONE] marker', async () => {
    const result = await parse([
      'data: {"type":"start"}\n\n',
      'data: {"type":"text-delta","delta":"Hi"}\n\n',
      'data: [DONE]\n\n',
    ]);
    expect(result).toEqual([{ type: 'start' }, { type: 'text-delta', delta: 'Hi' }]);
  });

  it('reassembles events that arrive split across packets', async () => {
    const result = await parse(['data: {"type":"te', 'xt-end","id":"1"}\n', '\ndata: {"a":1}']);
    expect(result).toEqual([{ type: 'text-end', id: '1' }, { a: 1 }]);
  });

  it('skips keep-alive comments and malformed JSON', async () => {
    const result = await parse([': ping\n\n', 'data: {oops\n\n', 'data: {"ok":true}\n\n']);
    expect(result).toEqual([{ ok: true }]);
  });
});
