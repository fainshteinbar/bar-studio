// Production build for bfain.studio.
//   src/index.html + i18n/{he,en}.json + i18n/site.json + data/instagram.json
//   -> index.html (he, rtl, the site root) and en/index.html (en, ltr), sitemap.xml, robots.txt
// Zero dependencies (template engine below).
//
// Manifest: data/instagram.json (committed; written by the CI sync with media-repo URLs). MANIFEST=local uses
// data/instagram.local.json (gitignored, media/ig paths) for offline work.
// The two first-screen rail posters (the LCP image and its neighbour) are copied into assets/first/ and served
// from the site's own origin, so LCP never waits on a second connection to the media CDN.
//
// Template syntax
//   {{path}}            escaped value      {{{path}}}  raw HTML
//   {{#each path [n]}}…{{/each}}  loop (not nested); inside: {{it.x}}, {{n}} (01-based), {{i}}
//   {{#if path}}…{{/if}}  {{#unless path}}…{{/unless}}  (nestable)
import { readFileSync, writeFileSync, mkdirSync, readdirSync, existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { pitchOf, englishPitch, readTranslations } from './lib/captions.mjs';
import { compactFor } from './lib/display.mjs';
import { readNiches, readNicheCache, nicheOf, buildRows } from './lib/niches.mjs';
import { readExternal } from './lib/external.mjs';

const read = (p) => JSON.parse(readFileSync(p, 'utf8'));
const site = read('i18n/site.json');
const MANIFEST = process.env.MANIFEST === 'local' && existsSync('data/instagram.local.json') ? 'data/instagram.local.json' : 'data/instagram.json';
const manifest = read(MANIFEST);
const fixture = read('data/instagram.json');
// Logo for inlining: the delivered dark-background SVG, colours untouched; only the C2PA provenance block
// (kept in the file itself) is dropped from the inline copy, and the <svg> is made decorative inside its link.
// Defined once as a <symbol> (logo_defs) and referenced by header and footer (logo), so the paths ship once.
const LOGO_SRC = readFileSync('assets/img/bfain-logo-dark-bg.svg', 'utf8').replace(/<metadata>[\s\S]*?<\/metadata>/, '');
const LOGO_VIEWBOX = LOGO_SRC.match(/viewBox="([^"]+)"/)[1];
const LOGO_PATHS = LOGO_SRC.replace(/^[\s\S]*?<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '').trim();
const LOGO_DEFS = `<svg width="0" height="0" style="position:absolute" aria-hidden="true" focusable="false"><symbol id="bfain-logo" viewBox="${LOGO_VIEWBOX}">${LOGO_PATHS}</symbol></svg>`;
const LOGO = `<svg class="logo-svg" viewBox="${LOGO_VIEWBOX}" aria-hidden="true" focusable="false"><use href="#bfain-logo"/></svg>`;
// The header's logo carries its own shapes, so its mark (arch, square, dot) can turn over into the winking face of the e-mail signature.
const LOGO_SHAPES = LOGO_PATHS.match(/<path[^>]*?(?:\/>|><\/path>)/g);
if (LOGO_SHAPES?.length !== 5) throw new Error('logo: expected 5 shapes (B, f, arch, square, dot)');
const LOGO_LIVE = `<svg class="logo-svg logo-live" viewBox="${LOGO_VIEWBOX}" aria-hidden="true" focusable="false">${LOGO_SHAPES.slice(0, 2).join('')}<g class="lg-mark">${LOGO_SHAPES.slice(2, 4).join('')}<g class="lg-eye">${LOGO_SHAPES[4]}</g></g></svg>`;
const translations = readTranslations();
const overridesAll = existsSync('data/overrides.json') ? read('data/overrides.json') : {};
console.log(`manifest: ${MANIFEST}`);
// Reels from other accounts (data/external.json, client work on the client's page): merged into the page's list by
// date. manifest.stats is left alone, so the site's totals stay Bar's own account only.
{
  const external = readExternal();
  if (external.length) {
    overridesAll.captions_en = { ...Object.fromEntries(external.filter((x) => x.caption_en).map((x) => [x.id, x.caption_en])), ...overridesAll.captions_en };
    manifest.items = [...manifest.items, ...external].sort((a, b) => String(b.timestamp || '').localeCompare(String(a.timestamp || '')));
    console.log(`external: ${external.length} Reel(s) from other accounts (${external.map((x) => x.id).join(', ')})`);
  }
}
const langs = { he: read('i18n/he.json'), en: read('i18n/en.json') };
// Layout flag (data/niches.json): "rows" = niche rows instead of the featured Reel + grid; "grid" = the page as it
// was before the rows (the grid code below is untouched and still renders when the flag says so).
const niches = readNiches();
const nicheCache = readNicheCache();
const ROWS = niches.layout !== 'grid';
console.log(`layout: ${ROWS ? 'rows' : 'grid'}`);

// Featured = most-watched visible Reel; rail = data/overrides.json rail IDs, else the newest four others.
function pickRail(items, ov) {
  const featured = items.reduce((a, b) => ((b.views ?? -1) > (a?.views ?? -1) ? b : a), null);
  const others = items.filter((x) => x !== featured);
  const picked = (ov.rail || []).map((id) => others.find((x) => x.id === id)).filter(Boolean);
  const rail = picked.length >= 2 ? picked.concat(others.filter((x) => !picked.includes(x))).slice(0, 4) : others.slice(0, 4);
  return { featured, others, rail };
}

// Same-origin copies of the first-screen posters (downloaded from the CDN when missing; stale ones removed),
// re-encoded at 432 px (they display about 190 CSS px wide on phones) when dwebp/cwebp are available.
const shrinkPoster = (bytes, out) => {
  const tmp = join(tmpdir(), `first-${process.pid}`);
  writeFileSync(`${tmp}.webp`, bytes);
  const ok = spawnSync('dwebp', ['-quiet', `${tmp}.webp`, '-o', `${tmp}.png`]).status === 0 &&
    spawnSync('cwebp', ['-quiet', '-q', '70', '-m', '6', '-resize', '432', '0', `${tmp}.png`, '-o', out]).status === 0;
  if (!ok) writeFileSync(out, bytes);
  rmSync(`${tmp}.webp`, { force: true }); rmSync(`${tmp}.png`, { force: true });
};
const FIRST = 'assets/first';
const firstLocal = {};
{
  const want = pickRail(manifest.items.filter((it) => it.visible !== false), overridesAll).rail.slice(0, 2).filter((it) => it.poster_url);
  mkdirSync(FIRST, { recursive: true });
  const keep = new Set(want.map((it) => `${it.id}.webp`));
  for (const f of readdirSync(FIRST)) if (!keep.has(f)) rmSync(join(FIRST, f));
  for (const it of want) {
    const file = join(FIRST, `${it.id}.webp`);
    if (!existsSync(file)) {
      if (/^https?:/.test(it.poster_url)) {
        const r = await fetch(it.poster_url);
        if (!r.ok) { console.log(`   first-screen poster ${it.id}: HTTP ${r.status}, staying on the CDN`); continue; }
        shrinkPoster(Buffer.from(await r.arrayBuffer()), file);
      } else if (existsSync(it.poster_url)) {
        shrinkPoster(readFileSync(it.poster_url), file);
      } else continue;
    }
    firstLocal[it.id] = `${FIRST}/${it.id}.webp`;
  }
}

