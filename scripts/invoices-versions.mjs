// GitHub Pages lets a browser keep every file for ten minutes, each on its own clock, so right after an
// update a page could mix old and new modules and fail to load. This gives every file an address that
// changes with its content: an import map for the modules, ?v= on the stylesheets and the first scripts.
// Usage: node scripts/invoices-versions.mjs   (after any change under invoices/js, css, vendor or config.js)
//        node scripts/invoices-versions.mjs --check   (fails when the pages are out of date)
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const DIR = 'invoices/';
const PAGES = ['index.html', 'print.html'];
const versioned = (path) => `${path}?v=${createHash('sha256').update(readFileSync(DIR + path)).digest('hex').slice(0, 10)}`;

export function withVersions(html) {
  const modules = ['config.js', ...readdirSync(DIR + 'js', { recursive: true }).map((f) => `js/${f}`).filter((f) => f.endsWith('.js')).sort()];
  const map = `<script type="importmap">${JSON.stringify({ imports: Object.fromEntries(modules.map((m) => [`./${m}`, `./${versioned(m)}`])) })}</script>`;
  if (!html.includes('<script type="importmap">')) throw new Error('The page has no import map to fill.');
  return html
    .replace(/<script type="importmap">.*?<\/script>/s, map)
    .replace(/((?:href|src|content)=")((?:css|js|vendor)\/[\w./-]+\.(?:css|js))(?:\?v=\w+)?"/g, (_, attr, path) => `${attr}${versioned(path)}"`);
}

export const stalePages = () => PAGES.filter((p) => { const html = readFileSync(DIR + p, 'utf8'); return withVersions(html) !== html; });

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const stale = stalePages();
  if (process.argv.includes('--check')) {
    if (stale.length) { console.error(`Out of date: ${stale.join(', ')}. Run node scripts/invoices-versions.mjs`); process.exit(1); }
  } else for (const p of stale) writeFileSync(DIR + p, withVersions(readFileSync(DIR + p, 'utf8')));
  console.log(stale.length ? `versions updated: ${stale.join(', ')}` : 'versions are up to date');
}
