import { expect, test } from 'vitest';
import config from '../next.config.ts';

test('private Next.js build artifacts stay in the default non-public output directory', () => {
  // GHSA-rq6j-fh97-5944: custom public build output can expose private artifacts.
  expect(config.distDir ?? '.next').toBe('.next');
});