// Stylesheets are inlined: the page is one document, and an extra HTML -> CSS -> font hop before first paint
// cost about as much as the CSS itself in PageSpeed's mobile simulation. url("../x") is rebased per page.
const minCss = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s+/g, ' ').replace(/\s*([{};,>])\s*/g, '$1').replace(/:\s+/g, ':').replace(/;}/g, '}').trim();
const CSS = { base: minCss(readFileSync('assets/css/base.css', 'utf8')), site: minCss(readFileSync('assets/css/site.css', 'utf8')), guide: minCss(readFileSync('assets/css/guide.css', 'utf8')) };
const inlineCss = (css, root) => `<style>${css.replace(/url\("\.\.\//g, `url("${root}assets/`)}</style>`;

const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const get = (ctx, path) => path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), ctx);
const truthy = (v) => (Array.isArray(v) ? v.length > 0 : !!v);

function render(tpl, ctx) {
  tpl = tpl.replace(/\{\{#each ([\w.]+)(?: (\d+))?\}\}([\s\S]*?)\{\{\/each\}\}/g, (_, path, lim, inner) => {
    let arr = get(ctx, path) || [];
    if (lim) arr = arr.slice(0, +lim);
    return arr.map((it, i) => render(inner, { ...ctx, it, i, n: String(i + 1).padStart(2, '0') })).join('');
  });
  // Innermost first (the body may not contain another opening if/unless), repeated until stable, so blocks nest.
  const block = /\{\{#(if|unless) ([\w.]+)\}\}((?:(?!\{\{#(?:if|unless) )[\s\S])*?)\{\{\/\1\}\}/g;
  for (let prev = null; prev !== tpl; ) {
    prev = tpl;
    tpl = tpl.replace(block, (_, kind, path, inner) => (truthy(get(ctx, path)) === (kind === 'if') ? inner : ''));
  }
  tpl = tpl.replace(/\{\{\{([\w.]+)\}\}\}/g, (_, p) => String(get(ctx, p) ?? ''));
  tpl = tpl.replace(/\{\{([\w.@]+)\}\}/g, (m, p) => {
    const v = get(ctx, p);
    if (v === undefined) throw new Error(`Unknown template key: ${p}`);
    return esc(v);
  });
  return tpl;
}

// /guide/: copy from i18n/<lang>.json "guide", example Reels from data/overrides.json "guide". Every number is read
// from the manifest at build time, so the hourly sync keeps the guide current. A Reel that is no longer on the site
// drops out of the guide with a warning instead of failing the build (the sync must keep publishing).
const wordsHtml = (str) => str.split(' ').map((w, i) => `<span class="w"><span style="--i:${i}">${esc(w)}</span></span>`).join(' ');
function guideContext(t, lang, items, compact, mediaHtml) {
  const g = t.guide;
  const cfg = overridesAll.guide || {};
  const byId = Object.fromEntries(items.map((x) => [x.id, x]));
  // Real posters in the HTML (no JS needed) and the light 360 px films: always in the small examples, on phones elsewhere.
  const pick = (id, where) => (byId[id] && { ...byId[id], media: mediaHtml(byId[id], { native: where === 'icecream' ? 'eager' : 'lazy', railVideo: true, small: where.startsWith('rules') }) }) || (console.warn(`   guide: Reel ${id} (${where}) is not on the site; skipped`), null);
  const fill = (str, vars) => str.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m));
  const views = items.map((x) => x.views).filter((v) => v != null).sort((a, b) => a - b);
  const median = views.length % 2 ? views[(views.length - 1) / 2] : (views[views.length / 2 - 1] + views[views.length / 2]) / 2;
  const ice = pick(cfg.icecream, 'icecream');
  const hasNumbers = !!(ice?.views && median);
  const nums = hasNumbers ? { icecream: compact.format(ice.views), views: ice.views, ratio: String(Math.round(ice.views / median)) } : {};
  const rate = (x) => (x?.views ? (x.likes ?? 0) / x.views : 0);
  const topRate = Math.max(...items.map(rate));
  const pct = new Intl.NumberFormat(lang === 'he' ? 'he-IL' : 'en-US', { style: 'percent', maximumFractionDigits: 1 });
  const rules = g.rules.items.map((r, i) => ({ ...r, reel: pick(cfg.rules?.[i], `rules[${i}]`) })).filter((r) => r.reel);
  const sectors = g.sectors.items.map((sct) => {
    const reel = pick(cfg.sectors?.[sct.key], `sectors.${sct.key}`);
    if (!reel) return null;
    const likes = { likes_pct: pct.format(rate(reel)), likes_top: rate(reel) === topRate ? sct.likes_top || '' : '' };
    const shown = (cfg.hide_views || []).includes(sct.key) ? { ...reel, views_fmt: '', views_html: '' } : reel;
    return { ...sct, reel: shown, gets: fill(sct.gets, likes), wa: `https://wa.me/${site.whatsapp_number}?text=${encodeURIComponent(fill(g.sectors.want_wa, { name: sct.name }))}` };
  }).filter(Boolean);
  return {
    t: g,
    title_a: wordsHtml(g.hero.title_a),
    title_b: wordsHtml(g.hero.title_b),
    lead: hasNumbers ? fill(g.hero.lead, nums) : g.hero.lead.split('. ')[0] + '.',
    has_numbers: hasNumbers,
    film: ice,
    icecream_fmt: nums.icecream || '',
    ratio: nums.ratio || '',
    icecream_views: nums.views || 0,
    rules,
    sectors,
  };
}

const WA_ICON =
  '<svg class="wa-icon" viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" focusable="false"><path fill="currentColor" d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2Zm0 18.2a8.2 8.2 0 0 1-4.2-1.1l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2Zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8-.2-.1-.4-.1-.6.1l-.8 1c-.1.2-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.3-.4.3-.4.8-1.4.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2 5.2 5.2 0 0 0 1.1 2.7 11.8 11.8 0 0 0 4.5 4c1.7.7 2.4.8 3.2.6.5-.1 1.5-.6 1.8-1.2.2-.6.2-1.1.1-1.2l-.4-.2Z"/></svg>';

// Niche rows (PLAN.md 4.10), baked into the HTML: a section per row (h2 + a horizontal scroll-snap strip of cards).
// Each card is a button that opens the player; the poster is the whole tap target. The first row's posters load right
// after first paint, the others when their row nears the viewport (assets/js/reels.js). Views stay hidden for the
// niches in overrides.guide.hide_views (realestate), in the top row too.
const CHEVRON = '<svg viewBox="0 0 24 24" width="28" height="28" aria-hidden="true" focusable="false"><path fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" d="M9 5l7 7-7 7"/></svg>';
function rowsHtml(t, items) {
  const hide = new Set(overridesAll.guide?.hide_views || []);
  const rows = buildRows(items, niches, nicheCache);
  // Medal for a Reel that placed in a contest (data/niches.json awards): hangs over the poster's top corner.
  const medal = (place) => `<span class="medal medal-${place}" aria-hidden="true"><i></i><b>${t.lang === 'en' ? `<small>place</small>${place}` : `<small>${esc(t.rows.medal)}</small>${place}`}</b></span>`;
  const card = (it, rank) => {
    const place = niches.awards?.[it.id]?.place;
    // Under a poster: the film's short name (overrides.names). The full sentence waits in the player; a new Reel shows its sentence until it is named.
    const name = overridesAll.names?.[it.id]?.[t.lang];
    const views = hide.has(nicheOf(it, niches, nicheCache)) || (it.views ?? 0) < 1000 ? '' : it.views_fmt; // a count under 1K says nothing good
    const play = it.embed ? `data-embed="${esc(it.embed)}"` : `data-full="${it.full}"${it.wide ? ' data-wide' : ''}`;
    return `<li class="row-item${place ? ' has-medal' : ''}">` +
      (rank ? `<span class="rank" aria-hidden="true">${rank}</span>` : '') +
      `<button type="button" class="row-card" aria-label="${esc((name && name !== it.title ? `${name}: ` : '') + it.title + (place ? (t.lang === 'en' ? ` · ${t.rows.medal}` : ` · ${t.rows.medal} ${place}`) : '') + (overridesAll.labels?.[it.id]?.[t.lang] ? ` · ${overridesAll.labels[it.id][t.lang]}` : '') + (views ? ` · ${views} ${t.grid.views}` : ''))}" data-reel data-href="${esc(it.href)}" ${play} data-poster="${it.poster}" data-name="${esc(name || '')}" data-pitch="${esc(it.pitch)}" data-lang="${it.pitch_lang}" data-views="${esc(views)}" data-note="${esc(it.note)}">` +
      `<span class="row-media">${it.media}</span>` + (place ? medal(place) : '') +
      `<span class="row-meta" aria-hidden="true">` +
      (name || it.pitch ? `<span class="row-pitch" ${name ? `lang="${t.lang}"` : `lang="${it.pitch_lang}" dir="${it.pitch_dir}"`}>${esc(name || it.pitch)}</span>` : '') +
      (overridesAll.labels?.[it.id]?.[t.lang] ? `<span class="row-label">${esc(overridesAll.labels[it.id][t.lang])}</span>` : '') +
      (views ? `<span class="row-stat"><span class="ltr row-num">${views}</span> ${esc(t.grid.views)}</span>` : '') +
      `</span></button></li>`;
  };
  // Jump chips: one per row, sticky under the header (assets/js/app.js lights the row in view).
  const chips = `<nav class="chips" aria-label="${esc(t.rows.chips_label)}"><ul>` +
    rows.map((r) => `<li><a href="#row-${r.key}">${esc(t.rows.chips?.[r.key] || t.rows.titles[r.key] || r.key)}</a></li>`).join('') + '</ul></nav>';
  const unfold = rows.some((r) => r.fold) ? `<button type="button" class="pill pill-ghost unfold" hidden><span class="pill-in"><span>${esc(t.rows.unfold)}<span class="more-list">: ${esc(rows.filter((r) => r.fold).map((r) => t.rows.chips?.[r.key] || r.key).join(', '))}</span></span></span></button>` : '';
  const sp = overridesAll.spot, film = sp && items.find((x) => x.id === sp.id && x.full);
  const spot = film ? `<div class="spot" style="--bg:url(${film.lqip})"><div class="spot-film"><button type="button" aria-label="${esc(film.title)}" data-reel data-href="${esc(film.href)}" data-full="${film.full}" data-poster="${film.poster}" data-name="${esc(film.short)}" data-pitch="${esc(film.pitch)}" data-lang="${film.pitch_lang}">${film.media}</button></div>` +
    `<div class="spot-copy"><h2>${esc(sp[t.lang][0])}</h2><p>${esc(sp[t.lang][1])}</p><button type="button" class="pill pill-cream" data-reel data-href="${esc(film.href)}" data-full="${film.full}" data-poster="${film.poster}" data-name="${esc(film.short)}" data-pitch="${esc(film.pitch)}" data-lang="${film.pitch_lang}"><span class="pill-in"><svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M8 5v14l11-7z"/></svg>${esc(t.dive.watch)}</span></button></div></div>` : '';
  const inTop = new Set((rows.find((r) => r.top)?.items || []).map((x) => x.id));
  // A field opens with a film the visitor has not just seen in the top row; pinned films keep their place, the rest follow by views.
  const order = (r) => {
    const list = [...r.items].sort((a, b) => !!a.embed - !!b.embed), pins = niches.rows.find((x) => x.key === r.key)?.pins || [];
    const k = r.top || pins.includes(list[0]?.id) ? 0 : list.findIndex((x) => !inTop.has(x.id) && !x.embed);
    if (k > 0) list.unshift(...list.splice(k, 1));
    return list;
  };
  return chips + '\n' + rows.map((r, i) => {
    const id = `row-${r.key}`;
    const sub = t.rows.subs?.[r.key];
    const title = t.rows.titles[r.key] || (console.warn(`   rows: no title for "${r.key}" in i18n rows.titles`), r.key);
    const name = t.rows.chips?.[r.key] || title; // the plain name of the field leads; the creative line sits under it
    const tag = r.top ? 'ol' : 'ul';
    return `<section class="row${r.top ? ' row-top' : ''}${r.fold ? ' row-fold' : ''}" id="${id}" data-glow="${esc(r.items[0]?.lqip || '')}" aria-labelledby="${id}-title">` +
      `<div class="row-head"><div><h2 id="${id}-title" class="row-title">${esc(name)}</h2>${!title.toLowerCase().startsWith(name.toLowerCase()) ? `<p class="row-line">${esc(title)}</p>` : ''}${sub ? `<p class="row-sub">${esc(sub)}</p>` : ''}</div><a class="ul row-want" href="https://wa.me/${site.whatsapp_number}?text=${encodeURIComponent(r.top ? t.wa_prefill : t.feed.row_wa.replace('{niche}', name))}" target="_blank" rel="noopener"><span>${esc(t.feed.want)}</span>${WA_ICON}</a><span class="row-pages" aria-hidden="true"></span></div>` +
      `<div class="row-wrap">` +
      `<${tag} class="row-strip" tabindex="0" aria-labelledby="${id}-title"${i === 0 ? ' data-eager' : ''}>${(r.top ? r.items : order(r)).map((it, k) => card(it, r.top ? k + 1 : 0)).join('')}</${tag}>` +
      `<button type="button" class="row-arrow row-prev" aria-label="${esc(`${t.rows.prev}: ${title}`)}" aria-disabled="true">${CHEVRON}</button>` +
      `<button type="button" class="row-arrow row-next" aria-label="${esc(`${t.rows.next}: ${title}`)}">${CHEVRON}</button>` +
      `</div></section>` + (r.key === 'realestate' ? `<p class="row-brief"><a class="pill pill-ghost" href="#brief"><span class="pill-in">${esc(t.brief.row)}</span></a></p>` : '') + (sp?.after === r.key ? spot : '');
  }).join('\n') + unfold;
}

// page: 'home' (/, /en/) or 'guide' (/guide/, /en/guide/). root is the path back to the site root.
function context(lang, root, base, page = 'home') {
  const t = langs[lang];
  const guidePage = page === 'guide', info = t.info[page], inner = guidePage || !!info; // info: the privacy and accessibility pages
  const slug = guidePage ? t.guide.slug : info?.slug;
  const pagePath = inner ? `${slug}/` : '';
  const other = lang === 'he' ? 'en' : 'he';
  const loc = lang === 'he' ? 'he-IL' : 'en-US';
  const compact = { format: compactFor(loc) };   // the same formatter the sync uses to decide whether to commit
  const url = (p) => (/^https?:/.test(p) ? p : root + p);
  const he_home = lang === 'he' ? (inner ? '../' : './') : (inner ? '../../' : '../');
  const en_home = lang === 'he' ? (inner ? '../en/' : 'en/') : (inner ? '../' : './');
  const he_url = he_home;
  const en_url = en_home;
  const home = lang === 'he' ? he_home : en_home;
  const guide_url = guidePage ? './' : `${home === './' ? '' : home}${t.guide.slug}/`;
  const alt_page = inner ? (lang === 'he' ? `../en/${slug}/` : `../../${slug}/`) : (lang === 'he' ? 'en/' : '../');
  const navLinks = [['work', t.nav.work], ['process', t.nav.process], ['about', t.nav.about], ['faq', t.nav.faq]].map(([id, x]) => `<a href="${inner ? home : ''}#${id}">${esc(x)}</a>`).join('');
  const wa_url = `https://wa.me/${site.whatsapp_number}?text=${encodeURIComponent(guidePage ? t.guide.wa_prefill : info?.wa || t.wa_prefill)}`;
  const mail_url = `mailto:${site.email}?subject=${encodeURIComponent(info?.title || t.cta.email_subject)}`;
  const ig_url = `https://www.instagram.com/${site.instagram}/`;

  const dateFmt = new Intl.DateTimeFormat(loc, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Jerusalem' });
  // A wide film between black bars (overrides letterbox) gets its picture enlarged over a blurred fill (.lb in site.css).
  const mediaOpen = (it) => {
    const b = overridesAll.letterbox?.[it.id], pc = (x) => `${+(x * 100).toFixed(1)}%`;
    return `<span class="reel-media${b && it.lqip ? ` lb${b[2] ? ' lb-cover' : ''}` : ''}" style="aspect-ratio:${it.width}/${it.height}${b && it.lqip ? `;--t:${pc(b[0])};--b:${pc(1 - b[1])};--c:${pc(0.5 - (b[0] + b[1]) / 2)};--z:${(1.02 / (b[1] - b[0])).toFixed(2)};--lq:url(${it.lqip})` : ''}">`;
  };
  const mediaHtml = (it, { eager = false, priority = false, railVideo = false, native = '', small = false } = {}) =>
    mediaOpen(it) +
    (native
      ? `<img class="reel-poster" src="${esc(url(it.poster_url))}" width="${it.width}" height="${it.height}" alt="" decoding="async"${native === 'lazy' ? ' loading="lazy"' : ''} style="background-image:url(${it.lqip})">`
      : eager
      ? `<img class="reel-poster" src="${esc(url(firstLocal[it.id] || it.poster_url))}" width="${it.width}" height="${it.height}" alt="" decoding="async" fetchpriority="${priority ? 'high' : 'low'}" style="background-image:url(${it.lqip})">`
      : `<img class="reel-poster" src="${it.lqip || 'data:,'}" data-poster="${esc(url(it.poster_url))}" width="${it.width}" height="${it.height}" alt="" decoding="async">`) +
    (it.has_video
      ? (railVideo && !small && it.rail_url
        ? `<video class="reel-video" muted loop playsinline preload="none" data-src-portrait="${esc(url(it.rail_url))}" data-src-landscape="${esc(url(it.video_url))}" aria-hidden="true" tabindex="-1"></video>`
        : `<video class="reel-video" muted loop playsinline preload="none" data-src="${esc(url(small && it.rail_url ? it.rail_url : it.video_url))}" aria-hidden="true" tabindex="-1"></video>`)
      : '') +
    `</span>`;

  const items = manifest.items.filter((it) => it.visible !== false).map((it, i) => {
    const n = String(i + 1).padStart(2, '0');
    // English pages never show Hebrew: manual override > cached translation > English original > no pitch.
    const src = it.placeholder ? { pitch: `${t.grid.sample_title} ${n}`, more: '' } : lang === 'en' ? englishPitch(it, translations, overridesAll) : overridesAll.captions_he?.[it.id] ? { ...pitchOf(it.caption), pitch: overridesAll.captions_he[it.id] } : pitchOf(it.caption);
    const fallbackLabel = `${t.lane_names[it.lane] || t.lane_names.reels} ${n}`;
    const title = src.pitch || fallbackLabel; // accessible name: always present, always in the page language
    const pitchHe = /[\u0590-\u05FF]/.test(src.pitch);
    const media =
      mediaOpen(it) +
      `<img class="reel-poster" src="${it.lqip || 'data:,'}" data-poster="${esc(url(it.poster_url))}" width="${it.width}" height="${it.height}" alt="" decoding="async">` +
      (it.has_video
        ? `<video class="reel-video" muted loop playsinline preload="none" data-src="${esc(url(it.video_url))}" aria-hidden="true" tabindex="-1"></video>`
        : '') +
      `</span>`;
    return {
      ...it,
      n,
      title,
      media,
      lane_name: t.lane_names[it.lane] || it.lane,
      note: overridesAll.labels?.[it.id]?.[lang] || '',
      short: overridesAll.names?.[it.id]?.[lang] || '', // the film's name; the player shows it above the sentence
      views_fmt: it.views == null ? '' : compact.format(it.views),
      views_html: it.views == null ? '' : `<span class="ltr">${compact.format(it.views)}</span> ${esc(t.grid.views)}`,
      href: it.permalink,
      pitch: src.pitch,
      pitch_more: src.more,
      pitch_lang: pitchHe ? 'he' : 'en',
      pitch_dir: pitchHe ? 'rtl' : 'ltr',
      full: it.full_url || it.video_url ? esc(url(it.full_url || it.video_url)) : '', // none: the film plays from Instagram (embed)
      embed: it.playback === 'embed' && !it.has_video ? it.embed_url || '' : '',
      poster: esc(url(it.poster_url)),
      date_fmt: it.timestamp ? dateFmt.format(new Date(it.timestamp)) : '',
      media_rail: mediaHtml(it, { eager: i < 2, priority: false }),
    };
  });
  // The two first-screen rail posters (either can be the LCP image) load at high priority.
  const { featured, others, rail: railSrc } = pickRail(items, overridesAll);
  const rail = railSrc.map((x, i) => ({ ...x, media_rail: mediaHtml(x, { eager: i < 2, priority: i < 2, railVideo: true }) }));
  // Opening films (data/overrides.json stage): one at a time, full height; clips and first frames live in assets/stage.
  const stageFiles = (id) => ['mp4', 'webp', 'lq.webp'].every((x) => existsSync(`assets/stage/${id}.${x}`));
  const stagePicked = (overridesAll.stage || []).filter((s) => stageFiles(s.id)).map((s) => ({ ...items.find((x) => x.id === s.id), s })).filter((x) => x.id);
  const stage = (stagePicked.length >= 2 ? stagePicked : []).map((x, i) => {
    const f = `assets/stage/${x.id}`;
    const full = existsSync(`${f}.w.mp4`) && existsSync(`${f}.w.webp`); // a 16:9 cut: fills the whole stage from 900 px
    const src = `src="${esc(url(`${f}.webp`))}"`;
    return { ...x, on: i === 0, label: x.s[lang], hold: Math.round(x.s.seconds * 1000), full_stage: full, clip_w: full ? esc(url(`${f}.w.mp4`)) : '', clip: esc(url(`${f}.mp4`)),
      glow: `data:image/webp;base64,${readFileSync(`${f}.lq.webp`).toString('base64')}`,
      img: (full ? `<picture><source media="(min-width: 900px)" ${i ? 'data-' : ''}srcset="${esc(url(`${f}.w.webp`))}" width="1600" height="900">` : '') + `<img ${i ? `data-${src}` : `${src} fetchpriority="high"`} width="720" height="1280" alt="" decoding="async">` + (full ? '</picture>' : '') };
  });
  // Opening journey (data/overrides.json dive): the scroll goes through a circle in each film into the next (assets/js/dive.js).
  const divePicked = (overridesAll.dive || []).filter((s) => existsSync(`assets/dive/${s.file}.mp4`) && existsSync(`assets/dive/${s.file}.webp`)).map((s) => ({ ...items.find((x) => x.id === s.id), s })).filter((x) => x.id);
  const dive = (divePicked.length >= 2 ? divePicked : []).map((x, i) => ({ ...x, k: i, on: i === 0, name: x.s[lang][0], short: x.s[lang][0], line: x.s[lang][1].replace('{views}', x.views_fmt.replace(/\u200f/g, '')) }));
  const dive_json = JSON.stringify(dive.map(({ s }) => ({ v: url(`assets/dive/${s.file}.mp4`), p: url(`assets/dive/${s.file}.webp`), w: s.size[0], h: s.size[1], c: s.circle.slice(0, 2), r: s.circle[2], f: s.focus })));
  // The wall: every film, the most watched first; the films of the journey lead.
  const wall = dive.length ? [...dive, ...[...items].sort((a, b) => (b.views || 0) - (a.views || 0)).filter((x) => !dive.some((d) => d.id === x.id))] : [];
  // Moving tiles use the small row clips; films between black bars are enlarged to fill their tile (overrides letterbox).
  wall.forEach((x) => {
    const b = overridesAll.letterbox?.[x.id];
    x.rail_src = x.rail_url && !x.embed ? url(x.rail_url) : '';
    x.crop = b ? ` class="tl${b[2] ? ' tl-cover' : ''}" style="--z:${(1.02 / (b[1] - b[0])).toFixed(2)};--c:${((0.5 - (b[0] + b[1]) / 2) * 100).toFixed(1)}%"` : '';
  });
  const featuredCtx = featured && { ...featured, media_big: mediaHtml(featured, {}) };
  const words = (str) => str.split(' ').map((w, i) => `<span class="w"><span style="--i:${i}">${esc(w)}</span></span>`).join(' ');
  t.brief.q.forEach((x, i) => { x.html = x.options.map((o) => `<label><input type="radio" name="q${i}" value="${esc(o)}"><span>${esc(o)}</span></label>`).join(''); });
  t.lang = lang;
  // The five steps share one picture from a film: lines, blocks, then the film itself (assets/process).
  // "How it works": one stage where a film is made in front of the visitor, step by step (assets/js/alive.js).
  // Without scripts it shows the finished film.
  const mk = t.process.make, q = t.brief.q;
  t.process.stage = `<img class="mk-film" src="${root}assets/process/film.webp" width="1600" height="900" alt="" loading="lazy" decoding="async"><canvas class="mk-main" width="960" height="540"></canvas><canvas class="mk-tall" width="304" height="540"></canvas>` +
    `<div class="mk-brief">${[q[0].options[0], q[1].options[1], q[2].options[1]].map((x, i) => `<span style="--n:${i}"><small>${esc(q[i].label)}</small>${esc(x)}</span>`).join('')}</div>` +
    `<div class="mk-script"><p>${mk.script.map(([a, b], i) => `<span style="--n:${i}"><b class="ltr">${a}</b><i>${esc(b)}</i></span>`).join('')}</p></div>` +
    `<div class="mk-edit"><em>${esc(mk.caption)}</em><div class="mk-wave">${Array.from({ length: 56 }, (_, i) => `<i style="--h:${(0.25 + 0.75 * Math.abs(Math.sin(i * 1.7) * Math.cos(i * 0.43))).toFixed(2)}"></i>`).join('')}<u></u></div></div>` +
    `<div class="mk-out"><small>${esc(mk.wide)} 16:9</small><small>${esc(mk.tall)} 9:16</small></div>` +
    `<video class="mk-src" data-alive="${root}assets/process/film.mp4" muted loop playsinline preload="none" tabindex="-1"></video>`;
  // Three small drawings that move in a slow loop: a camera that is not needed, a page that gets its approval, a frame that turns.
  const icon = (n, body) => `<svg class="fi fi-${n}" viewBox="0 0 64 64" width="64" height="64" aria-hidden="true" focusable="false">${body}</svg>`;
  const ICONS = [
    icon('cam', '<rect x="6" y="19" width="36" height="27" rx="5"/><path d="M42 29l14-8v23l-14-8"/><circle class="rec" cx="15" cy="28" r="3"/><path class="cut" pathLength="1" d="M8 57L56 9"/>'),
    icon('ok', '<path d="M40 55H16a5 5 0 0 1-5-5V13a5 5 0 0 1 5-5h24a5 5 0 0 1 5 5v18"/><path class="ln" style="--n:0" pathLength="1" d="M37 19H19"/><path class="ln" style="--n:1" pathLength="1" d="M37 28H19"/><path class="ln" style="--n:2" pathLength="1" d="M31 37H19"/><g class="stamp"><circle cx="46" cy="46" r="11"/><path class="tick" pathLength="1" d="M41 46.500l3.600 3.600 7-7.600"/></g>'),
    icon('out', '<rect class="turn" x="19" y="8" width="26" height="48" rx="5"/><path class="tri" d="M28.500 24.500v15l12-7.500z"/>'),
  ];
  t.intro.facts.forEach((x, i) => { x.clip = ICONS[i] || ''; });
  const rows_html = ROWS ? rowsHtml(t, items) : '';

  const h = manifest.hero || { landscape: { poster_url: '', video_url: '', width: 16, height: 9 }, portrait: { poster_url: '', video_url: '', width: 9, height: 16 } };
  const heroImg = (v, prio) =>
    `<img class="reel-poster" src="${esc(url(v.poster_url))}" width="${v.width}" height="${v.height}" alt="" decoding="async"${prio ? ' fetchpriority="high"' : ' loading="lazy"'}>`;
  const heroVideo = (attrs) => `<video class="reel-video" muted loop playsinline preload="none" data-hero ${attrs} aria-hidden="true" tabindex="-1"></video>`;
  const hero = {
    landscape:
      `<span class="reel-media hero-media" role="img" aria-label="${esc(t.a11y.hero_video)}">${heroImg(h.landscape, true)}` +
      heroVideo(`data-src="${esc(url(h.landscape.video_url))}"`) + `</span>`,
    portrait:
      `<span class="reel-media hero-media" role="img" aria-label="${esc(t.a11y.hero_video)}">${heroImg(h.portrait, true)}` +
      heroVideo(`data-src="${esc(url(h.portrait.video_url))}"`) + `</span>`,
    responsive:
      `<span class="reel-media hero-media" role="img" aria-label="${esc(t.a11y.hero_video)}"><picture>` +
      `<source media="(max-aspect-ratio: 1/1)" srcset="${esc(url(h.portrait.poster_url))}" width="${h.portrait.width}" height="${h.portrait.height}">` +
      `${heroImg(h.landscape, true)}</picture>` +
      heroVideo(`data-src-portrait="${esc(url(h.portrait.video_url))}" data-src-landscape="${esc(url(h.landscape.video_url))}"`) +
      `</span>`,
  };

  const SITE = site.site_url;
  const pageUrl = `${SITE}${lang === 'he' ? '' : 'en/'}${pagePath}`;
  const ogImage = `${SITE}assets/img/og-${guidePage ? 'guide-' : ''}${lang}.jpg`;
  const meta = guidePage ? t.guide.meta : info ? { title: `${info.title} | ${site.brand}`, description: info.description, og_alt: t.meta.og_alt } : t.meta;
  const mediaOrigin = (() => { try { return new URL(manifest.media_base_url || '').origin; } catch { return ''; } })();
  const jsonld = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'ProfessionalService', '@id': `${SITE}#studio`, name: site.brand, url: SITE,
        logo: `${SITE}favicon-512.png`, image: ogImage, description: t.meta.description,
        email: site.email, telephone: `+${site.whatsapp_number}`, areaServed: ['IL', 'Worldwide'],
        founder: { '@type': 'Person', '@id': `${SITE}#bar`, name: site.person, jobTitle: lang === 'he' ? 'קריאייטיב דיירקטור, וידאו AI' : 'Creative director, AI video', sameAs: [`https://www.instagram.com/${site.instagram}/`] },
        sameAs: [`https://www.instagram.com/${site.instagram}/`],
      },
      { '@type': 'WebSite', '@id': `${SITE}#site`, url: SITE, name: site.brand, inLanguage: ['he', 'en'], publisher: { '@id': `${SITE}#studio` } },
      { '@type': 'WebPage', url: pageUrl, name: meta.title, inLanguage: lang, isPartOf: { '@id': `${SITE}#site` }, about: { '@id': `${SITE}#studio` } },
    ],
  };
  const head = [
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">',
    `<title>${esc(meta.title)}</title>`,
    `<meta name="description" content="${esc(meta.description)}">`,
    `<link rel="canonical" href="${pageUrl}">`,
    `<link rel="alternate" hreflang="he" href="${SITE}${pagePath}">`,
    `<link rel="alternate" hreflang="en" href="${SITE}en/${pagePath}">`,
    `<link rel="alternate" hreflang="x-default" href="${SITE}${pagePath}">`,
    mediaOrigin ? `<link rel="preconnect" href="${mediaOrigin}">` : '',
    `<meta property="og:type" content="website">`,
    `<meta property="og:site_name" content="${esc(site.brand)}">`,
    `<meta property="og:url" content="${pageUrl}">`,
    `<meta property="og:title" content="${esc(meta.title)}">`,
    `<meta property="og:description" content="${esc(meta.description)}">`,
    `<meta property="og:image" content="${ogImage}">`,
    '<meta property="og:image:width" content="1200">',
    '<meta property="og:image:height" content="630">',
    `<meta property="og:image:alt" content="${esc(meta.og_alt)}">`,
    `<meta property="og:locale" content="${t.meta.og_locale}">`,
    `<meta property="og:locale:alternate" content="${langs[other].meta.og_locale}">`,
    '<meta name="twitter:card" content="summary_large_image">',
    `<meta name="twitter:image" content="${ogImage}">`,
    '<meta name="theme-color" content="#07071C">',
    `<link rel="icon" href="${root}favicon.ico" sizes="any">`,
    `<link rel="icon" type="image/png" sizes="32x32" href="${root}favicon-32x32.png">`,
    `<link rel="apple-touch-icon" href="${root}apple-touch-icon.png">`,
    inlineCss(CSS.base, root),
    `<script type="application/ld+json">${JSON.stringify(jsonld).replace(/</g, '\\u003c')}</script>`,
  ].filter(Boolean).join('\n');

  const sample = manifest.placeholder || manifest.stats.views_sample ? `<span class="sample-tag">${esc(t.proof.sample_tag)}</span>` : '';
  return {
    t,
    site,
    lang,
    dir: t.dir,
    he: lang === 'he',
    en: lang === 'en',
    subset: lang === 'he' ? 'hebrew' : 'latin',
    root,
    base,
    he_url,
    en_url,
    alt_url: lang === 'he' ? en_url : he_url,
    alt_lang: other,
    head,
    wa_url,
    mail_url,
    ig_url,
    wa_icon: WA_ICON,
    items,
    hero,
    placeholder: !!manifest.placeholder,
    sample,
    rail,
    // Visit counting (Umami, no cookies): only when i18n/site.json umami_website_id is filled. Events: assets/js/app.js track().
    analytics: site.umami_website_id ? `<script>addEventListener('load',function(){var s=document.createElement('script');s.src='https://cloud.umami.is/script.js';s.dataset.websiteId='${esc(site.umami_website_id)}';s.dataset.domains='${new URL(site.site_url).hostname}';s.onload=function(){dispatchEvent(new Event('umami'))};document.head.append(s)})</script>\n` : '',
    stage, dive, dive_json, wall, dive_first: dive[0] ? url(`assets/dive/${dive[0].s.file}.webp`) : '',
    wall_a: t.dive.wall.replace('{n}', wall.length),
    stage_first: stage[0] ? `--pic:url(${url(`assets/stage/${stage[0].id}.webp`)});--picw:url(${url(`assets/stage/${stage[0].id}${stage[0].full_stage ? '.w' : ''}.webp`)})` : '',
    featured: featuredCtx,
    rows_layout: ROWS,
    rows_html,
    faq: (t.faq?.items || []).filter((x) => x.a && !x.pending).map((x, i) => ({ ...x, open: i ? '' : 'open' })),
    others,
    hero_words_a: words(t.hero.title_a),
    hero_words_b: words(t.hero.title_b),
    updated_fmt: manifest.generated_at ? dateFmt.format(new Date(manifest.generated_at)) : '',
    stats: {
      top_views_fmt: featured?.views != null ? compact.format(featured.views) : '',
      top_views: featured?.views ?? 0,
      total_views: manifest.stats.total_views ?? fixture.stats.total_views,
      total_videos: manifest.stats.total_videos,
      total_views_fmt: compact.format(manifest.stats.total_views ?? fixture.stats.total_views),
    },
    site_css: inlineCss(CSS.site, root),
    skip: `<a class="skip-link" href="#main">${esc(t.a11y.skip)}</a>`,
    logo: LOGO, logo_big: `<svg viewBox="${LOGO_VIEWBOX}" role="img" aria-label="bfain.studio">${LOGO_PATHS}</svg>`,
    logo_defs: LOGO_DEFS, logo_live: LOGO_LIVE,
    home_url: lang === 'he' ? he_home : en_home,
    guide_url,
    guide_css: guidePage ? inlineCss(CSS.guide, root) : '',
    g: guidePage ? guideContext(t, lang, items, compact, mediaHtml) : null,
    motion: `<button type="button" class="motion" hidden aria-label="${esc(t.stage.pause)}" data-play="${esc(t.stage.play)}" data-pause="${esc(t.stage.pause)}"><svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path class="p1" fill="currentColor" d="M7 5h4v14H7zM13 5h4v14h-4z"/><path class="p2" fill="currentColor" d="M8 5v14l11-7z"/></svg></button>`,
    footer: `<footer class="foot"><nav class="foot-nav" aria-label="${esc(t.footer.nav)}">${navLinks}<a href="${guide_url}">${esc(t.footer.guide)}</a><a href="${esc(site.shop_url)}" target="_blank" rel="noopener">${esc(t.footer.shop)}<span class="sr-only"> (${esc(t.footer.new_tab)})</span></a></nav>` +
      `<div class="foot-talk"><a href="${esc(wa_url)}" target="_blank" rel="noopener">WhatsApp</a><a href="${esc(mail_url)}"><bdi dir="ltr">${esc(site.email)}</bdi></a><a href="${ig_url}" target="_blank" rel="noopener">Instagram</a></div>` +
      `<p class="foot-small"><span>${esc(t.footer.copy)}</span><a href="${home === './' ? '' : home}${t.info.privacy.slug}/">${esc(t.footer.privacy)}</a><a href="${home === './' ? '' : home}${t.info.accessibility.slug}/">${esc(t.footer.access)}</a></p></footer>`,
    privacy_url: `${home === './' ? '' : home}${t.info.privacy.slug}/`,
    info: info && { title: info.title, updated: t.info.updated, parts: info.parts.map(([h, p]) => ({ h, p: esc(p).replace('{mail}', `<a href="${esc(mail_url)}"><bdi dir="ltr">${esc(site.email)}</bdi></a>`).replace('{wa}', `<a href="${esc(wa_url)}" target="_blank" rel="noopener">WhatsApp</a>`) })) },
    lang_toggle: `<a class="lang-toggle" href="${alt_page}" hreflang="${other}" lang="${other}">${esc(t.nav.lang_switch)}<span class="sr-only"> · ${esc(t.a11y.lang_switch_label)}</span></a>`,
    wa_float: `<a class="wa-float" href="${esc(wa_url)}" target="_blank" rel="noopener" aria-label="${esc(t.a11y.wa_float)}">${WA_ICON}<span class="wa-float-label">${esc(t.promise)}</span></a>`,
    email_ltr: `<bdi dir="ltr">${esc(site.email)}</bdi>`,
    scripts: `<script src="${root}assets/js/reels.js" defer></script>`,
    // Adobe Fonts kit (Narkiss Hadash Condensed). Text paints in the width-matched fallback, then swaps
    // (font-display: swap is set in the kit's project settings). The fallback is built from the site's own
    // fonts, not local() ones, so it wraps the same on every OS (PageSpeed runs on Linux, which has no Arial):
    // bold Narkiss is 0.70x Noto Sans Hebrew and 0.62x DM Sans in width (measured). Until those two fallback
    // files are in (about 0.1 s, at most 1.2 s), html.fl keeps the hero copy hidden: painted in a system font
    // first, the bottom-aligned headline wrapped differently and the whole block jumped (desktop CLS 0.3).
    typekit: [
      '<link rel="preconnect" href="https://use.typekit.net" crossorigin>',
      '<link rel="preconnect" href="https://use.typekit.net">',
      '<link rel="preconnect" href="https://p.typekit.net">',
      // Requested after the load event and the first paint: PageSpeed's simulation charges any request that
      // starts before first paint (the kit CSS, p.typekit.net, two font files on two more origins) to FCP and
      // LCP, and on slow CPUs the font swap relayout would compete with the first frame.
      '<script>(function(){function k(){var l=document.createElement("link");l.rel="stylesheet";l.href="https://use.typekit.net/gce3kmw.css";document.head.appendChild(l)}' +
        'function w(){if(performance.getEntriesByType("paint").length)return k();try{new PerformanceObserver(function(l,o){o.disconnect();k()}).observe({type:"paint",buffered:true})}catch(e){setTimeout(k,500)}}' +
        'if(document.readyState==="complete")w();else addEventListener("load",w,{once:true})})()</script>',
      '<noscript><link rel="stylesheet" href="https://use.typekit.net/gce3kmw.css"></noscript>',
      `<style>@font-face{font-family:"Narkiss Fallback";font-weight:100 900;src:url("${root}assets/fonts/noto-sans-hebrew-var-hebrew.woff2") format("woff2");unicode-range:U+0590-05FF,U+FB1D-FB4F;size-adjust:70.5%;ascent-override:122%;descent-override:49%;line-gap-override:0%}` +
        `@font-face{font-family:"Narkiss Fallback";font-weight:100 900;src:url("${root}assets/fonts/dm-sans-latin-600.woff2") format("woff2");unicode-range:U+0000-00FF,U+2000-206F,U+20AC,U+2122,U+2212;size-adjust:62%;ascent-override:139%;descent-override:56%;line-gap-override:0%}</style>`,
      '<script>(function(){var d=document.documentElement,f=document.fonts,x=function(){d.classList.remove("fl")};d.classList.add("fl");setTimeout(x,1200);' +
        'if(f&&f.load)Promise.all([f.load(\'800 1em "Narkiss Fallback"\',"AI"),f.load(\'800 1em "Narkiss Fallback"\',"\u05d0")]).then(x,x);else x()})()</script>',
    ].join('\n'),
  };
}

