import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { trackEvent } from './analytics/clarity';
import { PUBLIC_ASSETS } from './config/publicAssets';
import './Landing.css';

type NoaPublicConfig = {
  tomanPerNoa: string;
  pricingConfigs: Array<{ actionKey: string; unit: string; unitPriceNoa: string; isActive: boolean }>;
  dailyFree?: { enabled: boolean; dailyNoa: string; eligibleActions: string[] };
};

type PublicConfigState = { config: NoaPublicConfig | null; loading: boolean; loadError: string };

/** One request feeds the hero, the pricing ledger and the FAQ. */
function usePublicNoaConfig(): PublicConfigState {
  const [state, setState] = useState<PublicConfigState>({ config: null, loading: true, loadError: '' });
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const response = await fetch('/api/noa/config');
        if (!response.ok) throw new Error('NOA_CONFIG_UNAVAILABLE');
        const payload = await response.json() as NoaPublicConfig;
        if (typeof payload?.tomanPerNoa !== 'string' || !Array.isArray(payload?.pricingConfigs)) throw new Error('NOA_CONFIG_INVALID');
        if (!cancelled) setState({ config: payload, loading: false, loadError: '' });
      } catch {
        if (!cancelled) setState({ config: null, loading: false, loadError: 'قیمت‌های لحظه‌ای نوآ اکنون در دسترس نیست؛ دوباره تلاش کنید.' });
      }
    };
    void load();
    return () => { cancelled = true; };
  }, []);
  return state;
}

/**
 * How many chat messages today's free allowance covers. Zero whenever the server
 * does not confirm an allowance, so the page never promises a free start it cannot keep.
 */
export function freeDailyMessages(config: NoaPublicConfig | null): number {
  const free = config?.dailyFree;
  if (!free?.enabled || !free.eligibleActions.includes('text_chat')) return 0;
  const chat = config?.pricingConfigs.find((item) => item.actionKey === 'text_chat' && item.isActive);
  const daily = Number(free.dailyNoa);
  const price = Number(chat?.unitPriceNoa);
  if (!Number.isFinite(daily) || !Number.isFinite(price) || price <= 0) return 0;
  // Integer micro-noa math avoids 0.6 / 0.12 === 4.999….
  return Math.floor(Math.round(daily * 1e6) / Math.round(price * 1e6));
}

const faNumber = (value: number) => new Intl.NumberFormat('fa-IR').format(value);

const SIGNUP_URL = '/chat?auth=signup';
const LOGIN_URL = '/chat?auth=login';

const navLinks = [
  { href: '#how', label: 'چطور شروع می‌شود' },
  { href: '#uses', label: 'بچه‌ها چه می‌کنند' },
  { href: '#parents', label: 'برای والدین' },
  { href: '#pricing', label: 'قیمت' },
  { href: '#faq', label: 'پرسش‌ها' },
];

const facts = [
  'کاملاً فارسی',
  'پاسخ متناسب با سن، از ۷ تا ۱۳ سال',
  'قوانین ایمنی برای موضوع‌های حساس',
  'شفاف درباره‌ی اشتباه‌های هوش مصنوعی',
];

const steps = [
  { title: 'با شماره موبایل ثبت‌نام کنید', text: 'کد تأیید برایتان پیامک می‌شود و حساب در چند ثانیه آماده است.' },
  { title: 'سن بچه را وارد کنید', text: 'طول و سادگی جواب‌ها با سن او تنظیم می‌شود.' },
  { title: 'بچه بپرسد، بسازد، بکشد', text: 'از کمک در تکلیف تا داستان، نقاشی و ویدیوی کوتاه.' },
];

const weDo = [
  'پاسخ‌ها را با سن بچه تنظیم می‌کنیم؛ ساده‌تر برای کوچک‌ترها، کامل‌تر برای بزرگ‌ترها.',
  'درخواست‌های نامناسب را رد می‌کنیم و به‌جایش یک گزینه‌ی امن پیشنهاد می‌دهیم.',
  'اگر بچه از ناراحتی شدید یا آسیب به خودش بنویسد، با مهربانی تشویقش می‌کنیم با یک بزرگ‌تر قابل‌اعتماد حرف بزند.',
  'به‌جای دادن جواب خشک، راه رسیدن به آن را قدم‌به‌قدم توضیح می‌دهیم.',
];

