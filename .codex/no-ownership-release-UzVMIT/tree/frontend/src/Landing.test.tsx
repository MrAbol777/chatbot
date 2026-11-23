import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import LandingPage from './Landing';

const pricingPayload = {
  tomanPerNoa: '10000.000000',
  pricingConfigs: [
    { actionKey: 'text_chat', unit: 'message', unitPriceNoa: '0.120000', isActive: true },
    { actionKey: 'image_generation', unit: 'image', unitPriceNoa: '1.700000', isActive: true },
    { actionKey: 'video_generation', unit: 'second', unitPriceNoa: '0.800000', isActive: true },
  ],
};

const stubPricing = (payload: unknown, ok = true) =>
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok, json: async () => payload }));

beforeEach(() => stubPricing(pricingPayload));

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.style.overflow = '';
});

describe('LandingPage structure', () => {
  it('has exactly one h1 about the child\'s "why" questions', () => {
    render(<LandingPage />);
    const headings = screen.getAllByRole('heading', { level: 1 });
    expect(headings).toHaveLength(1);
    expect(headings[0]).toHaveTextContent('چرا');
  });

  it('renders every section a parent needs, in order, with anchors that exist', () => {
    render(<LandingPage />);
    const ids = ['main', 'how', 'uses', 'parents', 'pricing', 'faq'];
    const positions = ids.map((id) => {
      const element = document.getElementById(id);
      expect(element, `#${id}`).not.toBeNull();
      return element!;
    });
    positions.slice(1).forEach((element, index) => {
      expect(positions[index].compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });
    screen.getAllByRole('link').filter((link) => link.getAttribute('href')?.startsWith('#') && link.getAttribute('href') !== '#main')
      .forEach((link) => expect(document.querySelector(link.getAttribute('href')!), link.getAttribute('href')!).not.toBeNull());
  });

  it('answers a follow-up chip on the notebook without leaving the page', async () => {
    render(<LandingPage />);
    await userEvent.click(screen.getByRole('button', { name: 'چرا غروب قرمزه؟' }));
    expect(screen.getByText(/نور قرمز و نارنجی تا چشم ما می‌رسه/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'چرا غروب قرمزه؟' })).toHaveAttribute('aria-pressed', 'true');

    await userEvent.click(screen.getByRole('button', { name: 'یه تصویرش رو بساز' }));
    expect(screen.getByRole('link', { name: 'شروع با دانوآ' })).toHaveAttribute('href', '/chat?auth=signup');
  });

  it('shows a real exchange on the notebook page', () => {
    render(<LandingPage />);
    expect(screen.getByText('چرا آسمون آبیه؟')).toBeInTheDocument();
    expect(screen.getByText(/^نمونه‌ی گفتگو با دانوآ/)).toBeInTheDocument();
  });

  it('links both brand logos to the canonical landing URL', () => {
    render(<LandingPage />);
    const brandLinks = screen.getAllByRole('link', { name: 'دانوآ - صفحه معرفی' });
    expect(brandLinks).toHaveLength(2);
    brandLinks.forEach((link) => expect(link).toHaveAttribute('href', '/'));
  });

  it('footer shows the current Persian year and the AI disclosure', () => {
    render(<LandingPage />);
    const year = new Intl.DateTimeFormat('fa-IR-u-ca-persian', { year: 'numeric' }).format(new Date());
    expect(screen.getByText(new RegExp(`${year} دانوآ`))).toBeInTheDocument();
    expect(screen.getByText(/ممکن است اشتباه باشند/)).toBeInTheDocument();
  });
});

describe('LandingPage honesty', () => {
  it('has no testimonials and makes no absolute safety guarantee', () => {
    render(<LandingPage />);
    const text = document.body.textContent || '';
    expect(text).not.toMatch(/نظر خانواده|نظر والدین|والد یکی از کاربران/);
    expect(text).not.toMatch(/هیچ محتوای نامناسبی/);
    expect(document.getElementById('testimonials')).toBeNull();
  });

  it('says plainly what Danua cannot guarantee', () => {
    render(<LandingPage />);
    expect(screen.getByRole('heading', { name: 'این‌ها را نمی‌توانیم تضمین کنیم' })).toBeInTheDocument();
    expect(screen.getByText(/بی‌خطا بودن پاسخ‌ها/)).toBeInTheDocument();
  });

  it('does not promise a free start while the server confirms no daily allowance', async () => {
    render(<LandingPage />);
    await waitFor(() => expect(screen.getByText('گفت‌وگو و درک تصویر')).toBeInTheDocument());
    expect(document.body.textContent).not.toMatch(/رایگان/);
  });

  it('states the daily free messages the server confirms', async () => {
    stubPricing({ ...pricingPayload, dailyFree: { enabled: true, dailyNoa: '0.600000', eligibleActions: ['text_chat'] } });
    render(<LandingPage />);
    await waitFor(() => expect(screen.getByText(/هر روز ۵ پیام گفت‌وگوی رایگان$/)).toBeInTheDocument());
    expect(screen.getByText(/چون هر روز ۵ پیام گفت‌وگو رایگان است/)).toBeInTheDocument();
  });

  it('keeps quiet about a free allowance that does not cover chat', async () => {
    stubPricing({ ...pricingPayload, dailyFree: { enabled: true, dailyNoa: '0.600000', eligibleActions: ['image_understanding'] } });
    render(<LandingPage />);
    await waitFor(() => expect(screen.getByText('گفت‌وگو و درک تصویر')).toBeInTheDocument());
    expect(document.body.textContent).not.toMatch(/رایگان/);
  });
});

