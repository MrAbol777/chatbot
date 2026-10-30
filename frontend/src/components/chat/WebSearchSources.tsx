import React from 'react';
import Icon from '../Icon';
import { WEB_SEARCH_LEVEL_COPY, type WebSearchResult } from '../../services/webSearch';
import './WebSearch.css';

/** Shown in place of the answer while the search runs, before the first word. */
export const WebSearchProgress: React.FC = () => (
  <div className="web-search-progress" role="status" aria-live="polite">
    <span className="web-search-progress__dots" aria-hidden="true"><i /><i /><i /></span>
    <span>در حال جستجو در اینترنت…</span>
  </div>
);

/** The pages a searched answer is based on, and what was searched for. */
export const WebSearchSources: React.FC<{ webSearch: WebSearchResult }> = ({ webSearch }) => {
  const { sources, queries, level } = webSearch;
  const levelLabel = WEB_SEARCH_LEVEL_COPY[level]?.label;
  if (sources.length === 0 && queries.length === 0) {
    return (
      <p className="web-sources web-sources--empty">
        <Icon name="search" size={14} aria-hidden="true" />
        <span>جستجوی {levelLabel} فعال بود؛ این جواب منبع مشخصی نداشت.</span>
      </p>
    );
  }
  return (
    <section className="web-sources" aria-label="منابع جستجو">
      <h4 className="web-sources__title">
        <Icon name="search" size={14} aria-hidden="true" />
        <span>منابع جستجو</span>
      </h4>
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
      {sources.length > 0 ? (
        <ol className="web-sources__list">
          {sources.map((source) => (
            <li key={source.url}>
              <a href={source.url} target="_blank" rel="noopener noreferrer nofollow" title={source.title}>
                <bdi>{source.title}</bdi>
                <Icon name="external-link" size={13} aria-hidden="true" />
                <span className="visually-hidden"> (در تب جدید باز می‌شود)</span>
              </a>
            </li>
          ))}
        </ol>
      ) : null}
      {sources.length > 0 ? (
        <p className="web-sources__note">این لینک‌ها به سایت‌های دیگر می‌روند؛ با اجازه‌ی بزرگ‌ترها بازشان کن.</p>
      ) : null}
    </section>
  );
};
