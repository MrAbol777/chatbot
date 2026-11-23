const test = require('node:test');
const assert = require('node:assert/strict');
const { consumeSseResponse, streamGeminiContent } = require('./provider-stream');
const { runWithUsageMeter } = require('./usage-meter');

const sseResponse = (events, { close = true } = {}) => new Response(new ReadableStream({
  start(controller) {
    for (const event of events) controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(event)}\n\n`));
    if (close) controller.close();
  },
  cancel() {}
}), { status: 200, headers: { 'content-type': 'text/event-stream' } });

test('a completed Gemini stream meters the provider-reported usage', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => sseResponse([
    { candidates: [{ content: { parts: [{ text: 'سلام' }] } }] },
    { candidates: [{ content: { parts: [{ text: '!' }] } }], usageMetadata: { promptTokenCount: 40, candidatesTokenCount: 3, thoughtsTokenCount: 12 } }
  ]));
  const entries = await runWithUsageMeter(async (meter) => {
    await streamGeminiContent({
      endpoint: 'https://api.metisai.ir/v1beta/models/gemini-2.5-flash:streamGenerateContent',
      apiKey: 'test',
      payload: { contents: [{ parts: [{ text: 'hello' }] }] },
      onDelta: () => {}
    });
    return meter.snapshot();
  });
  assert.deepEqual(entries, [{
    model: 'gemini-2.5-flash', source: 'stream', inputTokens: 40, outputTokens: 15, thinkingTokens: 12, estimated: false
  }]);
});

test('a cancelled Gemini stream still meters an estimate of what was generated', async (t) => {
  const abortController = new AbortController();
  t.mock.method(globalThis, 'fetch', async () => sseResponse([
    { candidates: [{ content: { parts: [{ text: 'abcdef' }] } }] }
  ], { close: false }));
  const entries = await runWithUsageMeter(async (meter) => {
    await assert.rejects(streamGeminiContent({
      endpoint: 'https://api.metisai.ir/v1beta/models/gemini-2.5-flash:streamGenerateContent',
      apiKey: 'test',
      payload: { contents: [{ parts: [{ text: 'abcdefghi' }] }] },
      signal: abortController.signal,
      onDelta: () => abortController.abort()
    }), (error) => error?.code === 'PROVIDER_REQUEST_ABORTED');
    return meter.snapshot();
  });
  assert.deepEqual(entries, [{
    model: 'gemini-2.5-flash', source: 'stream', inputTokens: 3, outputTokens: 2, thinkingTokens: 0, estimated: true
  }]);
});

test('consumeSseResponse preserves Persian UTF-8 split across byte boundaries', async () => {
  const source = 'data: {"text":"سلام دنیا 🌟"}\n\ndata: [DONE]\n\n';
  const bytes = new TextEncoder().encode(source);
  const chunks = [];
  for (let index = 0; index < bytes.length; index += 3) chunks.push(bytes.slice(index, index + 3));
  const response = new Response(new ReadableStream({
    start(controller) {
      chunks.forEach((chunk) => controller.enqueue(chunk));
      controller.close();
    }
  }), { status: 200, headers: { 'content-type': 'text/event-stream' } });
  const events = [];
  await consumeSseResponse(response, (data) => events.push(data));
  assert.deepEqual(events, ['{"text":"سلام دنیا 🌟"}', '[DONE]']);
});

test('consumeSseResponse stops when AbortSignal is aborted', async () => {
  const abortController = new AbortController();
  const response = new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode('data: {"text":"شروع"}\n\n'));
    },
    cancel() {}
  }), { status: 200 });
  await assert.rejects(
    consumeSseResponse(response, () => abortController.abort(), abortController.signal),
    (error) => error?.code === 'PROVIDER_REQUEST_ABORTED'
  );
});
