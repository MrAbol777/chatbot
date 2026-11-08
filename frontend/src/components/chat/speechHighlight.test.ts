import { describe, expect, it } from 'vitest';
import { collectTextMap, rangeFor } from './speechHighlight';

describe('speechHighlight', () => {
  const build = () => {
    const root = document.createElement('div');
    root.innerHTML = '<p>Hello <strong>brave</strong> world</p><p>Second line</p>';
    return root;
  };

  it('collects the rendered text and skips empty nodes', () => {
    const map = collectTextMap(build());
    expect(map.text).toBe('Hello  brave  world Second line');
    expect(map.nodes.length).toBe(4);
  });

  it('maps a word offset back to a DOM range', () => {
    const map = collectTextMap(build());
    const index = map.text.indexOf('brave');
    const range = rangeFor(map, index, index + 5);
    expect(range?.toString()).toBe('brave');
    const second = map.text.indexOf('Second');
    expect(rangeFor(map, second, second + 6)?.toString()).toBe('Second');
  });

  it('skips buttons, hidden decoration and code blocks', () => {
    const root = document.createElement('div');
    root.innerHTML = '<p>Intro</p><div class="chatgpt-codeblock"><button>Copy</button><pre>let x = 1</pre></div><p>Outro <span aria-hidden="true">*</span></p>';
    expect(collectTextMap(root).text).toBe('Intro Outro ');
  });

  it('returns null for offsets between nodes', () => {
    const map = collectTextMap(build());
    expect(rangeFor(map, 9999, 10005)).toBeNull();
  });
});
