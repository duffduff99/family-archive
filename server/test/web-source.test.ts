import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

/**
 * `useEffect(() => something())` hands React whatever something() returns, and React calls it as
 * a cleanup function. Browsers changed window.scrollTo() to return a Promise, which made the whole
 * app go blank when leaving a person's page. Braces avoid this for good.
 */
it('effects in the web app have a body in braces', () => {
  const dir = join(import.meta.dirname, '../../web/src');
  const bad = readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .filter((f) => /\.tsx?$/.test(f))
    .flatMap((f) => readFileSync(join(dir, f), 'utf8').split('\n').flatMap((line, i) => (/use(Layout)?Effect\(\(\) => [^{]/.test(line) ? [`${f}:${i + 1}`] : [])));
  expect(bad).toEqual([]);
});
