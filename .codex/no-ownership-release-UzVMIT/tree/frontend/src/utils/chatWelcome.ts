export const CHAT_WELCOME_STORAGE_KEY = 'danoa_chat_welcome_last';

export interface WelcomeMessage {
  id: string;
  text: string;
  ending: '' | '؟';
}

export function getWelcomeMessages(now: Date): WelcomeMessage[] {
  // Date#getHours uses the user's device timezone, not the server's timezone.
  const hour = now.getHours();
  const period = hour >= 5 && hour < 12 ? 'morning'
    : hour >= 12 && hour < 17 ? 'afternoon'
      : hour >= 17 && hour < 21 ? 'evening' : 'night';
  const greetings = {
    morning: 'صبحت بخیر',
    afternoon: 'روزت بخیر',
    evening: 'عصرت بخیر',
    night: 'شبت بخیر'
  };

  return [
    { id: `greeting-${period}`, text: greetings[period], ending: '' },
    { id: 'on-your-mind', text: 'امروز چی توی ذهنته', ending: '؟' },
    { id: 'where-to-start', text: 'از کجا شروع کنیم', ending: '؟' },
    { id: 'work-together', text: 'امروز روی چی کار کنیم', ending: '؟' }
  ];
}

export function pickWelcomeMessage(now: Date, previousId: string | null, random = Math.random): WelcomeMessage {
  const choices = getWelcomeMessages(now).filter(message => message.id !== previousId);
  return choices[Math.floor(random() * choices.length)];
}

export function getWelcomeName(name?: string | null): string {
  // Keep the profile's spelling and isolate its direction in the component.
  return name?.trim().split(/\s+/)[0] || '';
}
