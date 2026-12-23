// Quiet motion below the opening: the big number is filled with a running film, a clip sits beside each fact, and the
// process picture ends as the film itself. Everything plays only while it is on screen. Reduced motion or Save-Data:
// the stills stay.
(() => {
  if (!('IntersectionObserver' in window)) return;
  // The stills load only when they come near, so they never compete with the first screen.
  const near = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { near.unobserve(e.target); e.target.poster = e.target.dataset.still; } }), { rootMargin: '600px 0px' });
  document.querySelectorAll('video[data-still]').forEach((v) => near.observe(v));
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
    io.observe(v.closest('.process ol') || v);
  });
  document.addEventListener('visibilitychange', sync);
  window.alive = { hold(on) { held = on; sync(); } };

  // One hidden clip feeds three slices: blocks, the grey edit, the finished film. 24 pictures a second are enough.
  const src = document.querySelector('.step-src'), cvs = [...document.querySelectorAll('.step-art canvas')];
  if (!src || !cvs.length) return;
  const pens = cvs.map((c) => c.getContext('2d')); let last = 0;
  const draw = (now) => {
    if (src.paused) return;
    requestAnimationFrame(draw);
    if (now - last < 40 || src.readyState < 2) return;
    last = now;
    cvs.forEach((c, i) => { pens[i].drawImage(src, 0, 0, c.width, c.height); c.classList.add("on"); });
  };
  src.addEventListener('playing', () => requestAnimationFrame(draw));
})();
