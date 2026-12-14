/** Text of a rendered reply with the DOM position of every character, so speech can be highlighted. */
export interface TextMap {
  text: string;
  nodes: Array<{ node: Text; start: number; end: number }>;
}

/** UI chrome and code are not read aloud: buttons, hidden decoration and code blocks. */
const SKIPPED = 'button, [aria-hidden="true"], [data-not-spoken], .chatgpt-codeblock';

export function collectTextMap(root: HTMLElement): TextMap {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (node) => (node.parentElement?.closest(SKIPPED) && root.contains(node.parentElement.closest(SKIPPED))
      ? NodeFilter.FILTER_REJECT
      : NodeFilter.FILTER_ACCEPT)
  });
  const nodes: TextMap['nodes'] = [];
  let text = '';
  let current = walker.nextNode();
  while (current) {
    const node = current as Text;
    const value = node.data;
    if (value.trim()) {
      if (text) text += ' ';
      nodes.push({ node, start: text.length, end: text.length + value.length });
      text += value;
    }
    current = walker.nextNode();
  }
  return { text, nodes };
}

/** Range covering [start, end) of the collected text, or null when it falls outside every node. */
export function rangeFor(map: TextMap, start: number, end: number): Range | null {
  const first = map.nodes.find((entry) => start >= entry.start && start < entry.end);
  if (!first) return null;
  const last = map.nodes.find((entry) => end > entry.start && end <= entry.end) ?? first;
  const range = document.createRange();
  range.setStart(first.node, Math.min(first.node.length, Math.max(0, start - first.start)));
  range.setEnd(last.node, Math.min(last.node.length, Math.max(0, end - last.start)));
  return range;
}

const HIGHLIGHT_NAME = 'danoa-speaking';

type HighlightRegistry = { set(name: string, value: unknown): void; delete(name: string): void };

function registry(): HighlightRegistry | null {
  const api = (globalThis as unknown as { CSS?: { highlights?: HighlightRegistry } }).CSS?.highlights;
  const HighlightCtor = (globalThis as unknown as { Highlight?: new (...ranges: Range[]) => unknown }).Highlight;
  return api && HighlightCtor ? api : null;
}

/** Highlights one range with the CSS Custom Highlight API; silently does nothing where unsupported. */
export function setSpeakingHighlight(range: Range | null): void {
  const highlights = registry();
  if (!highlights) return;
  const HighlightCtor = (globalThis as unknown as { Highlight: new (...ranges: Range[]) => unknown }).Highlight;
  if (range) highlights.set(HIGHLIGHT_NAME, new HighlightCtor(range));
  else highlights.delete(HIGHLIGHT_NAME);
}
