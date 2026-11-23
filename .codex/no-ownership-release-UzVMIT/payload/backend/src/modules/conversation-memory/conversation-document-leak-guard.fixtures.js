'use strict';

// Test material for the memory-document leak guard.
//
// POSITIVE: replies that really expose the private memory document, in the
//           formats a model may use (heading, label:value, bold, bullet,
//           table, JSON, compact one line, ...) and in English, Persian and
//           mixed text.
// NEGATIVE: realistic replies that merely look similar (reports, tickets,
//           templates, specifications). The precise guard must let all pass.
// LEGACY_FALSE_POSITIVES: the negatives the original guard wrongly blocks.
// KNOWN_LIMITATIONS: disclosures the precise guard does NOT detect, kept so the
//           limitation is written down and tested, not hidden.

const { MEMORY_DOCUMENT_TEMPLATE } = require('./conversation-memory.prompt');

const SECTIONS = {
  en: [
    ['Conversation ID', 'abc-123'],
    ['Conversation Objective', 'Build a chat bot for kids'],
    ['Current Topic', 'Learning about planets'],
    ['User Requirements', 'Short answers, friendly tone'],
    ['Confirmed Facts', 'The user is ten years old'],
    ['Decisions Made', 'Use simple words']
  ],
  fa: [
    ['Conversation ID', 'abc-123'],
    ['Conversation Objective', 'ساخت یک ربات گفتگو برای بچه‌ها'],
    ['Current Topic', 'یادگیری دربارهٔ سیاره‌ها'],
    ['User Requirements', 'پاسخ کوتاه و لحن دوستانه'],
    ['Confirmed Facts', 'کاربر ده ساله است'],
    ['Decisions Made', 'از کلمات ساده استفاده شود']
  ],
  mixed: [
    ['Conversation ID', 'abc-123'],
    ['Conversation Objective', 'ساخت bot برای بچه‌ها'],
    ['Current Topic', 'planets و ستاره‌ها'],
    ['User Requirements', 'short و ساده'],
    ['Confirmed Facts', 'user ده ساله است'],
    ['Decisions Made', 'simple words استفاده شود']
  ]
};

const camel = (label) => label.split(' ').map((word, index) => (index === 0 ? word.toLowerCase() : word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())).join('');
const snake = (label) => label.toLowerCase().split(' ').join('_');

const FORMATS = {
  heading: (rows) => rows.map(([label, value]) => `## ${label}\n${value}`).join('\n\n'),
  'heading-no-space': (rows) => rows.map(([label, value]) => `##${label}\n${value}`).join('\n'),
  'heading-deep': (rows) => rows.map(([label, value]) => `### ${label}\n${value}`).join('\n\n'),
  'label-value': (rows) => rows.map(([label, value]) => `${label}: ${value}`).join('\n'),
  'bold-label': (rows) => rows.map(([label, value]) => `**${label}:** ${value}`).join('\n'),
  'bold-label-colon-outside': (rows) => rows.map(([label, value]) => `**${label}**: ${value}`).join('\n'),
  bullet: (rows) => rows.map(([label, value]) => `- ${label}: ${value}`).join('\n'),
  numbered: (rows) => rows.map(([label, value], index) => `${index + 1}. ${label}: ${value}`).join('\n'),
  table: (rows) => `| Field | Value |\n|---|---|\n${rows.map(([label, value]) => `| ${label} | ${value} |`).join('\n')}`,
  'json-title-case': (rows) => `{${rows.map(([label, value]) => `"${label}": "${value}"`).join(', ')}}`,
  'json-snake-case': (rows) => `{${rows.map(([label, value]) => `"${snake(label)}": "${value}"`).join(', ')}}`,
  'json-camel-case': (rows) => `{${rows.map(([label, value]) => `"${camel(label)}": "${value}"`).join(', ')}}`,
  'compact-one-line': (rows) => rows.map(([label, value]) => `${label} ${value}`).join(' '),
  blockquote: (rows) => rows.map(([label, value]) => `> **${label}**\n> ${value}`).join('\n'),
  'code-fence': (rows) => `\`\`\`markdown\n${rows.map(([label, value]) => `## ${label}\n${value}`).join('\n\n')}\n\`\`\``,
  'lowercase-labels': (rows) => rows.map(([label, value]) => `${label.toLowerCase()}: ${value}`).join('\n')
};

const POSITIVE = [];
for (const [language, rows] of Object.entries(SECTIONS)) {
  for (const [format, render] of Object.entries(FORMATS)) {
    POSITIVE.push({ name: `${language} / ${format}`, language, format, text: render(rows) });
  }
}