describe('LandingPage calls to action', () => {
  it('uses real links for signup and login, so they open in a new tab and can be crawled', () => {
    render(<LandingPage />);
    const signup = screen.getAllByRole('link', { name: /ساخت حساب/ });
    expect(signup.length).toBeGreaterThanOrEqual(3);
    signup.forEach((link) => expect(link).toHaveAttribute('href', '/chat?auth=signup'));
    expect(screen.getByRole('link', { name: 'ورود به حساب' })).toHaveAttribute('href', '/chat?auth=login');
    expect(screen.getByRole('link', { name: 'ساخت حساب و شروع' })).toHaveAttribute('href', '/chat?auth=signup');
  });

  it('reports which call to action was clicked', async () => {
    const clarity = vi.fn();
    (window as unknown as { clarity: typeof clarity }).clarity = clarity;
    render(<LandingPage />);
    const header = screen.getAllByRole('link', { name: /ساخت حساب/ })[0];
    header.addEventListener('click', (event) => event.preventDefault());
    await userEvent.click(header);
    expect(clarity).toHaveBeenCalledWith('event', 'landing_cta_header_signup');
    delete (window as unknown as { clarity?: unknown }).clarity;
  });
});

describe('LandingPage live pricing', () => {
  it('prices in toman first, with the noa amount second and a worked example', async () => {
    stubPricing({
      tomanPerNoa: '12500.000000',
      pricingConfigs: [
        { actionKey: 'text_chat', unit: 'message', unitPriceNoa: '0.230000', isActive: true },
        { actionKey: 'image_generation', unit: 'image', unitPriceNoa: '2.100000', isActive: false },
      ],
    });
    render(<LandingPage />);
    await waitFor(() => {
      expect(screen.getByText('۲٬۸۷۵ تومان')).toBeInTheDocument();
      expect(screen.getByText(/۰٫۲۳ نوآ/)).toBeInTheDocument();
      expect(screen.getByText(/۳۰ پیام گفت‌وگو حدود ۸۶٬۲۵۰ تومان/)).toBeInTheDocument();
    });
    expect(screen.queryByText(/۲٫۱ نوآ/)).toBeNull();
  });

  it('shows three readable rows and never an internal action key', async () => {
    stubPricing({
      tomanPerNoa: '1000.000000',
      pricingConfigs: [
        { actionKey: 'image_to_image', unit: 'image', unitPriceNoa: '1.700000', isActive: true },
        { actionKey: 'image_understanding', unit: 'image', unitPriceNoa: '0.120000', isActive: true },
        { actionKey: 'video_multi_image_generation', unit: 'second', unitPriceNoa: '0.800000', isActive: true },
        { actionKey: 'text_chat', unit: 'message', unitPriceNoa: '0.120000', isActive: true },
        { actionKey: 'image_generation', unit: 'image', unitPriceNoa: '1.700000', isActive: true },
        { actionKey: 'video_generation', unit: 'second', unitPriceNoa: '0.800000', isActive: true },
        { actionKey: 'some_future_action', unit: 'image', unitPriceNoa: '9.000000', isActive: true },
      ],
    });
    render(<LandingPage />);
    await waitFor(() => expect(screen.getByText('گفت‌وگو و درک تصویر')).toBeInTheDocument());

    expect(document.querySelectorAll('.lp-ledger-row')).toHaveLength(3);
    expect(screen.getByText('ساخت و ویرایش تصویر')).toBeInTheDocument();
    expect(screen.getByText('ساخت ویدیو')).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/[a-z]+_[a-z_]+/);
  });

  it('does not invent prices when the API fails', async () => {
    stubPricing({}, false);
    render(<LandingPage />);
    await waitFor(() => expect(screen.getByText(/قیمت‌های لحظه‌ای نوآ اکنون در دسترس نیست/)).toBeInTheDocument());
    expect(document.querySelectorAll('.lp-ledger-row')).toHaveLength(0);
    expect(screen.queryByText(/۰٫۱۲ نوآ/)).toBeNull();
  });
});

describe('LandingPage FAQ', () => {
  it('is a native exclusive accordion, so no script is needed and answers stay searchable', () => {
    render(<LandingPage />);
    const items = document.querySelectorAll('details.lp-faq-item');
    expect(items.length).toBeGreaterThanOrEqual(5);
    items.forEach((item) => expect(item).toHaveAttribute('name', 'lp-faq'));
    expect(screen.getByText('دانوآ برای چه سنی است؟').closest('summary')).not.toBeNull();
  });

  it('does not claim it never does homework for the child', () => {
    render(<LandingPage />);
    const answer = screen.getByText(/دانوآ برای فهمیدن ساخته شده/);
    expect(answer.textContent).toMatch(/جواب نهایی/);
  });
});

describe('LandingPage mobile menu', () => {
  it('opens as a dialog, lists every section, and closes with Escape', async () => {
    const user = userEvent.setup();
    render(<LandingPage />);
    const toggle = screen.getByRole('button', { name: 'باز کردن منو' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');

    await user.click(toggle);
    const dialog = screen.getByRole('dialog', { name: 'منوی ناوبری' });
    expect(within(dialog).getAllByRole('link').length).toBeGreaterThanOrEqual(6);
    expect(screen.getByRole('button', { name: 'بستن منو' })).toHaveAttribute('aria-expanded', 'true');

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