// Narkiss Hadash draws the Hebrew gershayim and geresh (״ ׳) low, in the middle of the letters, so a word like נדל״ן looks
// broken. Its straight marks sit at letter height. Scripts (JSON) and styles are left alone.
const quoteMarks = (html) => html.split(/(<(?:script|style)\b[\s\S]*?<\/(?:script|style)>)/).map((x, i) => (i % 2 ? x : x.replace(/״/g, '&quot;').replace(/׳/g, '&#39;'))).join('');
const tpl = readFileSync('src/index.html', 'utf8');
writeFileSync('index.html', quoteMarks(render(tpl, context('he', '', ''))));
mkdirSync('en', { recursive: true });
writeFileSync(join('en', 'index.html'), quoteMarks(render(tpl, context('en', '../', '../'))));

const guideTpl = readFileSync('src/guide.html', 'utf8');
for (const lang of ['he', 'en']) {
  const dir = lang === 'he' ? langs.he.guide.slug : join('en', langs.en.guide.slug);
  const root = lang === 'he' ? '../' : '../../';
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'index.html'), quoteMarks(render(guideTpl, context(lang, root, root, 'guide'))));
}

// Privacy and accessibility, he and en.
const infoTpl = readFileSync('src/info.html', 'utf8'), INFO = ['privacy', 'accessibility'];
for (const lang of ['he', 'en']) for (const page of INFO) {
  const dir = lang === 'he' ? page : join('en', page), root = lang === 'he' ? '../' : '../../';
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'index.html'), quoteMarks(render(infoTpl, context(lang, root, root, page))));
}

