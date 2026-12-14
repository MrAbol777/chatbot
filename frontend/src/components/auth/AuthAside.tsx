import type React from 'react';
import { PUBLIC_ASSETS } from '../../config/publicAssets';

/** Some of the "why"s Danoa hears every day, pinned up like notes on a fridge. */
const WHYS = [
  { text: 'چرا آسمون آبیه؟', tone: 'sun' },
  { text: 'دایناسورها کجا رفتن؟', tone: 'coral' },
  { text: 'چرا گربه‌ها خُرخُر می‌کنن؟', tone: 'mint' },
  { text: 'رنگین‌کمون از چی ساخته شده؟', tone: 'sky' }
] as const;

/** Desktop-only companion to the sign-in card: it carries the landing page's notebook into the form. */
export function AuthAside() {
  return (
    <aside className="auth-aside" aria-label="درباره‌ی دانوآ">
      <a className="auth-aside__brand" href="/">
        <img src={PUBLIC_ASSETS.brandMark} alt="" width="36" height="36" />
        <span>دانوآ</span>
      </a>
      <p className="auth-aside__title">یک قدم تا جواب «چرا»های بچه‌تان</p>
      <div className="auth-aside__board" aria-hidden="true">
        {WHYS.map((why, index) => (
          <span key={why.text} className={`auth-aside__why auth-aside__why--${why.tone}`} style={{ '--i': index } as React.CSSProperties}>
            {why.text}
          </span>
        ))}
        <figure className="auth-aside__note">
          <p className="auth-aside__ask"><mark>چرا ماه شب‌ها دنبالمون میاد؟</mark></p>
          <p>چون ماه خیلی خیلی دوره! چیزهای نزدیک زود از کنارت رد می‌شن، ولی ماه انقدر دوره که انگار همراهت راه میاد.</p>
        </figure>
      </div>
      <p className="auth-aside__fineprint">بدون رمز عبور، بدون اشتراک ماهانه.</p>
    </aside>
  );
}

export default AuthAside;
