import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import indexHtml from '../../index.html?raw';
import RouteLoader, { DEFAULT_ROUTE_LOADER_LABEL } from './RouteLoader';

const stripWhitespaceNodes = (node: Node) => {
  for (const child of Array.from(node.childNodes)) {
    if (child.nodeType === Node.COMMENT_NODE || (child.nodeType === Node.TEXT_NODE && !child.textContent?.trim())) {
      child.remove();
    } else {
      stripWhitespaceNodes(child);
    }
  }
  return node;
};

const readBootLoader = () => {
  const match = indexHtml.match(/<div id="root">([\s\S]*?)<\/div>\s*<div id="modal-root">/);
  if (!match) throw new Error('index.html is missing the #root boot loader');
  const template = document.createElement('template');
  template.innerHTML = match[1].split('%BASE_URL%').join(import.meta.env.BASE_URL).trim();
  return stripWhitespaceNodes(template.content).firstChild as Element;
};

describe('RouteLoader', () => {
  it('renders exactly the same markup as the pre-React loader in index.html', () => {
    const { container } = render(<RouteLoader label={DEFAULT_ROUTE_LOADER_LABEL} />);
    const reactLoader = stripWhitespaceNodes(container.cloneNode(true)).firstChild as Element;
    const bootLoader = readBootLoader();

    expect(reactLoader.outerHTML).toBe(bootLoader.outerHTML);
    expect(reactLoader.isEqualNode(bootLoader)).toBe(true);
  });

  it('announces the given label as a polite status', () => {
    render(<RouteLoader label="در حال آماده‌سازی استودیو…" />);

    const status = screen.getByRole('status');
    expect(status).toHaveAttribute('aria-live', 'polite');
    expect(status).toHaveTextContent('در حال آماده‌سازی استودیو…');
  });
});