const weCannot = [
  'بی‌خطا بودن پاسخ‌ها. هوش مصنوعی گاهی اشتباه می‌کند، پس موضوع‌های مهم را با هم بررسی کنید.',
  'جایگزین شما شدن. دانوآ دستیار است، نه مربی یا مشاور؛ در مسئله‌های جدی کنار بچه باشید.',
];

const START_ANSWER_PAID = 'با شماره موبایل ثبت‌نام کنید و از بخش کیف پول، نوآ بخرید. بعد از آن بچه می‌تواند گفتگو کند و بسازد.';
const startAnswerFree = (messages: number) => `با شماره موبایل ثبت‌نام کنید؛ بچه همان لحظه می‌تواند گفتگو را شروع کند، چون هر روز ${faNumber(messages)} پیام گفت‌وگو رایگان است. برای ساخت تصویر و ویدیو یا پیام‌های بیشتر، از بخش کیف پول نوآ بخرید.`;

const faqs = [
  { q: 'دانوآ برای چه سنی است؟', a: 'برای بچه‌های سن مدرسه، حدود ۷ تا ۱۳ سال. پاسخ‌ها بر اساس سنی که ثبت می‌کنید ساده‌تر یا کامل‌تر می‌شوند.' },
  { q: 'دانوآ تکلیف را جای بچه انجام می‌دهد؟', a: 'دانوآ برای فهمیدن ساخته شده: مسئله را قدم‌به‌قدم توضیح می‌دهد و مثال می‌زند. اگر بچه جواب نهایی را بخواهد، راه رسیدن به آن را هم کوتاه نشان می‌دهد؛ پس بهتر است اولین بار کنارش بنشینید.' },
  { q: 'چقدر امن است؟', a: 'پاسخ‌ها با قوانین ایمنی متناسب با سن ساخته می‌شوند: درخواست‌های نامناسب رد می‌شوند و در موضوع‌های حساس، بچه به صحبت با یک بزرگ‌تر راهنمایی می‌شود. با این حال هوش مصنوعی ممکن است اشتباه کند و نمی‌توانیم بی‌خطا بودنش را تضمین کنیم.' },
  { q: 'چطور شروع کنم؟', a: START_ANSWER_PAID },
  { q: 'هزینه چطور حساب می‌شود؟', a: 'اشتراک ماهانه ندارد. هر کار قیمت مشخصی دارد که در همین صفحه می‌بینید. اگر پیش از ساخت خروجی خطایی رخ دهد، هزینه‌ای کسر نمی‌شود.' },
  { q: 'اگر مشکلی پیش آمد چه کنم؟', a: 'از مرکز پشتیبانی داخل برنامه مشکل را بنویسید. یک کد پیگیری می‌گیرید و جواب را همان‌جا می‌بینید.' },
];

function Icon({ name, className = '' }: { name: string; className?: string }) {
  const props = { className: `lp-icon ${className}`.trim(), viewBox: '0 0 24 24', fill: 'none', xmlns: 'http://www.w3.org/2000/svg', 'aria-hidden': true };
  const stroke = { stroke: 'currentColor', strokeWidth: 1.9, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };

  switch (name) {
    case 'chat': return <svg {...props}><path d="M21 12c0 4.4-4 8-9 8-1.2 0-2.4-.2-3.5-.6L4 21l1.8-4.5C4.3 15 4 13.5 4 12c0-4.4 4-8 9-8s8 3.6 8 8Z" {...stroke} /><path d="M8.5 12h.1M12 12h.1M15.5 12h.1" {...stroke} /></svg>;
    case 'book': return <svg {...props}><path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H19a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H6.5a1.5 1.5 0 0 0 0 3H20" {...stroke} /><path d="M8 7h6M8 10.5h5" {...stroke} /></svg>;
    case 'image': return <svg {...props}><rect x="3" y="4" width="18" height="16" rx="3" {...stroke} /><circle cx="8.5" cy="9" r="1.5" {...stroke} /><path d="m4.5 17 4.2-4 3.2 3 2.3-2.2 5.3 4.2" {...stroke} /></svg>;
    case 'video': return <svg {...props}><rect x="2" y="6.5" width="14" height="11" rx="2.5" {...stroke} /><path d="m16 10 5-2.5v9L16 14" {...stroke} /></svg>;
    case 'wallet': return <svg {...props}><path d="M4 6.5A2.5 2.5 0 0 1 6.5 4H19a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H6.5A2.5 2.5 0 0 1 4 17.5v-11Z" {...stroke} /><path d="M4 8h14a2 2 0 0 1 2 2v5h-5a2.5 2.5 0 1 1 0-5" {...stroke} /></svg>;
    case 'check': return <svg {...props}><path d="m5 13 4 4L19 7" {...stroke} strokeWidth={2.4} /></svg>;
    case 'info': return <svg {...props}><circle cx="12" cy="12" r="9" {...stroke} /><path d="M12 11v5M12 8h.01" {...stroke} /></svg>;
    case 'menu': return <svg {...props}><path d="M4 7h16M4 12h16M4 17h16" {...stroke} strokeWidth={2.2} /></svg>;
    case 'close': return <svg {...props}><path d="M18 6 6 18M6 6l12 12" {...stroke} strokeWidth={2.2} /></svg>;
    case 'spinner': return <svg {...props}><path d="M12 3v4m0 10v4M4.9 4.9l2.8 2.8m8.6 8.6 2.8 2.8M3 12h4m10 0h4M4.9 19.1l2.8-2.8m8.6-8.6 2.8-2.8" {...stroke} /></svg>;
    default: return <svg {...props}><path d="M12 3v18M3 12h18" {...stroke} /></svg>;
  }
}