const SITE = site.site_url;
// A wrong address: GitHub Pages serves this page from any depth, so its links are absolute.
const lost = (l) => langs[l].footer;
writeFileSync('404.html', quoteMarks(`<!doctype html><html lang="he" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><meta name="theme-color" content="#07071C"><title>404 | ${site.brand}</title><link rel="icon" href="${SITE}favicon.ico"><link rel="stylesheet" href="https://use.typekit.net/gce3kmw.css"><style>` +
  `@font-face{font-family:"Noto Sans Hebrew";src:url(${SITE}assets/fonts/noto-sans-hebrew-var-hebrew.woff2) format("woff2");font-weight:100 900;font-display:swap}*{box-sizing:border-box}body{margin:0;min-height:100svh;display:flex;flex-direction:column;padding:14px 16px 64px;background:#07071C;color:#F4F0E8;font:500 18px/1.5 "Noto Sans Hebrew",system-ui,sans-serif}main{margin:auto 0;display:grid;justify-items:start}svg{display:block;height:30px}h1{margin:0 0 32px;font:800 clamp(56px,11vw,150px)/.92 "narkiss-hadash-condensed", "Narkiss Fallback", "Hebrew", sans-serif;max-width:9ch;text-wrap:balance}.go{display:inline-flex;align-items:center;min-height:60px;padding:0 34px;border-radius:99px;background:#00C2FF;color:#07071C;font-weight:700;font-size:1.15rem;text-decoration:none;transition:background-color .2s}.go:hover{background:#F4F0E8}.en{margin:28px 0 0;font-size:15px;color:#C9C6C4}.en a{color:#F4F0E8;text-underline-offset:4px}a:focus-visible{outline:3px solid #F4F0E8;outline-offset:4px;border-radius:8px}@media(min-width:900px){body{padding:17px 48px 64px}svg{height:34px}}</style></head>` +
  `<body><a href="${SITE}" aria-label="${site.brand}" style="align-self:flex-start"><svg viewBox="${LOGO_VIEWBOX}" aria-hidden="true">${LOGO_PATHS}</svg></a><main><h1>${lost('he').missing.replace('.', '')}</h1><a class="go" href="${SITE}">${lost('he').back}</a><p class="en" lang="en" dir="ltr">${lost('en').missing} <a href="${SITE}en/">${lost('en').back}</a></p></main></body></html>\n`));
