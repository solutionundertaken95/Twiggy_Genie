/**
 * Splits a Server-Sent Events text stream into the JSON payloads of its `data:` lines.
 * The server (AI SDK `pipeUIMessageStreamToResponse`) sends one JSON chunk per event and
 * ends with `data: [DONE]`. Events can arrive split across network packets, so we buffer
 * until a blank line closes the event.
 */
export function sseJsonStream(): TransformStream<string, unknown> {
  let buffer = '';

  const flushEvent = (event: string, controller: TransformStreamDefaultController<unknown>) => {
    const data = event
      .split('\n')
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trimStart())
      .join('\n');
    if (data === '' || data === '[DONE]') return;
    try {
      controller.enqueue(JSON.parse(data));
    } catch {
      // A malformed event is skipped rather than breaking the whole reply.
    }
  };

  return new TransformStream<string, unknown>({
    transform(text, controller) {
      buffer += text.replace(/\r\n/g, '\n');
      let boundary = buffer.indexOf('\n\n');
      while (boundary !== -1) {
        flushEvent(buffer.slice(0, boundary), controller);
        buffer = buffer.slice(boundary + 2);
        boundary = buffer.indexOf('\n\n');
      }
    },
    flush(controller) {
      if (buffer.trim() !== '') flushEvent(buffer, controller);
    },
  });
}