type CtaLinkProps = { href: string; event: string; className?: string; variant?: 'primary' | 'ghost' | 'ink'; tabIndex?: number; children: ReactNode };

/** A real link styled as a button: it opens in a new tab, can be crawled, and reports the click. */
function CtaLink({ href, event, className = '', variant = 'primary', tabIndex, children }: CtaLinkProps) {
  return <a href={href} className={`lp-btn lp-btn--${variant} ${className}`.trim()} tabIndex={tabIndex} onClick={() => trackEvent(event)}>{children}</a>;
}

const prefersReducedMotion = () => typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function Header({ menuOpen, setMenuOpen, scrollTo, menuBtnRef }: { menuOpen: boolean; setMenuOpen: (open: boolean | ((value: boolean) => boolean)) => void; scrollTo: (href: string) => void; menuBtnRef: React.RefObject<HTMLButtonElement> }) {
  return (
    <header className="lp-header">
      <div className="lp-wrap lp-header-bar">
        <a className="lp-logo" href="/" aria-label="دانوآ - صفحه معرفی">
          <img src={PUBLIC_ASSETS.brandMark} alt="" width="36" height="36" />
          <span>دانوآ</span>
        </a>
        <nav className="lp-nav" aria-label="ناوبری اصلی">
          {navLinks.map((link) => <a key={link.href} href={link.href} onClick={(event) => { event.preventDefault(); scrollTo(link.href); }}>{link.label}</a>)}
        </nav>
        <div className="lp-header-actions">
          <a className="lp-login" href={LOGIN_URL} onClick={() => trackEvent('landing_cta_header_login')}>ورود</a>
          <CtaLink href={SIGNUP_URL} event="landing_cta_header_signup" className="lp-header-cta">ساخت حساب</CtaLink>
          <button ref={menuBtnRef} type="button" className="lp-menu-btn" aria-label={menuOpen ? 'بستن منو' : 'باز کردن منو'} aria-expanded={menuOpen} aria-controls="lp-mobile-menu" onClick={() => setMenuOpen((value) => !value)}>
            <Icon name={menuOpen ? 'close' : 'menu'} />
          </button>
        </div>
      </div>
    </header>
  );
}

function MobileMenu({ menuOpen, scrollTo }: { menuOpen: boolean; scrollTo: (href: string) => void }) {
  if (!menuOpen) return null;
  return (
    <div id="lp-mobile-menu" className="lp-mobile-menu" role="dialog" aria-modal="true" aria-label="منوی ناوبری">
      <nav aria-label="ناوبری موبایل">
        {navLinks.map((link) => <a key={link.href} href={link.href} onClick={(event) => { event.preventDefault(); scrollTo(link.href); }}>{link.label}</a>)}
      </nav>
      <CtaLink href={SIGNUP_URL} event="landing_cta_menu_signup" className="lp-menu-cta">ساخت حساب</CtaLink>
      <a className="lp-menu-login" href={LOGIN_URL} onClick={() => trackEvent('landing_cta_menu_login')}>ورود به حساب</a>
    </div>
  );
}

type DemoExchange = { id: string; ask: string; replies: string[]; cta?: boolean };

