import { PUBLIC_ASSETS } from '../../config/publicAssets';
import Icon from '../Icon';

const promises = [
  'ورود فقط با کد پیامکی؛ رمز عبور لازم نیست',
  'جواب‌ها متناسب با سن کودک ساده یا کامل می‌شوند',
  'اشتراک ماهانه ندارد؛ فقط به اندازه‌ی استفاده'
];

/** Desktop-only companion to the sign-in card: it carries the landing page's notebook into the form. */
export function AuthAside() {
  return (
    <aside className="auth-aside" aria-label="درباره‌ی دانوآ">
      <a className="auth-aside__brand" href="/">
        <img src={PUBLIC_ASSETS.brandMark} alt="" width="36" height="36" />
        <span>دانوآ</span>
      </a>
      <p className="auth-aside__title">یک قدم تا جواب «چرا»های بچه‌تان</p>
      <figure className="auth-aside__note" aria-hidden="true">
        <p className="auth-aside__ask"><mark>چرا ماه شب‌ها دنبالمون میاد؟</mark></p>
        <p>چون ماه خیلی خیلی دوره! چیزهای نزدیک زود از کنارت رد می‌شن، ولی ماه انقدر دوره که انگار همراهت راه میاد.</p>
      </figure>
      <ul className="auth-aside__list">
        {promises.map((item) => <li key={item}><Icon name="check" size={18} aria-hidden="true" />{item}</li>)}
      </ul>
    </aside>
  );
}

export default AuthAside;
