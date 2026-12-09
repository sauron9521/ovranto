import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fromMarkdown } from 'mdast-util-from-markdown';
import { describe, test } from 'vitest';

const root = fileURLToPath(new URL('../', import.meta.url));
const index = 'docs/README.md';

function nodes(tree) {
  const result = [];
  const pending = [tree];
  while (pending.length) {
    const node = pending.pop();
    result.push(node);
    for (let i = (node.children?.length ?? 0) - 1; i >= 0; i--) {
      pending.push(node.children[i]);
    }
  }
  return result;
}

function trackedDirectories(files) {
  const directories = new Set(['.']);
  for (const file of files) {
    let directory = posix.dirname(file);
    while (!directories.has(directory)) {
      directories.add(directory);
      directory = posix.dirname(directory);
    }
  }
  return directories;
}

function relativeTarget(file, url) {
  if (/^(?:[a-z][a-z\d+.-]*:|\/|#)/i.test(url)) return null;
  const path = url.split(/[?#]/, 1)[0];
  if (!path) return null;
  return posix.normalize(posix.join(posix.dirname(file), decodeURIComponent(path)));
}

function createInspection(files, read) {
  const tracked = new Set(files);
  const directories = trackedDirectories(files);
  const markdown = files.filter((file) => /\.md$/i.test(file));
  const markdownSet = new Set(markdown);
  const cache = new Map();

  function inspectFile(file) {
    if (cache.has(file)) return cache.get(file);
    const errors = [];
    const ast = nodes(fromMarkdown(read(file)));
    const definitions = new Map();
    for (const node of ast) {
      if (node.type === 'definition' && !definitions.has(node.identifier)) {
        definitions.set(node.identifier, node.url);
      }
    }
    const edges = new Set();
    for (const node of ast) {
      const url = ['link', 'image'].includes(node.type)
        ? node.url
        : ['linkReference', 'imageReference'].includes(node.type)
          ? definitions.get(node.identifier)
          : undefined;
      if (url === undefined) continue;
      try {
        const target = relativeTarget(file, url);
        if (target === null) continue;
        const path = target.replace(/\/$/, '');
        const directory = directories.has(path);
        if (!tracked.has(path) && !directory) {
          errors.push(`${file}:${node.position.start.line}: missing tracked target ${url}`);
        } else if (node.type === 'link' || node.type === 'linkReference') {
          if (tracked.has(path)) edges.add(path);
          else {
            const readme = posix.join(path, 'README.md');
            if (tracked.has(readme)) edges.add(readme);
          }
        }
      } catch {
        errors.push(`${file}:${node.position.start.line}: invalid relative URL ${url}`);
      }
    }
    const result = { errors, edges };
    cache.set(file, result);
    return result;
  }

  function inspectLinks(batch = markdown) {
    return batch.flatMap((file) => inspectFile(file).errors);
  }

  function unreachable() {
    const reached = new Set();
    const pending = [index];
    while (pending.length) {
      const file = pending.pop();
      if (reached.has(file) || !markdownSet.has(file)) continue;
      reached.add(file);
      pending.push(...inspectFile(file).edges);
    }
    return markdown.filter((file) => file.startsWith('docs/') && !reached.has(file));
  }

  return { markdown, inspectLinks, unreachable };
}

function inspect(files, read) {
  const inspection = createInspection(files, read);
  return { errors: inspection.inspectLinks(), unreachable: inspection.unreachable() };
}

function fixture(entries) {
  return inspect(Object.keys(entries), (file) => entries[file]);
}

test('Markdown links resolve, including references, escaped spaces, images and directories', () => {
  const result = fixture({
    [index]:
      '[Guide][g] · [Directory](nested/) · ![Logo](../assets/logo.png)\n\n[g]: guide%20one.md#section\n\n`[fake](missing.md)`\n\n```md\n[example](missing.md)\n```\n\n[external](https://example.org/missing) [anchor](#heading)',
    'docs/guide one.md': '# Guide',
    'docs/nested/README.md': '# Nested',
    'assets/logo.png': '',
  });
  assert.deepEqual(result, { errors: [], unreachable: [] });
});

test('missing tracked targets and disconnected documentation fail independently', () => {
  const result = fixture({
    [index]: '[Broken](Missing.md) [Outside](../../outside.md) [Bad encoding](%ZZ.md)',
    'docs/missing.md': '# Case-sensitive name',
    'docs/orphan.md': '[Other](missing.md)',
  });
  assert.equal(result.errors.length, 3);
  assert.deepEqual(result.unreachable.sort(), ['docs/missing.md', 'docs/orphan.md']);
});

test('directory lookup preserves exact tracked prefixes, nested README reachability and root links', () => {
  const result = fixture({
    [index]:
      '[Root](../) [Nested](nested/deep/) [Prefix](nest/) [Case](Nested/) [No README](../assets/icons/) [Reference][ref]\n\n[ref]: nested/deep/README.md',
    'docs/nested/deep/README.md': '# Nested',
    'assets/icons/logo.svg': '',
  });
  assert.equal(result.errors.length, 2);
  assert.ok(result.errors[0].includes('nest/'));
  assert.ok(result.errors[1].includes('Nested/'));
  assert.deepEqual(result.unreachable, []);
});

test('nested references preserve traversal and first definition semantics', () => {
  const result = fixture({
    [index]: '> - [First][ref] and **[Missing](missing.md)**\n\n[ref]: good.md\n[ref]: absent.md',
    'docs/good.md': '# Good',
  });
  assert.equal(result.errors.length, 1);
  assert.ok(result.errors[0].includes('missing.md'));
  assert.deepEqual(result.unreachable, []);
});

test('global reachability works independently of link-batch execution order', () => {
  const entries = {
    [index]: '[Middle](middle.md)',
    'docs/middle.md': '[Leaf](leaf.md)',
    'docs/leaf.md': '# Leaf',
    'docs/orphan.md': '[Broken](missing.md)',
  };
  const reads = new Map();
  const inspection = createInspection(Object.keys(entries), (file) => {
    reads.set(file, (reads.get(file) ?? 0) + 1);
    return entries[file];
  });
  assert.deepEqual(inspection.unreachable(), ['docs/orphan.md']);
  assert.equal(inspection.inspectLinks(['docs/orphan.md']).length, 1);
  assert.deepEqual(inspection.inspectLinks(['docs/leaf.md', 'docs/middle.md', index]), []);
  assert.deepEqual([...reads.values()], [1, 1, 1, 1]);
});

describe('tracked Markdown documentation', () => {
  const files = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' })
    .split('\0')
    .filter(Boolean);
  const inspection = createInspection(files, (file) =>
    readFileSync(new URL('../' + file, import.meta.url), 'utf8'),
  );
  const batchSize = 24;

  test('documentation index is tracked', () => {
    assert.ok(files.includes(index), 'Documentation index is missing');
  });

  // Bound the amount of Markdown parsing within each default five-second
  // test budget. The global graph is still built from all relevant links.
  // Cache only per-file results; the reachability test can run on its own.
  for (let start = 0; start < inspection.markdown.length; start += batchSize) {
    const batch = inspection.markdown.slice(start, start + batchSize);
    test('relative targets exist: batch ' + (start / batchSize + 1), () => {
      assert.deepEqual(inspection.inspectLinks(batch), [], 'Broken relative Markdown links');
    });
  }

  test('every document is reachable from its owning index', () => {
    assert.deepEqual(inspection.unreachable(), [], 'Link each document from its owning index');
  });
});