const DEMO_START: DemoExchange = {
  id: 'sky',
  ask: 'چرا آسمون آبیه؟',
  replies: [
    'چون نور خورشید همه‌ی رنگ‌ها رو داره، ولی هوا نور آبی رو بیشتر پخش می‌کنه. برای همین از هر طرف که نگاه کنی، آسمون آبی دیده می‌شه.',
    'می‌خوای یه آزمایش ساده با یه لیوان آب و چراغ‌قوه بکنیم؟',
  ],
};

// Scripted follow-ups: the visitor feels the conversation without an anonymous AI call.
const DEMO_FOLLOW_UPS: DemoExchange[] = [
  {
    id: 'sunset',
    ask: 'چرا غروب قرمزه؟',
    replies: ['موقع غروب، نور خورشید راه خیلی درازتری توی هوا می‌ره. توی این راه نور آبی پخش می‌شه و کم می‌شه، ولی نور قرمز و نارنجی تا چشم ما می‌رسه.'],
  },
  {
    id: 'experiment',
    ask: 'آزمایش رو بگو',
    replies: ['یه لیوان آب بردار و چند قطره شیر توش بریز. توی اتاق تاریک، چراغ‌قوه رو از بغل بتابون: آب کمی آبی می‌شه! از روبه‌رو که نگاه کنی، نارنجی دیده می‌شه؛ درست مثل غروب.'],
  },
  {
    id: 'image',
    ask: 'یه تصویرش رو بساز',
    replies: ['حتماً! برای ساختن تصویر کافیه وارد دانوآ بشی؛ بعد همین رو بنویس تا نقاشیش رو برات بکشم.'],
    cta: true,
  },
];

/** The one orchestrated moment: a real exchange gets written onto a school notebook page, and the chips answer back. */
function Notebook() {
  const [exchange, setExchange] = useState<DemoExchange>(DEMO_START);
  const step = (index: number) => ({ '--i': index } as CSSProperties);
  const choose = (next: DemoExchange) => {
    setExchange(next);
    trackEvent(`landing_demo_${next.id}`);
  };

  return (
    <figure className="lp-notebook-wrap">
      <span className="lp-sticker" aria-hidden="true">؟</span>
      <div className="lp-notebook">
        <div key={exchange.id} className="lp-notebook-page lp-seq" aria-live="polite">
          <p className="lp-ask" style={step(0)}><mark>{exchange.ask}</mark></p>
          {exchange.replies.map((reply, index) => <p key={reply} className="lp-reply" style={step(index + 1)}>{reply}</p>)}
          {exchange.cta ? (
            <p style={step(exchange.replies.length + 1)}>
              <CtaLink href={SIGNUP_URL} event="landing_cta_demo_signup" className="lp-demo-cta">شروع با دانوآ</CtaLink>
            </p>
          ) : null}
          <ul className="lp-chips" style={step(exchange.replies.length + (exchange.cta ? 2 : 1))} aria-label="سؤال بعدی">
            {DEMO_FOLLOW_UPS.map((item) => (
              <li key={item.id}>
                <button type="button" aria-pressed={exchange.id === item.id} onClick={() => choose(item)}>{item.ask}</button>
              </li>
            ))}
          </ul>
        </div>
      </div>
      <figcaption>نمونه‌ی گفتگو با دانوآ؛ روی سؤال‌ها بزنید</figcaption>
    </figure>
  );
}

function Hero({ freeMessages, ctaRef }: { freeMessages: number; ctaRef: React.RefObject<HTMLDivElement> }) {
  return (
    <section id="main" className="lp-hero lp-wrap">
      <div className="lp-hero-copy">
        <h1>برای همه‌ی «چرا»های بچه‌ات</h1>
        <p className="lp-lead">دانوآ یک دستیار هوش مصنوعی فارسی است که به سؤال‌های بچه‌ها ساده و قدم‌به‌قدم جواب می‌دهد. با همین دستیار داستان می‌سازند و نقاشی می‌کشند.</p>
        {freeMessages > 0 ? <p className="lp-free-badge"><Icon name="check" />هر روز {faNumber(freeMessages)} پیام گفت‌وگوی رایگان</p> : null}
        <div className="lp-hero-actions" ref={ctaRef}>
          <CtaLink href={SIGNUP_URL} event="landing_cta_hero_signup">ساخت حساب</CtaLink>
          <CtaLink href={LOGIN_URL} event="landing_cta_hero_login" variant="ghost">ورود به حساب</CtaLink>
        </div>
        <p className="lp-fineprint">با شماره موبایل وارد می‌شوید. اشتراک ماهانه ندارد؛ فقط برای استفاده پول می‌دهید.</p>
      </div>
      <Notebook />
    </section>
  );
}

