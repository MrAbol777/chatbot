import React, { useId, useState } from 'react';
import Icon from '../Icon';
import type { WebSearchResult } from '../../services/webSearch';
import './WebSearch.css';

const faNumber = new Intl.NumberFormat('fa-IR');

/** Shown in place of the answer while it is prepared, before the first word. */
export const WebSearchProgress: React.FC = () => (
  <div className="web-search-progress" role="status" aria-live="polite">
    <span className="web-search-progress__dots" aria-hidden="true"><i /><i /><i /></span>
    <span>در حال فکر کردن…</span>
  </div>
);

// A small round mark for a site: its first letter on a colour taken from its
// name. No icon is fetched from anywhere, so showing a source tells no third
// party which sites a child's answer came from.
const siteName = (title: string, url: string) => {
  const text = String(title || '').trim();
  if (text) return text;
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
};

const siteLetter = (name: string) => {
  const cleaned = name.replace(/^www\./i, '').trim();
  return (Array.from(cleaned)[0] || '•').toUpperCase();
};

const siteHue = (name: string) => {
  let hash = 0;
  for (const char of name.toLowerCase()) hash = (hash * 31 + char.charCodeAt(0)) % 360;
  return hash;
};

const SiteMark: React.FC<{ name: string }> = ({ name }) => (
  <span
    className="web-sources__mark"
    style={{ ['--mark-hue' as string]: String(siteHue(name)) }}
    aria-hidden="true"
  >
    {siteLetter(name)}
  </span>
);

const PREVIEW_MARKS = 3;

/**
 * The pages a searched answer is based on: one small row under the answer
 * ("منابع · ۳"), opened on demand into the list of sites. An answer the model
 * wrote without searching has nothing to cite and shows nothing.
 */
export const WebSearchSources: React.FC<{ webSearch: WebSearchResult }> = ({ webSearch }) => {
  const { sources, queries } = webSearch;
  const [open, setOpen] = useState(false);
  const panelId = useId();
  if (sources.length === 0) return null;

  return (
    <section className={`web-sources ${open ? 'is-open' : ''}`} aria-label="منابع جستجو">
      <button
        type="button"
        className="web-sources__toggle"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((value) => !value)}
      >
        <span className="web-sources__marks" aria-hidden="true">
          {sources.slice(0, PREVIEW_MARKS).map((source) => (
            <SiteMark key={source.url} name={siteName(source.title, source.url)} />
          ))}
        </span>
        <span className="web-sources__label">منابع</span>
        <span className="web-sources__count">{faNumber.format(sources.length)}</span>
        <Icon name="chevron-down" size={14} aria-hidden="true" />
      </button>
      {open ? (
        <div id={panelId} className="web-sources__panel">
          <ul className="web-sources__list">
            {sources.map((source) => {
              const name = siteName(source.title, source.url);
              return (
                <li key={source.url}>
                  <a href={source.url} target="_blank" rel="noopener noreferrer nofollow" title={name}>
                    <SiteMark name={name} />
                    <span className="web-sources__name"><bdi>{name}</bdi></span>
                    <Icon name="external-link" size={14} aria-hidden="true" />
                    <span className="visually-hidden"> (در تب جدید باز می‌شود)</span>
                  </a>
                </li>
              );
            })}
          </ul>
          {queries.length > 0 ? (
            <p className="web-sources__queries">
              جستجو شد: {queries.map((query, index) => (
                <React.Fragment key={query}>
                  {index > 0 ? '، ' : ''}
                  <bdi>«{query}»</bdi>
                </React.Fragment>
              ))}
            </p>
          ) : null}
          <p className="web-sources__note">این لینک‌ها به سایت‌های دیگر می‌روند؛ با اجازه‌ی بزرگ‌ترها بازشان کن.</p>
        </div>
      ) : null}
    </section>
  );
};
