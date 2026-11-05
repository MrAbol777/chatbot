import { FieldGroup, TextAreaField, TextField } from '../../design-system/components';

type WebSearchSettingsCardProps = {
  settings: Record<string, any>;
  canEdit: boolean;
  onChange: (key: string, value: any) => void;
};

const PROVIDER_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'searxng_then_gemini', label: 'SearXNG، و در صورت خطا Gemini Search (پیشنهادی)' },
  { value: 'searxng', label: 'فقط SearXNG' },
  { value: 'gemini_grounding', label: 'فقط Gemini Search (Google)' }
];

const LEVELS: Array<{ id: 'low' | 'medium' | 'high'; label: string; pages: number; queries: number; chars: number; tokens: number; thinking: number }> = [
  { id: 'low', label: 'سریع', pages: 0, queries: 1, chars: 4000, tokens: 1536, thinking: 0 },
  { id: 'medium', label: 'متوسط', pages: 3, queries: 2, chars: 8000, tokens: 2048, thinking: 512 },
  { id: 'high', label: 'عمیق', pages: 5, queries: 3, chars: 16000, tokens: 4096, thinking: 4096 }
];

const KEY = 'ai.web_search.';

export default function WebSearchSettingsCard({ settings, canEdit, onChange }: WebSearchSettingsCardProps) {
  const text = (key: string, fallback: string) => String(settings[`${KEY}${key}`] ?? fallback);
  const provider = text('provider', 'searxng_then_gemini');
  const usesSearxng = provider !== 'gemini_grounding';
  const usesGemini = provider !== 'searxng';

  const numberField = (key: string, label: string, fallback: number) => (
    <TextField
      key={key}
      label={label}
      type="number"
      value={text(key, String(fallback))}
      onChange={(e) => onChange(`${KEY}${key}`, Number(e.target.value))}
      disabled={!canEdit}
    />
  );

  return (
    <div className="admin-card-box" data-testid="web-search-settings">
      <h4>جستجوی وب در چت</h4>
      <p className="admin-note">
        قیمت هر سطح جستجو در بخش قیمت‌گذاری نوآ تعیین می‌شود. اینجا فقط ارائه‌دهنده و محدودیت‌ها تنظیم می‌شوند.
        نتایج SearXNG همراه سؤال و پرامپت سیستم به مدل چت داده می‌شود، نه به مدل جستجوی Gemini.
      </p>

      <FieldGroup direction="row">
        <label className="admin-select-field">
          <span>جستجوی عمیق در چت</span>
          <select
            value={String(Boolean(settings[`${KEY}enabled`] ?? true))}
            onChange={(e) => onChange(`${KEY}enabled`, e.target.value === 'true')}
            disabled={!canEdit}
          >
            <option value="true">فعال</option>
            <option value="false">غیرفعال</option>
          </select>
        </label>
        <label className="admin-select-field">
          <span>ارائه‌دهندهٔ جستجو</span>
          <select value={provider} onChange={(e) => onChange(`${KEY}provider`, e.target.value)} disabled={!canEdit}>
            {PROVIDER_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>{option.label}</option>
            ))}
          </select>
        </label>
      </FieldGroup>

      {usesSearxng ? (
        <>
          <h5 style={{ margin: '16px 0 8px' }}>SearXNG و خواندن صفحه‌ها</h5>
          <FieldGroup direction="row">
            <TextField
              label="آدرس داخلی SearXNG"
              value={text('searxng.url', 'http://searxng:8080')}
              onChange={(e) => onChange(`${KEY}searxng.url`, e.target.value)}
              disabled={!canEdit}
            />
            {numberField('searxng.timeout_ms', 'Timeout هر درخواست (ms)', 6000)}
            {numberField('searxng.retries', usesGemini ? 'تلاش مجدد پیش از رفتن به Gemini' : 'تعداد تلاش مجدد', 2)}
          </FieldGroup>
          <FieldGroup direction="row">
            <TextField
              label="کلمهٔ منطقه برای قیمت و اخبار (خالی = بدون افزودن)"
              value={text('region_hint', 'ایران')}
              onChange={(e) => onChange(`${KEY}region_hint`, e.target.value)}
              disabled={!canEdit}
            />
            {numberField('cache_ttl_s', 'مدت کش نتایج (ثانیه، ۰ = بدون کش)', 300)}
            <TextField
              label="مدل بازنویسی و بررسی ایمنی پرس‌وجو"
              value={text('planner.model', 'gemini-2.5-flash-lite')}
              onChange={(e) => onChange(`${KEY}planner.model`, e.target.value)}
              disabled={!canEdit}
            />
            {numberField('planner.timeout_ms', 'Timeout بازنویسی (ms)', 5000)}
          </FieldGroup>
          <FieldGroup direction="row">
            {numberField('fetch.timeout_ms', 'Timeout خواندن هر صفحه (ms)', 5000)}
            {numberField('fetch.max_bytes', 'حداکثر حجم هر صفحه (بایت)', 1000000)}
          </FieldGroup>
          <TextAreaField
            label="دامنه‌های مسدود (با ویرگول یا خط جدید جدا کنید)"
            rows={2}
            value={text('blocked_domains', '')}
            onChange={(e) => onChange(`${KEY}blocked_domains`, e.target.value)}
            disabled={!canEdit}
          />
        </>
      ) : null}

      <h5 style={{ margin: '16px 0 8px' }}>هر سطح جستجو</h5>
      {LEVELS.map((level) => (
        <div key={level.id} data-testid={`web-search-level-${level.id}`}>
          <strong>{level.label}</strong>
          <FieldGroup direction="row">
            {usesSearxng ? (
              <>
                {numberField(`${level.id}.max_queries`, 'تعداد پرس‌وجو', level.queries)}
                {numberField(`${level.id}.max_pages`, 'صفحهٔ خوانده‌شده (۰ = فقط خلاصه)', level.pages)}
                {numberField(`${level.id}.max_context_chars`, 'سقف کاراکتر منابع', level.chars)}
              </>
            ) : null}
            {numberField(`${level.id}.max_output_tokens`, 'حداکثر توکن پاسخ', level.tokens)}
            {numberField(`${level.id}.thinking_budget`, 'بودجهٔ تفکر (Gemini 2.5)', level.thinking)}
          </FieldGroup>
        </div>
      ))}
      {usesGemini ? (
        <FieldGroup direction="row">
          {numberField('timeout_ms', 'Timeout کل پاسخ جستجو (ms)', 90000)}
        </FieldGroup>
      ) : null}
    </div>
  );
}
