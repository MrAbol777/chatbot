import { FieldGroup, TextField } from '../../design-system/components';

type ChatBackupSettingsCardProps = {
  settings: Record<string, any>;
  canEdit: boolean;
  onChange: (key: string, value: any) => void;
};

const MODE_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'off', label: 'خاموش (فقط متیس)' },
  { value: 'fallback', label: 'پشتیبان: وقتی متیس خطا داد' },
  { value: 'primary', label: 'اصلی: متیس پشتیبان آن می‌شود' }
];

const KEY = 'ai.chat.iranrouter.';

export default function ChatBackupSettingsCard({ settings, canEdit, onChange }: ChatBackupSettingsCardProps) {
  return (
    <div className="admin-card-box" data-testid="chat-backup-settings">
      <h4>ایران‌روتر در چت</h4>
      <p className="admin-note">
        کلید در <code>IRANROUTER_API_KEY</code> روی سرور تنظیم می‌شود؛ بدون آن این بخش خاموش می‌ماند. قیمت مدل را هم در
        قیمت‌گذاری نوآ ثبت کنید. جستجوی گوگلِ Gemini روی ایران‌روتر وجود ندارد.
      </p>
      <FieldGroup direction="row">
        <label className="admin-select-field">
          <span>نقش ایران‌روتر</span>
          <select
            value={String(settings[`${KEY}mode`] ?? 'off')}
            onChange={(e) => onChange(`${KEY}mode`, e.target.value)}
            disabled={!canEdit}
          >
            {MODE_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>{option.label}</option>
            ))}
          </select>
        </label>
        <TextField
          label="مدل"
          value={String(settings[`${KEY}model`] ?? 'openai/gpt-6-luna')}
          onChange={(e) => onChange(`${KEY}model`, e.target.value)}
          disabled={!canEdit}
        />
        <TextField
          label="مهلت شروع پاسخ (ms)"
          type="number"
          value={String(settings[`${KEY}first_reply_timeout_ms`] ?? 15000)}
          onChange={(e) => onChange(`${KEY}first_reply_timeout_ms`, Number(e.target.value))}
          disabled={!canEdit}
        />
      </FieldGroup>
    </div>
  );
}
