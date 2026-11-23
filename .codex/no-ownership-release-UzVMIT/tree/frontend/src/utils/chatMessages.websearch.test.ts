import { describe, expect, it } from 'vitest';
import { normalizeConversationFromServer } from './chatMessages';

describe('a searched answer coming back from the server', () => {
  const load = (messages: unknown[]) => normalizeConversationFromServer({
    conversation_id: 'c1',
    messages: messages as never
  });

  it('keeps its sources, so a reload or sync does not lose them', () => {
    const conversation = load([
      { role: 'user', content: 'دلار چنده؟', timestamp: '2026-10-30T10:00:00Z' },
      {
        role: 'assistant',
        content: 'حدود ۲۷۱ هزار تومان',
        timestamp: '2026-10-30T10:00:05Z',
        webSearch: { level: 'medium', queries: ['قیمت دلار'], sources: [{ title: 'alanchand.com', url: 'https://alanchand.com/' }] }
      }
    ]);
    const assistant = conversation.messages.find((message) => message.role === 'assistant');
    expect(assistant?.webSearch).toEqual({
      level: 'medium',
      queries: ['قیمت دلار'],
      sources: [{ title: 'alanchand.com', url: 'https://alanchand.com/' }]
    });
  });

  it('drops unsafe links and a record on a user message', () => {
    const conversation = load([
      { role: 'user', content: 'سلام', timestamp: '2026-10-30T10:00:00Z', webSearch: { level: 'low', queries: [], sources: [] } },
      {
        role: 'assistant',
        content: 'سلام!',
        timestamp: '2026-10-30T10:00:05Z',
        webSearch: { level: 'low', queries: [], sources: [{ title: 'x', url: 'javascript:alert(1)' }] }
      }
    ]);
    expect(conversation.messages[0].webSearch).toBeUndefined();
    expect(conversation.messages[1].webSearch).toEqual({ level: 'low', queries: [], sources: [] });
  });
});
