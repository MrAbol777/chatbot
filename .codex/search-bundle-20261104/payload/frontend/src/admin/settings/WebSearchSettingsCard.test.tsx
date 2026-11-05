import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import WebSearchSettingsCard from './WebSearchSettingsCard';

describe('WebSearchSettingsCard', () => {
  it('defaults to SearXNG with a Gemini fallback and shows both groups of controls', () => {
    render(<WebSearchSettingsCard settings={{}} canEdit onChange={() => undefined} />);
    expect(screen.getByLabelText('ارائه‌دهندهٔ جستجو')).toHaveValue('searxng_then_gemini');
    expect(screen.getByLabelText('آدرس داخلی SearXNG')).toHaveValue('http://searxng:8080');
    expect(screen.getByLabelText('تلاش مجدد پیش از رفتن به Gemini')).toHaveValue(2);
    const medium = within(screen.getByTestId('web-search-level-medium'));
    expect(medium.getByLabelText('صفحهٔ خوانده‌شده (۰ = فقط خلاصه)')).toHaveValue(3);
    expect(medium.getByLabelText('بودجهٔ تفکر (Gemini 2.5)')).toBeInTheDocument();
  });

  it('lets an admin move back to Gemini Search only, hiding what SearXNG needs', async () => {
    const onChange = vi.fn();
    render(<WebSearchSettingsCard settings={{ 'ai.web_search.provider': 'gemini_grounding' }} canEdit onChange={onChange} />);
    expect(screen.queryByLabelText('آدرس داخلی SearXNG')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('تعداد پرس‌وجو')).not.toBeInTheDocument();
    expect(within(screen.getByTestId('web-search-level-high')).getByLabelText('حداکثر توکن پاسخ')).toHaveValue(4096);
    await userEvent.selectOptions(screen.getByLabelText('ارائه‌دهندهٔ جستجو'), 'searxng');
    expect(onChange).toHaveBeenCalledWith('ai.web_search.provider', 'searxng');
  });

  it('reports edits with the setting key and a number, and is read-only without permission', async () => {
    const onChange = vi.fn();
    const { rerender } = render(<WebSearchSettingsCard settings={{}} canEdit onChange={onChange} />);
    fireEvent.change(screen.getByLabelText('تلاش مجدد پیش از رفتن به Gemini'), { target: { value: '4' } });
    expect(onChange).toHaveBeenLastCalledWith('ai.web_search.searxng.retries', 4);

    rerender(<WebSearchSettingsCard settings={{}} canEdit={false} onChange={onChange} />);
    expect(screen.getByLabelText('ارائه‌دهندهٔ جستجو')).toBeDisabled();
    expect(screen.getByLabelText('آدرس داخلی SearXNG')).toBeDisabled();
  });
});
