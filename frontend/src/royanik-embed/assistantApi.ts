// Client for the Royanik assistant API (see backend/docs/royanik-assistant.md).
// Credentials are an explicit Bearer session token; no cookies are involved.

export type ChatTurn = { role: 'user' | 'assistant'; content: string };

export type Allowance = { dailyLimit: number; remaining: number };

export type ToolName = 'project.read' | 'lesson.read' | 'simulation.result';

export type AssistantEvent =
  | { type: 'status'; phase: string }
  | { type: 'delta'; text: string }
  | { type: 'tool_start'; id: string; tool: string }
  | { type: 'tool_end'; id: string; tool: string; ok: boolean; code: string | null }
  | { type: 'done'; usage: unknown; toolCalls: number; limits: Allowance }
  | { type: 'error'; code: string; message: string };

export class AssistantApiError extends Error {
  readonly code: string;
  readonly status: number;
  readonly limits: Allowance | null;
  constructor(code: string, status: number, message = code, limits: Allowance | null = null) {
    super(message);
    this.name = 'AssistantApiError';
    this.code = code;
    this.status = status;
    this.limits = limits;
  }
}

// What the student reads for each failure. Codes never reach the screen.
const MESSAGES: Record<string, string> = {
  TOKEN_EXPIRED: 'زمان این نشست تمام شد. دستیار را دوباره از رویانیک باز کن.',
  TOKEN_INVALID: 'این نشست معتبر نیست. دستیار را دوباره از رویانیک باز کن.',
  DAILY_LIMIT_REACHED: 'سهمیهٔ امروزت تمام شد. فردا دوباره می‌توانی بپرسی.',
  CHAT_IN_PROGRESS: 'صبر کن تا جواب قبلی تمام شود.',
  RATE_LIMITED: 'کمی آهسته‌تر. چند لحظه صبر کن و دوباره بفرست.',
  ASSISTANT_DISABLED: 'دستیار فعلاً خاموش است.',
  ASSISTANT_UNAVAILABLE: 'دستیار الان در دسترس نیست. کمی بعد دوباره امتحان کن. این پیام از سهمیه‌ات کم نشد.',
  INVALID_REQUEST: 'این پیام قابل ارسال نیست. کوتاه‌ترش کن.',
  NETWORK: 'اتصال برقرار نشد. اینترنتت را بررسی کن و دوباره بفرست.'
};

export const messageForCode = (code: string): string => MESSAGES[code] ?? MESSAGES.ASSISTANT_UNAVAILABLE;

export const isSessionCode = (code: string) => code === 'TOKEN_EXPIRED' || code === 'TOKEN_INVALID';

const readError = async (response: Response): Promise<AssistantApiError> => {
  let code = 'ASSISTANT_UNAVAILABLE';
  let limits: Allowance | null = null;
  try {
    const body = await response.json();
    if (typeof body?.error?.code === 'string') code = body.error.code;
    if (body?.error?.limits) limits = body.error.limits;
  } catch {
    // keep the default code
  }
  return new AssistantApiError(code, response.status, messageForCode(code), limits);
};

// Splits a server-sent-event byte stream into typed events.
export async function* parseEvents(body: ReadableStream<Uint8Array>): AsyncGenerator<AssistantEvent> {
  const reader = body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      buffer += decoder.decode(value ?? new Uint8Array(), { stream: !done });
      const blocks = buffer.split(/\r?\n\r?\n/);
      buffer = blocks.pop() ?? '';
      for (const block of blocks) {
        const event = parseBlock(block);
        if (event) yield event;
      }
      if (done) break;
    }
    const tail = parseBlock(buffer);
    if (tail) yield tail;
  } finally {
    reader.releaseLock();
  }
}

function parseBlock(block: string): AssistantEvent | null {
  let type = '';
  const data: string[] = [];
  for (const line of block.split(/\r?\n/)) {
    if (line.startsWith(':')) continue; // keep-alive comment
    if (line.startsWith('event:')) type = line.slice(6).trim();
    else if (line.startsWith('data:')) data.push(line.slice(5).trimStart());
  }
  if (!type || data.length === 0) return null;
  try {
    return { type, ...JSON.parse(data.join('\n')) } as AssistantEvent;
  } catch {
    return null;
  }
}

const authHeaders = (token: string) => ({ Authorization: `Bearer ${token}` });

export async function fetchAllowance(token: string, signal?: AbortSignal): Promise<{ expiresAt: string; limits: Allowance }> {
  let response: Response;
  try {
    response = await fetch('/api/royanik/assistant/session', { headers: authHeaders(token), cache: 'no-store', signal });
  } catch (error) {
    if ((error as Error)?.name === 'AbortError') throw error;
    throw new AssistantApiError('NETWORK', 0, messageForCode('NETWORK'));
  }
  if (!response.ok) throw await readError(response);
  return response.json();
}

// Streams one answer. Resolves when the stream ends; rejects with
// AssistantApiError for a refused request or a broken connection.
export async function streamChat(
  token: string,
  messages: ChatTurn[],
  onEvent: (event: AssistantEvent) => void,
  signal?: AbortSignal
): Promise<void> {
  let response: Response;
  try {
    response = await fetch('/api/royanik/assistant/chat', {
      method: 'POST',
      headers: { ...authHeaders(token), 'Content-Type': 'application/json', Accept: 'text/event-stream' },
      body: JSON.stringify({ messages }),
      cache: 'no-store',
      signal
    });
  } catch (error) {
    if ((error as Error)?.name === 'AbortError') throw error;
    throw new AssistantApiError('NETWORK', 0, messageForCode('NETWORK'));
  }
  if (!response.ok) throw await readError(response);
  if (!response.body) throw new AssistantApiError('ASSISTANT_UNAVAILABLE', 502, messageForCode('ASSISTANT_UNAVAILABLE'));
  try {
    for await (const event of parseEvents(response.body)) onEvent(event);
  } catch (error) {
    if ((error as Error)?.name === 'AbortError') throw error;
    throw new AssistantApiError('NETWORK', 0, messageForCode('NETWORK'));
  }
}
