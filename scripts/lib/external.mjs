// Reels from other accounts (data/external.json, edited by Bar): client work posted on the client's page, which
// the Instagram API never returns for Bar's account (it lists only media Bar owns, collab posts included).
// They are shown like licensed-audio Reels: a poster from this repo (assets/external/) and Instagram's official
// embed on tap. They never count in the site's totals (views of another account), and have no view count unless
// Bar writes one.
import { existsSync, readFileSync } from 'node:fs';

export const EXTERNAL = 'data/external.json';

// Shortcode and the embed URL of the post's own type (/reel/ or /p/).
const parse = (permalink) => String(permalink || '').match(/instagram\.com\/(?:[\w.]+\/)?(reel|reels|p|tv)\/([\w-]+)/);

export function readExternal() {
  if (!existsSync(EXTERNAL)) return [];
  const cfg = JSON.parse(readFileSync(EXTERNAL, 'utf8'));
  return (cfg.items || []).flatMap((x, i) => {
    const m = parse(x.permalink);
    const own = !!(x.video_url && x.full_url && existsSync(x.video_url) && existsSync(x.full_url)); // files in this repo: plays on the site itself
    const code = m?.[2] || (own && /^[\w-]+$/.test(x.id || '') ? x.id : '');
    const missing = ['timestamp', 'poster_url', 'width', 'height'].filter((k) => !x[k]);
    if (!code || missing.length) {
      console.warn(`   external[${i}]: skipped (${code ? `missing ${missing.join(', ')}` : 'not an Instagram post link'})`);
      return [];
    }
    if (!existsSync(x.poster_url)) {
      console.warn(`   external[${i}] ${code}: poster ${x.poster_url} not found; skipped (make it with scripts/external-poster.mjs)`);
      return [];
    }
    const kind = m?.[1] === 'p' ? 'p' : 'reel';
    return [{
      id: `ext-${code}`, placeholder: false, external: true, owner: x.owner || '',
      permalink: x.permalink || x.full_url, timestamp: x.timestamp, caption: x.caption || '',
      ...(own
        ? { has_video: true, playback: 'file', video_url: x.video_url, full_url: x.full_url, wide: !!x.wide }
        : { has_video: false, playback: 'embed', embed_url: `https://www.instagram.com/${kind}/${code}/embed/` }),
      poster_url: x.poster_url, lqip: x.lqip || '', width: x.width, height: x.height, poster_source: 'external',
      lane: x.lane || 'ads', niche: x.niche || undefined, visible: x.visible !== false, status: 'shown',
      views: typeof x.views === 'number' ? x.views : null, likes: null,
      caption_en: x.caption_en || '',
    }];
  });
}