const today = new Date().toISOString().slice(0, 10);
const alt = `<xhtml:link rel="alternate" hreflang="he" href="${SITE}"/><xhtml:link rel="alternate" hreflang="en" href="${SITE}en/"/><xhtml:link rel="alternate" hreflang="x-default" href="${SITE}"/>`;
const altGuide = `<xhtml:link rel="alternate" hreflang="he" href="${SITE}${langs.he.guide.slug}/"/><xhtml:link rel="alternate" hreflang="en" href="${SITE}en/${langs.en.guide.slug}/"/><xhtml:link rel="alternate" hreflang="x-default" href="${SITE}${langs.he.guide.slug}/"/>`;
writeFileSync('sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">
  <url><loc>${SITE}</loc><lastmod>${today}</lastmod>${alt}</url>
  <url><loc>${SITE}en/</loc><lastmod>${today}</lastmod>${alt}</url>
  <url><loc>${SITE}${langs.he.guide.slug}/</loc><lastmod>${today}</lastmod>${altGuide}</url>
  <url><loc>${SITE}en/${langs.en.guide.slug}/</loc><lastmod>${today}</lastmod>${altGuide}</url>
${INFO.flatMap((p) => [`${SITE}${p}/`, `${SITE}en/${p}/`]).map((u) => `  <url><loc>${u}</loc></url>`).join('\n')}
</urlset>
`);
writeFileSync('robots.txt', `User-agent: *\nAllow: /\n\nSitemap: ${SITE}sitemap.xml\n`);
console.log(`built index.html (he) + en/index.html, guide/ + en/guide/, sitemap.xml, robots.txt from ${MANIFEST}`);