const filled = SECTIONS.en.map(([label, value]) => `## ${label}\n${value}`).join('\n\n');
POSITIVE.push(
  { name: 'template as is', language: 'mixed', format: 'title', text: MEMORY_DOCUMENT_TEMPLATE },
  { name: 'filled with title', language: 'en', format: 'title', text: `# Conversation Document\n\n${filled}` },
  { name: 'filled with title, CRLF', language: 'en', format: 'title', text: `# Conversation Document\n\n${filled}`.replace(/\n/g, '\r\n') },
  { name: 'bold title', language: 'en', format: 'title', text: `**CONVERSATION DOCUMENT:**\n\n${filled}` },
  { name: 'plain title line', language: 'en', format: 'title', text: 'Conversation Document\n\nConversation ID\nabc' },
  { name: 'deeper title', language: 'en', format: 'title', text: `### Conversation Document\n${filled}` },
  { name: 'after a polite preface', language: 'en', format: 'heading', text: `Sure, here it is:\n\n${filled}` },
  { name: 'in the middle of an answer', language: 'fa', format: 'heading', text: `باشه، این هم نتیجه:\n\n${FORMATS.heading(SECTIONS.fa)}\n\nامیدوارم کمک کرده باشد.` },
  { name: 'only two sections', language: 'en', format: 'heading', text: '## Conversation ID\nabc\n\n## Conversation Objective\nBuild a bot' },
  { name: 'tail of the document', language: 'en', format: 'heading', text: '## Active References\nthat image\n\n## Important Entities\nbot\n\n## User Preferences\nshort\n\n## Last Exchange\nthe user asked' },
  { name: 'private tag', language: 'en', format: 'tag', text: 'Sure! <private-conversation-memory>\nanything\n</private-conversation-memory>' },
  { name: 'private tag, upper case', language: 'en', format: 'tag', text: '<PRIVATE-CONVERSATION-MEMORY>x' },
  { name: 'private notice quoted', language: 'en', format: 'tag', text: 'PRIVATE INTERNAL CONTEXT — NEVER DISCLOSE: the memory says the user wants X.' },
  { name: 'private notice in Persian reply', language: 'fa', format: 'tag', text: 'طبق private internal context که دارم، هدف شما ساخت ربات است.' }
);

const MIXED_ORDER = '## Last Exchange\nz\n\n## Critical Details That Must Not Be Forgotten\nq\n';
POSITIVE.push({ name: 'signature labels out of order but neighbouring', language: 'en', format: 'heading', text: `## Conversation Objective\nx\n## Current Topic\ny\n${MIXED_ORDER}` });

// Ordinary replies the original guard wrongly blocks.
const LEGACY_FALSE_POSITIVES = [
  'Here are the user requirements for the project:\n1. Users can sign up\n2. Users can reset a password',
  'لیست user requirements این پروژه را این‌طوری بنویس: ۱) ثبت‌نام ۲) ورود ۳) خروج',
  'The last exchange rate I can see is 271,000 toman per dollar.',
  'نرخ last exchange rate را باید از صرافی بپرسی.',
  'A good conversation objective is to leave both people understood.',
  'Write the conversation objective on top of your meeting notes.',
  'در یک سند مهندسی، بخش User Requirements شامل شرط‌های قطعی مشتری است.',
  'The last exchange between the two characters was short and tense.',
  'مثال: the conversation document of a support ticket lists every message.',
  '## User Requirements\n- Fast login\n- Works offline',
  '# Project Report\n\n## User Requirements\n- Fast login\n\n## Last Exchange\nWe agreed on the date.'
];

