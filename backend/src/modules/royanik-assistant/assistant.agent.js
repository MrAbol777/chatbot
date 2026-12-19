'use strict';

const { TOOL_NAMES } = require('../royanik-integration/royanik.tools');

// The assistant's tool-calling loop.
//
// Each round the model either answers or asks for tools. Tool results go back
// as `tool` messages. Limits keep one question from running away: a cap on
// rounds, on tool calls per round and in total, and a guard against reading
// the same thing again and again. When the budget is spent the model is asked
// for a final answer without tools.

const MAX_CALLS_PER_ROUND = 3;
const MAX_CALLS_TOTAL = 8;
const MAX_REPEAT_SAME_CALL = 2;
const MAX_TOOL_RESULT_CHARS = 24_000;

const safeParse = (text) => {
  if (!text || !String(text).trim()) return {};
  try {
    const value = JSON.parse(text);
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  } catch (_error) {
    return null;
  }
};

// Keeps a tool result inside the model's budget. Large sections are replaced
// by a short note in a fixed order, so the code and the error survive longest.
function fitToolResult(result, maxChars = MAX_TOOL_RESULT_CHARS) {
  let text = JSON.stringify(result);
  if (text.length <= maxChars) return text;
  if (result?.ok && result.content && typeof result.content === 'object') {
    const content = { ...result.content };
    const droppable = [
      ['circuit'],
      ['blocks'],
      ['code', 'files'],
      ['code', 'textDraftBackup'],
      ['code', 'textDraft'],
      ['serial']
    ];
    for (const path of droppable) {
      const [head, tail] = path;
      if (tail) {
        if (content[head] && typeof content[head] === 'object' && tail in content[head]) {
          content[head] = { ...content[head], [tail]: '[omitted: too large]' };
        }
      } else if (head in content) {
        content[head] = '[omitted: too large]';
      }
      text = JSON.stringify({ ...result, content, truncated: true });
      if (text.length <= maxChars) return text;
    }
  }
  return JSON.stringify({ ok: result?.ok === true, truncated: true, preview: text.slice(0, maxChars - 200) });
}

async function runAssistant({
  model,
  systemPrompt,
  history,
  toolset,
  callModel,
  maxRounds = 4,
  emit = () => {},
  signal
}) {
  const messages = [{ role: 'system', content: systemPrompt }, ...history];
  const usage = { promptTokens: 0, completionTokens: 0, totalTokens: 0 };
  const seen = new Map();
  let totalCalls = 0;
  let finalText = '';

  const addUsage = (value) => {
    if (!value) return;
    usage.promptTokens += Number(value.prompt_tokens) || 0;
    usage.completionTokens += Number(value.completion_tokens) || 0;
    usage.totalTokens += Number(value.total_tokens) || 0;
  };

  for (let round = 1; round <= maxRounds + 1; round += 1) {
    if (signal?.aborted) throw Object.assign(new Error('ASSISTANT_ABORTED'), { code: 'ASSISTANT_ABORTED' });
    // The extra round is the forced answer once the tool budget is gone.
    const forceAnswer = round === maxRounds + 1 || totalCalls >= MAX_CALLS_TOTAL;
    const reply = await callModel({
      model,
      messages,
      tools: forceAnswer ? [] : toolset.definitions,
      signal,
      onText: (text) => emit({ type: 'delta', text })
    });
    addUsage(reply.usage);
    finalText = reply.text;

    if (!reply.toolCalls.length || forceAnswer) break;
    // Text spoken before a tool call stays visible; keep it apart from the next part.
    if (reply.text) emit({ type: 'delta', text: '\n\n' });

    messages.push({
      role: 'assistant',
      content: reply.text || null,
      tool_calls: reply.toolCalls.map((item) => ({
        id: item.id,
        type: 'function',
        function: { name: item.name, arguments: item.arguments || '{}' }
      }))
    });

    let index = 0;
    for (const item of reply.toolCalls) {
      index += 1;
      let content;
      if (index > MAX_CALLS_PER_ROUND || totalCalls >= MAX_CALLS_TOTAL) {
        content = JSON.stringify({ ok: false, error: { code: 'TOO_MANY_CALLS', retryable: false, hint: 'Too many tool calls in one turn. Answer with what you already have.' } });
      } else {
        const args = safeParse(item.arguments);
        const signature = `${item.name}:${JSON.stringify(args)}`;
        const times = (seen.get(signature) || 0) + 1;
        seen.set(signature, times);
        totalCalls += 1;
        const label = TOOL_NAMES[item.name] || item.name;
        if (args === null) {
          content = JSON.stringify({ ok: false, error: { code: 'INVALID_REQUEST', retryable: false, hint: 'Tool arguments must be a JSON object.' } });
        } else if (times > MAX_REPEAT_SAME_CALL) {
          content = JSON.stringify({ ok: false, error: { code: 'REPEATED_CALL', retryable: false, hint: 'You already read this. Use the earlier result.' } });
        } else {
          emit({ type: 'tool_start', id: item.id, tool: label });
          let outcome;
          try {
            outcome = await toolset.execute(item.name, args);
          } catch (_error) {
            outcome = { ok: false, error: { code: 'TOOL_FAILED', retryable: false, hint: 'The tool failed unexpectedly.' } };
          }
          emit({ type: 'tool_end', id: item.id, tool: label, ok: outcome.ok === true, code: outcome.ok ? null : outcome.error?.code || null });
          content = fitToolResult(outcome);
        }
      }
      messages.push({ role: 'tool', tool_call_id: item.id, content });
    }
  }

  return { text: finalText, usage, toolCalls: totalCalls };
}

module.exports = { runAssistant, fitToolResult, MAX_TOOL_RESULT_CHARS, MAX_CALLS_PER_ROUND, MAX_CALLS_TOTAL };