function Facts() {
  return (
    <div className="lp-facts">
      <ul className="lp-wrap" aria-label="ویژگی‌های اصلی دانوآ">
        {facts.map((fact) => <li key={fact}><Icon name="check" />{fact}</li>)}
      </ul>
    </div>
  );
}

function How() {
  return (
    <section id="how" className="lp-section lp-wrap">
      <h2>در سه قدم شروع می‌شود</h2>
      <ol className="lp-steps">
        {steps.map((item, index) => <li key={item.title} data-step={new Intl.NumberFormat('fa-IR').format(index + 1)}><h3>{item.title}</h3><p>{item.text}</p></li>)}
      </ol>
    </section>
  );
}

function Uses() {
  return (
    <section id="uses" className="lp-section lp-wrap">
      <h2>بچه‌ها با دانوآ چه کار می‌کنند؟</h2>
      <div className="lp-bento">
        <article className="lp-tile lp-tile--ask">
          <Icon name="chat" />
          <h3>می‌پرسند و می‌فهمند</h3>
          <p>سؤال درسی، «چرا»های بی‌پایان و مسئله‌هایی که گیر کرده‌اند. جواب با مثال و قدم‌به‌قدم می‌آید.</p>
          <div className="lp-sample" role="group" aria-label="نمونه">
            <p className="lp-sample-q">چرا قطب شمال یخ می‌زنه؟</p>
            <p className="lp-sample-a">چون خورشید اونجا کم‌رنگ می‌تابه و گرمای کمتری به زمین می‌رسه…</p>
          </div>
        </article>
        <article className="lp-tile lp-tile--story">
          <Icon name="book" />
          <h3>داستان می‌سازند</h3>
          <p>قهرمان و ماجرا را خودشان انتخاب می‌کنند و دانوآ کنارشان می‌نویسد.</p>
          <p className="lp-sample-q">یه گربه‌ی فضانورد که راه خونه رو گم کرده</p>
        </article>
        <article className="lp-tile lp-tile--image">
          <Icon name="image" />
          <h3>نقاشی می‌کشند</h3>
          <p>هرچه در ذهنشان است را توصیف می‌کنند و تصویرش را می‌بینند.</p>
        </article>
        <article className="lp-tile lp-tile--video">
          <Icon name="video" />
          <h3>ایده را کلیپ می‌کنند</h3>
          <p>داستان یا پروژه‌ی مدرسه را به یک ویدیوی کوتاه تبدیل می‌کنند.</p>
        </article>
      </div>
    </section>
  );
}

function Parents() {
  return (
    <section id="parents" className="lp-parents">
      <div className="lp-wrap lp-parents-grid">
        <div className="lp-parents-head">
          <h2>چیزهایی که پیش از شروع باید بدانید</h2>
          <p>برای والدین، توضیح روشن مهم‌تر از وعده‌ی بزرگ است. این‌ها همان چیزهایی است که دانوآ انجام می‌دهد و همان چیزهایی که نمی‌تواند تضمین کند.</p>
        </div>
        <div className="lp-parents-lists">
          <section aria-labelledby="lp-do">
            <h3 id="lp-do">این کارها را می‌کنیم</h3>
            <ul>{weDo.map((item) => <li key={item}><Icon name="check" />{item}</li>)}</ul>
          </section>
          <section aria-labelledby="lp-cannot">
            <h3 id="lp-cannot">این‌ها را نمی‌توانیم تضمین کنیم</h3>
            <ul>{weCannot.map((item) => <li key={item}><Icon name="info" />{item}</li>)}</ul>
          </section>
        </div>
      </div>
    </section>
  );
}

// Public pricing is grouped by what a parent understands. Keys we do not know are
// never shown (an internal identifier must not reach a public page).
const PRICING_GROUPS = [
  { key: 'chat', title: 'گفت‌وگو و درک تصویر', actionKeys: ['text_chat'] },
  { key: 'image', title: 'ساخت و ویرایش تصویر', actionKeys: ['image_generation', 'image_to_image'] },
  { key: 'video', title: 'ساخت ویدیو', actionKeys: ['video_generation', 'video_multi_image_generation'] },
] as const;