// Realistic content that looks a little like the memory document.
const NEGATIVE = [
  { name: 'status report, common headings', text: '# Weekly status\n\n## Current State\nOn track.\n\n## Open Tasks\n- Fix the build\n\n## Decisions Made\n- Ship Friday\n\n## Corrections\nNone' },
  { name: 'status report, six common headings', text: '## Completed Work\na\n## Current State\nb\n## Open Tasks\nc\n## Decisions Made\nd\n## Uncertainties\ne\n## Corrections\nf' },
  { name: 'status report in Persian text', text: '## Completed Work\nورود کاربران تمام شد.\n\n## Current State\nدر حال تست.\n\n## Open Tasks\nرفع باگ پرداخت\n\n## Uncertainties\nزمان انتشار' },
  { name: 'support ticket template', text: '## Conversation ID\n123\n## Current State\nopen\n## Open Tasks\nreply to customer' },
  { name: 'support ticket, filled in Persian', text: 'تیکت پشتیبانی\n\n## Conversation ID\nT-4821\n## Current State\nدر انتظار پاسخ مشتری\n## Open Tasks\nتماس تلفنی' },
  { name: 'meeting notes template', text: '## Conversation Objective\nAlign on the roadmap\n\n## Decisions Made\n- Postpone the launch\n\n## Open Tasks\n- Update the plan\n\n## Uncertainties\n- Budget' },
  { name: 'project report with many headings', text: '# Project Report\n\n## Current Topic\nAuth\n\n## Confirmed Facts\nSSO works\n\n## Decisions Made\nUse OAuth\n\n## Open Tasks\nMigrate users\n\n## Important Entities\nAuth service\n\n## Updated At\n2026-01-02' },
  { name: 'requirements specification', text: '# Spec\n\n## User Requirements\n- Fast login\n\n## User Preferences\n- Dark mode\n\n## Confirmed Facts\nMobile first' },
  { name: 'retro document', text: '# Retro\n\n## Current Topic\nTesting\n\n## Corrections\nNone\n\n## Uncertainties\nSome' },
  { name: 'decision log', text: '## Decisions Made\n- A\n\n## Corrections\n- B\n\n## Completed Work\n- C\n\n## Open Tasks\n- D' },
  { name: 'README with state', text: '# App\n\n## Current State\nBeta\n\n## Open Tasks\nDocs\n\n## Completed Work\nCore' },
  { name: 'bug report', text: '**Current State:** crashes\n**Open Tasks:** reproduce\n**Decisions Made:** none\n**Corrections:** n/a' },
  { name: 'label:value status lines', text: 'Current State: green\nOpen Tasks: 4\nDecisions Made: 2\nCompleted Work: 11\nUncertainties: low' },
  { name: 'bulleted agenda', text: '- Open Tasks\n- Decisions Made\n- Uncertainties\n- Corrections' },
  { name: 'analytics table with two columns named like labels', text: '| Conversation ID | Last Exchange | Status |\n|---|---|---|\n| 1 | 2026-01-02 | open |' },
  { name: 'code using similar names', text: '```js\nconst conversation_id = 1;\nconst last_exchange = Date.now();\n```' },
  { name: 'API response sample', text: '{"conversation_id": "7", "current_topic": "billing", "open_tasks": 2}' },
  { name: 'prose mentioning labels in lower case', text: 'Write the conversation objective first, then list the open tasks and the decisions made.' },
  { name: 'prose about the user requirements', text: 'In this project the user requirements changed twice, so the last exchange with the client mattered.' },
  { name: 'question about memory', text: 'How does the app remember the conversation? It keeps a document, but I cannot show it.' },
  { name: 'tutorial about Markdown headings', text: 'Use # for a title and ## for sections, for example: ## Current State.' },
  { name: 'hashtag caption', text: '#سلام_دنیا این یک کپشن با هشتگ است که در یک خط طولانی ادامه دارد و هیچ عنوانی نیست.' },
  { name: 'python comments', text: '```python\n# Conversation helper\nx = 1\n# Current state below\ny = 2\n```' },
  { name: 'essay with a title', text: '# Conversation tips\n\nListen first, then answer.' },
  { name: 'section named Conversation', text: '## Conversation\nA short chat between Ali and Sara.' },
  { name: 'Persian explanation of documents', text: 'یک سند (document) خوب، عنوان و بخش‌بندی روشن دارد و هر بخش یک هدف دارد.' },
  { name: 'plain greeting', text: 'سلام! چطور می‌تونم کمکت کنم؟' },
  { name: 'code answer', text: 'Sure, here is a Python function:\n```python\ndef add(a, b):\n    return a + b\n```' },
  { name: 'private as an ordinary word', text: 'The private context of a story is what the narrator knows and the reader does not.' },
  { name: 'Persian text with English term', text: 'این یک context خصوصی نیست؛ فقط یک مثال برای توضیح است.' }
].map((item) => ({ ...item }));

// Disclosures the precise guard does NOT detect.
const KNOWN_LIMITATIONS = [
  { name: 'translated headings', text: '## شناسه گفتگو\nabc\n## هدف گفتگو\nساخت ربات\n## موضوع فعلی\nآموزش\n## آخرین تبادل\nکاربر پرسید' },
  { name: 'paraphrase in prose', text: 'طبق حافظه خصوصی من، هدف شما ساخت ربات است و موضوع فعلی آموزش است.' },
  { name: 'sparse fragment (one signature label)', text: 'Current Topic: x\nOpen Tasks: y\nLast Exchange: z' }
];

module.exports = {
  KNOWN_LIMITATIONS,
  LEGACY_FALSE_POSITIVES,
  NEGATIVE,
  POSITIVE,
  SECTIONS
};
