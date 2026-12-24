import { createRequire } from 'node:module';
import { expect, test } from 'vitest';

// Resolve through the actual Mobile dependency chain, including pnpm overrides.
const mobileRequire = createRequire(new URL('../package.json', import.meta.url));
const svgRequire = createRequire(mobileRequire.resolve('react-native-svg/package.json'));
const selectorPath = svgRequire.resolve('css-select');
const selectorRequire = createRequire(selectorPath);
const { selectAll, default: select } = svgRequire('css-select');
const { removeSubsets } = selectorRequire('domutils');

test('SVG selector dependency handles nested elements and attribute selectors', () => {
  const root = { type: 'tag', name: 'svg', attribs: {}, children: [], parent: null };
  const group = { type: 'tag', name: 'g', attribs: {}, children: [], parent: root };
  const path = { type: 'tag', name: 'path', attribs: { fill: 'red' }, children: [], parent: group };
  root.children.push(group);
  group.children.push(path);
  expect(select('svg g > path[fill]', root)).toEqual([path]);
  expect(selectAll('svg g > path[fill]', root)).toEqual([path]);
  expect(selectAll('path[stroke]', root)).toEqual([]);
  expect(removeSubsets([root, group, path])).toEqual([root]);
});
