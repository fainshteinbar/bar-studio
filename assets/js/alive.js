// Quiet motion below the opening: the big number is filled with a running film, the small
// drawings beside the facts move, and the process stage makes a film step by step. Everything plays only while it is on screen. Reduced motion or Save-Data:
// the stills stay.
(() => {
  if (!('IntersectionObserver' in window)) return;
  if (matchMedia('(prefers-reduced-motion: reduce)').matches || navigator.connection?.saveData) return;
  const vids = [...document.querySelectorAll('video[data-alive]')], seen = new Set();
  let held = false;
  const sync = () => vids.forEach((v) => {
    if (seen.has(v) && !held && !document.hidden) { if (!v.src) v.src = v.dataset.alive; if (v.paused) v.play().catch(() => {}); } else if (!v.paused) v.pause();
  });
  const io = new IntersectionObserver((es) => { es.forEach((e) => { const v = e.target.matches('video') ? e.target : e.target.querySelector('video[data-alive]'); seen[e.isIntersecting ? 'add' : 'delete'](v); }); sync(); }, { rootMargin: '10% 0px' });
  vids.forEach((v) => {
    v.muted = true;
    v.addEventListener('playing', () => { v.closest('.num')?.classList.add('has-film'); v.classList.add('on'); }, { once: true });
    io.observe(v.closest('.mk-stage') || v);
  });
  document.addEventListener('visibilitychange', sync);
  window.alive = { hold(on) { held = on; sync(); } };

})();

// "How it works": brief, script, picture, edit, files. The stage moves on by itself while it is on screen; a step can be
// chosen, and the button stops it. Reduced motion: it stays on the chosen step.
(() => {
  const box = document.querySelector('.make');
  if (!box || !('IntersectionObserver' in window)) return;
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches || navigator.connection?.saveData;
  const steps = [...box.querySelectorAll('.mk-step')], stage = box.querySelector('.mk-stage'), film = box.querySelector('.mk-film'), src = box.querySelector('.mk-src'), pause = box.querySelector('.mk-pause');
  const main = box.querySelector('.mk-main'), tall = box.querySelector('.mk-tall'), g = main.getContext('2d'), gt = tall.getContext('2d');
  const small = document.createElement('canvas'), gs = small.getContext('2d');
  const LONG = [3000, 3600, 3800, 4000, 3800], GRID = [10, 16, 28, 48, 96, 200];
  let at = 4, t0 = 0, last = 0, on = false, stopped = calm, raf = 0;
  const pic = () => (src.readyState > 1 ? src : film.complete && film.naturalWidth ? film : null);
  const paint = (spent) => {
    const p = pic(); if (!p) return;
    const W = main.width, H = main.height;
    // The picture sharpens from coarse blocks to the finished shot.
    const n = at === 2 && !calm ? GRID[Math.floor(spent / 2600 * GRID.length)] : 0;
    if (n) { small.width = n; small.height = Math.round(n * 9 / 16); gs.drawImage(p, 0, 0, small.width, small.height); g.imageSmoothingEnabled = false; g.drawImage(small, 0, 0, W, H); } else { g.imageSmoothingEnabled = true; g.drawImage(p, 0, 0, W, H); }
    if (at === 4) { const w = p.videoWidth || p.naturalWidth, h = p.videoHeight || p.naturalHeight, c = h * 9 / 16; gt.drawImage(p, w * 0.36 - c / 2, 0, c, h, 0, 0, tall.width, tall.height); }
  };
  const go = (i) => { at = i; t0 = performance.now(); box.dataset.step = i; steps.forEach((b, k) => b.setAttribute('aria-current', k === i ? 'step' : 'false')); box.style.setProperty('--long', LONG[i] + 'ms'); paint(0); };
  const frame = (now) => {
    raf = 0; if (!on) return;
    raf = requestAnimationFrame(frame);
    if (!stopped && now - t0 > LONG[at]) go((at + 1) % 5);
    if (now - last > 40 && (at > 1 || !stopped)) { last = now; paint(now - t0); }
  };
  const label = () => { box.classList.toggle('is-stopped', stopped); box.classList.toggle('is-paused', stopped); pause.setAttribute('aria-label', stopped ? pause.dataset.play : pause.dataset.pause); };
  steps.forEach((b, i) => b.addEventListener('click', () => { go(i); if (calm) setTimeout(() => paint(1e4), 50); }));
  pause.addEventListener('click', () => { stopped = !stopped; t0 = performance.now(); label(); if (!stopped) go(at); });
  film.addEventListener('load', () => paint(1e4));
  box.classList.add('is-live'); pause.hidden = !!calm; label(); go(calm ? 4 : 0); if (calm) paint(1e4);
  new IntersectionObserver(([e]) => { const was = on; on = e.isIntersecting && !calm; if (on && !was) { go(stopped ? at : 0); if (!raf) raf = requestAnimationFrame(frame); } }, { threshold: 0.35 }).observe(stage);
})();
