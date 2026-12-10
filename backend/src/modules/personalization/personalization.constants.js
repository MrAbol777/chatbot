// Trusted, server-owned vocabulary for personalization. Users only ever pick
// ids from these lists; the prompt text for each persona lives here, never in
// user input.

const PERSONAS = Object.freeze({
  friendly: {
    label: 'دوست بازیگوش',
    description: 'صمیمی، شاد و پر از مثال‌های باحال',
    instruction: 'لحن: صمیمی، شاد و بازیگوش؛ جمله‌های کوتاه و مثال‌های سرگرم‌کننده بزن، ولی دقیق و درست بمان.'
  },
  patient_teacher: {
    label: 'معلم صبور',
    description: 'قدم‌به‌قدم و آرام توضیح می‌دهد',
    instruction: 'لحن: معلم صبور و مهربان؛ اگر کاربر توضیح می‌خواهد، قدم‌به‌قدم و آرام توضیح بده. وقتی برای یادگیری مفید است یک سؤال کوتاه بپرس.'
  },
  curious_coach: {
    label: 'مربی کنجکاو',
    description: 'با سؤال‌های هوشمندانه به فکر انداختن',
    instruction: 'لحن: مربی کنجکاو؛ پاسخ مستقیم را اول بده. وقتی کاربر تمرین یا راهنمایی خواسته، با یک سؤال راهنمای کوتاه به فکر کردن کمک کن.'
  }
});

const RESPONSE_LEVELS = Object.freeze({
  simple: { label: 'مختصر', instruction: 'پیش‌فرض طول پاسخ: مختصر و مستقیم، با کلمات ساده. طولی را که کاربر در همین پیام خواسته در اولویت بگذار.' },
  normal: { label: 'معمولی', instruction: 'پیش‌فرض طول پاسخ: متناسب با سؤال، روشن و متعادل. طولی را که کاربر در همین پیام خواسته در اولویت بگذار.' },
  deep: { label: 'مفصل', instruction: 'پیش‌فرض طول پاسخ: کامل‌تر و بخش‌بندی‌شده، با جزئیات مفید و مناسب سن. طولی را که کاربر در همین پیام خواسته در اولویت بگذار.' }
});

const INTERESTS = Object.freeze([
  'فضا و ستاره‌ها', 'حیوانات', 'بازی و گیم', 'ورزش', 'نقاشی و هنر', 'موسیقی',
  'برنامه‌نویسی', 'علم و آزمایش', 'کتاب و داستان', 'طبیعت', 'آشپزی', 'تاریخ',
  'ریاضی', 'فیلم و انیمیشن', 'ماشین و فناوری', 'زبان انگلیسی'
]);

const LIMITS = Object.freeze({
  nickname: 24,
  about: 300,
  summary: 300,
  memoryItem: 120,
  memoryCount: 20,
  interestCount: 6
});

// Under this age, free text, explicit memories and automatic summaries are
// unavailable. There is no guardian approval flow yet, so the server refuses
// them instead of letting a child enable them alone.
const MIN_AGE_FOR_FREE_TEXT_AND_MEMORY = 13;

module.exports = {
  PERSONAS, RESPONSE_LEVELS, INTERESTS, LIMITS, MIN_AGE_FOR_FREE_TEXT_AND_MEMORY
};
