// Poster for a Reel from another account (data/external.json), from a local copy of the video.
//   node scripts/external-poster.mjs <shortcode> <video.mp4> [seconds]
// Writes assets/external/<shortcode>.webp (540 px wide) and prints the JSON fields to paste into data/external.json
// (poster_url, lqip, width, height). Without [seconds] ffmpeg picks the most representative frame of the first 8 s.
import { mkdirSync, existsSync } from 'node:fs';
import { posterFrom, probe } from './lib/media.mjs';

const [code, video, at] = process.argv.slice(2);
if (!code || !/^[\w-]+$/.test(code) || !video || !existsSync(video)) {
  console.error('Usage: node scripts/external-poster.mjs <shortcode> <video.mp4> [seconds]');
  process.exit(2);
}
mkdirSync('assets/external', { recursive: true });
const out = `assets/external/${code}.webp`;
const lqip = at ? posterFrom(video, out, { at }) : posterFrom(video, out, { pick: true });
const { w, h } = probe(out);
console.log(JSON.stringify({ poster_url: out, lqip, width: w, height: h }, null, 2));
