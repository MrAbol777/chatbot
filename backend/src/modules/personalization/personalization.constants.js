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
    instruction: 'لحن: معلم صبور و مهربان؛ مطلب را قدم‌به‌قدم توضیح بده، در پایان یک سؤال کوتاه برای سنجش درک بپرس و هرگز عجله نکن.'
  },
  curious_coach: {
    label: 'مربی کنجکاو',
    description: 'با سؤال‌های هوشمندانه به فکر انداختن',
    instruction: 'لحن: مربی کنجکاو؛ به‌جای جواب‌دادنِ کامل از همان ابتدا، با یک یا دو سؤال راهنما کاربر را به فکر وادار کن، سپس جواب را کامل کن.'
  }
});

const RESPONSE_LEVELS = Object.freeze({
  simple: { label: 'ساده', instruction: 'سطح توضیح: خیلی ساده، با کلمات روزمره و مثال‌های ملموس.' },
  normal: { label: 'معمولی', instruction: 'سطح توضیح: متعادل و روشن.' },
  deep: { label: 'عمیق', instruction: 'سطح توضیح: کامل‌تر و با جزئیات بیشتر، ولی همچنان مناسب سن کاربر.' }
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