const PRICING_UNIT_LABELS: Record<string, string> = { message: 'برای هر پیام', image: 'برای هر تصویر', second: 'برای هر ثانیه' };

function Pricing({ config, loading, loadError, freeMessages }: PublicConfigState & { freeMessages: number }) {
  const formatNumber = (value: string, maximumFractionDigits = 6) => { const numeric = Number(value); return Number.isFinite(numeric) ? new Intl.NumberFormat('fa-IR', { maximumFractionDigits }).format(numeric) : value; };
  const formatToman = (noa: string, multiplier = 1) => { const total = Number(noa) * Number(config?.tomanPerNoa) * multiplier; return Number.isFinite(total) ? new Intl.NumberFormat('fa-IR', { maximumFractionDigits: 0 }).format(total) : '—'; };
  const active = config?.pricingConfigs.filter((item) => item.isActive) || [];
  const rows = PRICING_GROUPS.flatMap((group) => {
    const item = group.actionKeys.map((key) => active.find((entry) => entry.actionKey === key)).find(Boolean);
    return item ? [{ group, item }] : [];
  });
  const chatPrice = active.find((entry) => entry.actionKey === 'text_chat');

  return (
    <section id="pricing" className="lp-section lp-wrap lp-pricing">
      <div className="lp-pricing-head">
        <h2>فقط به اندازه‌ی استفاده پول بدهید</h2>
        <p>اشتراک ماهانه ندارد. هزینه‌ی هر کار پیش از شروع مشخص است.</p>
      </div>
      <div className="lp-ledger">
        {loading ? <div className="lp-ledger-status" role="status"><Icon name="spinner" className="lp-spin" /> در حال دریافت قیمت‌های به‌روز…</div> : null}
        {loadError ? <p className="lp-ledger-error" role="status">{loadError}</p> : null}
        {!loading && rows.length > 0 ? (
          <dl>
            {rows.map(({ group, item }) => (
              <div className="lp-ledger-row" key={group.key}>
                <dt>{group.title}<small>{PRICING_UNIT_LABELS[item.unit] || ''}</small></dt>
                <dd className="lp-leader" aria-hidden="true" />
                <dd><strong>{formatToman(item.unitPriceNoa)} تومان</strong><small>({formatNumber(item.unitPriceNoa)} نوآ)</small></dd>
              </div>
            ))}
          </dl>
        ) : null}
        {config && chatPrice ? <p className="lp-ledger-example"><Icon name="wallet" /><span>مثال: ۳۰ پیام گفت‌وگو حدود {formatToman(chatPrice.unitPriceNoa, 30)} تومان می‌شود. هر ۱ نوآ برابر {formatNumber(config.tomanPerNoa, 0)} تومان است.</span></p> : config ? <p className="lp-ledger-example"><Icon name="wallet" /><span>هر ۱ نوآ برابر {formatNumber(config.tomanPerNoa, 0)} تومان است.</span></p> : null}
        <ul className="lp-ledger-notes">
          {freeMessages > 0 ? <li><Icon name="check" />هر روز {faNumber(freeMessages)} پیام گفت‌وگوی رایگان، بدون شارژ کیف پول</li> : null}
          <li><Icon name="check" />فقط برای استفاده‌ی واقعی پرداخت می‌شود</li>
          <li><Icon name="check" />اگر پیش از ساخت خروجی خطا رخ دهد، هزینه‌ای کسر نمی‌شود</li>
        </ul>
        <CtaLink href={SIGNUP_URL} event="landing_cta_pricing_signup" variant="ink" className="lp-ledger-cta">ساخت حساب و شروع</CtaLink>
      </div>
    </section>
  );
}

function Faq({ freeMessages }: { freeMessages: number }) {
  return (
    <section id="faq" className="lp-section lp-wrap lp-faq">
      <h2>پرسش‌های والدین</h2>
      <div className="lp-faq-list">
        {faqs.map((faq) => (
          <details key={faq.q} name="lp-faq" className="lp-faq-item">
            <summary>{faq.q}</summary>
            <div className="lp-faq-body"><p>{faq.a === START_ANSWER_PAID && freeMessages > 0 ? startAnswerFree(freeMessages) : faq.a}</p></div>
          </details>
        ))}
      </div>
    </section>
  );
}

