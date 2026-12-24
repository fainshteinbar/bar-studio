// Quiet motion below the opening: the big number is filled with a running film, the small
// drawings beside the facts move, and the process stage makes a film step by step. Everything plays only while it is on screen. Reduced motion or Save-Data:
// the stills stay.
(() => {
  if (!('IntersectionObserver' in window)) return;
  if (matchMedia('(prefers-reduced-motion: reduce)').matches || navigator.connection?.saveData) return;
  const vids = [...document.querySelectorAll('video[data-alive]')], seen = new Set();
  let held = false;
  const sync = () => vids.forEach((v) => {
    if (seen.has(v) && !held && !document.hidden) { if (!v.src) v.src = v.dataset.alive; if (v.paused) v.play().catch(() => {}); } else v.pause();
  });
  const io = new IntersectionObserver((es) => { es.forEach((e) => { const v = e.target.matches('video') ? e.target : e.target.querySelector('video[data-alive]'); seen[e.isIntersecting ? 'add' : 'delete'](v); }); sync(); }, { rootMargin: '10% 0px' });
  vids.forEach((v) => {
    v.muted = true;
    // Safari's engine gets stuck when a clip under three seconds loops by itself (it jumps back hundreds of times and
    // may ignore a pause), so the loop is ours: it ends, and begins again if it is still wanted.
    v.loop = false; v.addEventListener('ended', sync);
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
  const steps = [...box.querySelectorAll('.mk-step')], stage = box.querySelector('.mk-stage'), film = box.querySelector('.mk-film'), src = box.querySelector('.mk-src');
  const main = box.querySelector('.mk-main'), tall = box.querySelector('.mk-tall'), g = main.getContext('2d'), gt = tall.getContext('2d');
  const small = document.createElement('canvas'), gs = small.getContext('2d');
  // About three seconds a step: the words stay on the page beside the stage, and a chosen step stays for whoever wants longer.
  const LONG = [2600, 3200, 3000, 3200, 3600], GRID = [10, 16, 28, 48, 96, 200];
  let at = 4, t0 = 0, last = 0, on = false, stopped = calm, picked = false, begun = false, raf = 0;
  const pic = () => (src.readyState > 1 ? src : film.complete && film.naturalWidth ? film : null);
  const paint = (spent) => {
    const p = pic(); if (!p) return;
    const W = main.width, H = main.height;
    g.globalCompositeOperation = 'source-over';
    // Brief: coarse moving colour, an idea before it has a shape. Picture: the blocks sharpen into the finished shot.
    const n = calm ? 0 : at === 0 ? 14 : at === 2 ? GRID[Math.floor(spent / 1500 * GRID.length)] : 0;
    if (n) { small.width = n; small.height = Math.round(n * 9 / 16); gs.drawImage(p, 0, 0, small.width, small.height); g.imageSmoothingEnabled = at === 0; g.drawImage(small, 0, 0, W, H); } else { g.imageSmoothingEnabled = true; g.drawImage(p, 0, 0, W, H); }
    // Script: the same running film as a line drawing (the frame minus itself, a hair to the side), drawn from the reading side.
    if (at === 1 && !calm) {
      g.globalCompositeOperation = 'difference'; g.drawImage(main, 2, 2); g.globalCompositeOperation = 'source-over'; g.fillStyle = '#000'; g.fillRect(0, 0, W, 3); g.fillRect(0, 0, 3, H);
      const k = Math.min(1, spent / 1100), e = 1 - (1 - k) ** 3, rtl = document.dir === 'rtl';
      g.globalCompositeOperation = 'source-over'; g.fillStyle = '#07071C'; g.fillRect(rtl ? 0 : W * e, 0, W * (1 - e), H);
    }
    if (at === 4) { const w = p.videoWidth || p.naturalWidth, h = p.videoHeight || p.naturalHeight, c = h * 9 / 16; gt.drawImage(p, w * 0.36 - c / 2, 0, c, h, 0, 0, tall.width, tall.height); }
  };
  const go = (i) => { at = i; t0 = performance.now(); box.dataset.step = i; steps.forEach((b, k) => b.setAttribute('aria-current', k === i ? 'step' : 'false')); box.style.setProperty('--long', LONG[i] + 'ms'); paint(stopped ? 1e4 : 0); };
  const frame = (now) => {
    raf = 0; if (!on) return;
    raf = requestAnimationFrame(frame);
    if (!stopped && !picked && now - t0 > LONG[at]) go((at + 1) % 5);
    if (now - last > 38 && !stopped) { last = now; paint(now - t0); }
  };
  const label = () => { box.classList.toggle('is-stopped', stopped); box.classList.toggle('is-picked', picked); };
  steps.forEach((b, i) => b.addEventListener('click', () => { picked = true; label(); go(i); // a chosen step stays until the stage is seen again
    if (calm) setTimeout(() => paint(1e4), 50); }));
  addEventListener('motion', (e) => { stopped = calm || e.detail; picked = false; label(); go(at); });
  film.addEventListener('load', () => paint(1e4));
  box.classList.add('is-live'); label(); go(calm ? 4 : 0); if (calm) paint(1e4);
  // The film is fetched a screen ahead, and the stage is already moving as it enters. Coming back continues where it stopped.
  if (!calm) new IntersectionObserver(([e], o) => { if (!e.isIntersecting) return; o.disconnect(); if (!src.src) { src.preload = 'auto'; src.src = src.dataset.alive; } }, { rootMargin: '120% 0px' }).observe(stage);
  new IntersectionObserver(([e]) => { const was = on; on = e.isIntersecting && !calm; if (on && !was) { picked = false; label(); go(at === 4 && !begun ? 0 : at); begun = true; if (!raf) raf = requestAnimationFrame(frame); } }, { threshold: 0.05 }).observe(stage);
})();