function FinalCta() {
  return (
    <section className="lp-final">
      <div className="lp-wrap lp-final-inner">
        <h2>اولین «چرا»ی بچه‌ات را همین امروز بپرسد</h2>
        <CtaLink href={SIGNUP_URL} event="landing_cta_final_signup" variant="ink">ساخت حساب</CtaLink>
      </div>
    </section>
  );
}

/** Phone-only bar that takes over once the hero buttons scroll out of view. */
function StickyCta({ visible, freeMessages }: { visible: boolean; freeMessages: number }) {
  return (
    <div className={`lp-sticky-cta${visible ? ' is-visible' : ''}`} aria-hidden={!visible}>
      <span>{freeMessages > 0 ? `هر روز ${faNumber(freeMessages)} پیام رایگان` : 'بدون اشتراک ماهانه'}</span>
      <CtaLink href={SIGNUP_URL} event="landing_cta_sticky_signup" tabIndex={visible ? 0 : -1}>ساخت حساب</CtaLink>
    </div>
  );
}

const persianYear = () => new Intl.DateTimeFormat('fa-IR-u-ca-persian', { year: 'numeric' }).format(new Date());

function Footer({ scrollTo }: { scrollTo: (href: string) => void }) {
  return (
    <footer className="lp-footer">
      <div className="lp-wrap lp-footer-inner">
        <a className="lp-logo" href="/" aria-label="دانوآ - صفحه معرفی">
          <img src={PUBLIC_ASSETS.danoaMark} alt="" width="36" height="36" />
          <span>دانوآ</span>
        </a>
        <nav className="lp-footer-nav" aria-label="لینک‌های فوتر">
          {navLinks.map((link) => <a key={link.href} href={link.href} onClick={(event) => { event.preventDefault(); scrollTo(link.href); }}>{link.label}</a>)}
        </nav>
        <p className="lp-footer-note">پاسخ‌های دانوآ را هوش مصنوعی می‌سازد و ممکن است اشتباه باشند.</p>
        <p className="lp-footer-copy">© {persianYear()} دانوآ</p>
      </div>
    </footer>
  );
}

function LandingPage() {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuBtnRef = useRef<HTMLButtonElement>(null);
  const heroCtaRef = useRef<HTMLDivElement>(null);
  const [heroCtaHidden, setHeroCtaHidden] = useState(false);
  const publicConfig = usePublicNoaConfig();
  const freeMessages = freeDailyMessages(publicConfig.config);

  useEffect(() => {
    const target = heroCtaRef.current;
    if (!target || typeof IntersectionObserver === 'undefined') return;
    // Only once the buttons have left through the top; the bar never covers them on first paint.
    const observer = new IntersectionObserver(([entry]) => setHeroCtaHidden(!entry.isIntersecting && entry.boundingClientRect.top < 0));
    observer.observe(target);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!menuOpen) return;
    const previousFocus = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    const menu = document.getElementById('lp-mobile-menu');
    const focusable = menu ? Array.from(menu.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])')) : [];
    document.body.style.overflow = 'hidden';
    const focusFrame = window.requestAnimationFrame(() => focusable[0]?.focus());
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); setMenuOpen(false); return; }
      if (event.key === 'Tab' && focusable.length > 0) {
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.cancelAnimationFrame(focusFrame);
      document.body.style.overflow = previousOverflow;
      (previousFocus || menuBtnRef.current)?.focus();
    };
  }, [menuOpen]);

  const scrollTo = (href: string) => {
    setMenuOpen(false);
    document.querySelector(href)?.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'start' });
  };

  return (
    <main className="lp" dir="rtl">
      <a href="#main" className="lp-skip">رفتن به محتوای اصلی</a>
      <Header menuOpen={menuOpen} setMenuOpen={setMenuOpen} scrollTo={scrollTo} menuBtnRef={menuBtnRef} />
      <MobileMenu menuOpen={menuOpen} scrollTo={scrollTo} />
      <Hero freeMessages={freeMessages} ctaRef={heroCtaRef} />
      <Facts />
      <How />
      <Uses />
      <Parents />
      <Pricing {...publicConfig} freeMessages={freeMessages} />
      <Faq freeMessages={freeMessages} />
      <FinalCta />
      <Footer scrollTo={scrollTo} />
      <StickyCta visible={heroCtaHidden && !menuOpen} freeMessages={freeMessages} />
    </main>
  );
}

export default LandingPage;
