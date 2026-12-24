// Shared video controller (phase 2 directions and the phase 3 site).
// - Videos have preload="none" and no src until they are at least half visible.
// - Grid videos are capped: 2 playing on narrow screens, 4 otherwise. The top-most
//   visible ones win; the rest keep their poster.
// - Hero videos (data-hero) play whenever visible and do not count toward the cap.
// - Posters and video start after the load event AND the first paint, then at idle: on slow CPUs the first
//   frame can come after load, and video decode would otherwise compete with it (and with LCP).
// - prefers-reduced-motion or Save-Data: nothing autoplays, posters stay.
(() => {
  const afterFirstPaint = (fn) => {
    const go = () => (window.requestIdleCallback ? requestIdleCallback(fn, { timeout: 1500 }) : setTimeout(fn, 200));
    const wait = () => {
      if (performance.getEntriesByType('paint').length) return go();
      try { new PerformanceObserver((l, o) => { o.disconnect(); go(); }).observe({ type: 'paint', buffered: true }); } catch { setTimeout(go, 1000); }
    };
    if (document.readyState === 'complete') wait(); else addEventListener('load', wait, { once: true });
  };

  // Deferred posters (below the first screen): real poster replaces the inline LQIP after load, near the viewport.
  const loadPoster = (img) => {
    const p = img.dataset.poster, soft = img.getAttribute('src'); if (!p) return;
    // No line: the soft picture stays, and the real one is asked for again when the line is back.
    img.addEventListener('error', () => { img.setAttribute('src', soft || ''); img.dataset.poster = p; addEventListener('online', () => loadPoster(img), { once: true }); }, { once: true });
    img.src = p; delete img.dataset.poster;
  };
  const strips = [...document.querySelectorAll('.row-strip')];
  const lazyPosters = [...document.querySelectorAll('img[data-poster]')].filter((img) => !img.closest('.row-strip'));
  const startPosters = () => {
    if (!('IntersectionObserver' in window)) return [...document.querySelectorAll('img[data-poster]')].forEach(loadPoster);
    const pio = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { loadPoster(e.target); pio.unobserve(e.target); } }), { rootMargin: '800px 0px' });
    lazyPosters.forEach((img) => pio.observe(img));
    // Rows: the first row's posters all load now; every other row once it is near the viewport, then whatever lies
    // within one strip width either side of what is visible, as the strip scrolls.
    const ahead = (strip) => {
      const s = strip.getBoundingClientRect();
      strip.querySelectorAll('img[data-poster]').forEach((img) => { const r = img.getBoundingClientRect(); if (r.left < s.right + s.width && r.right > s.left - s.width) loadPoster(img); });
    };
    strips.filter((s) => 'eager' in s.dataset).forEach((s) => s.querySelectorAll('img[data-poster]').forEach(loadPoster));
    const rio = new IntersectionObserver((es) => es.forEach((e) => {
      if (!e.isIntersecting) return;
      rio.unobserve(e.target);
      ahead(e.target);
      let q = false;
      e.target.addEventListener('scroll', () => { if (!q) { q = true; requestAnimationFrame(() => { q = false; ahead(e.target); }); } }, { passive: true });
    }), { rootMargin: '800px 0px' });
    strips.forEach((s) => rio.observe(s));
  };
  afterFirstPaint(startPosters);

  const vids = [...document.querySelectorAll('video[data-src], video[data-src-landscape]')];
  if (!vids.length) return;

  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const saveData = !!(navigator.connection && navigator.connection.saveData);
  if (reduce || saveData) {
    document.documentElement.classList.add('reels-static');
    return;
  }

  const narrow = matchMedia('(max-width: 700px)');
  const portrait = matchMedia('(max-aspect-ratio: 1/1)');
  const cap = () => (narrow.matches ? 2 : 4);
  const visible = new Set();
  let preferred = null; // set by window.reels.prefer(video), e.g. on card hover
  let suspended = false; // set while an overlay player is open
  // A card is judged by its frame: the video inside may be cropped or enlarged (.lb), which would skew its own box.
  const frameOf = new Map([...vids].map((v) => [v, v.closest('.reel-media') || v]));
  const videoOf = new Map([...frameOf].map(([v, f]) => [f, v]));
  const isHero = (v) => 'hero' in v.dataset;
  const srcFor = (v) => v.dataset.src || (portrait.matches ? v.dataset.srcPortrait : v.dataset.srcLandscape);

  function play(v) {
    const src = srcFor(v);
    if (v.getAttribute('src') !== src) v.setAttribute('src', src);
    if (v.paused) {
      const p = v.play();
      if (p && p.catch) p.catch(() => {});
    }
  }

  // Decide from the current visible set, never from individual entries: an observer
  // batch can hold stale entries from intermediate scroll positions.
  function reconcile() {
    if (document.hidden || suspended) { vids.forEach((v) => v.pause()); return; }
    // Top-most first; within a row, nearest the inline start first (cards on one row share a top).
    const rtl = document.documentElement.dir === 'rtl';
    const key = (v) => { const r = frameOf.get(v).getBoundingClientRect(); return [Math.round(r.top / 40), rtl ? -r.right : r.left]; };
    const grid = [...visible].filter((v) => !isHero(v))
      .map((v) => [v, key(v)])
      .sort(([a, ka], [b, kb]) => (b === preferred) - (a === preferred) || ka[0] - kb[0] || ka[1] - kb[1])
      .map(([v]) => v)
      .slice(0, cap());
    const want = new Set([...grid, ...[...visible].filter(isHero)]);
    vids.forEach((v) => {
      if (want.has(v)) return play(v);
      if (!v.paused) v.pause();
      // Off the screen before it had arrived: stop the download too. play() asks for it again (what came is cached).
      if (!visible.has(v) && v.hasAttribute('src') && v.readyState < 4) { v.classList.remove('is-playing'); v.removeAttribute('src'); v.load(); }
    });
  }

  vids.forEach((v) => {
    v.addEventListener('playing', () => v.classList.add('is-playing'));
    v.addEventListener('pause', () => v.classList.remove('is-playing'));
  });

  let queued = false;
  const schedule = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; reconcile(); });
  };

  const io = new IntersectionObserver(
    (entries) => {
      for (const e of entries) e.isIntersecting ? visible.add(videoOf.get(e.target)) : visible.delete(videoOf.get(e.target));
      schedule();
    },
    { threshold: 0.5 }
  );

  portrait.addEventListener('change', schedule);
  narrow.addEventListener('change', schedule);
  document.addEventListener('visibilitychange', schedule);

  window.reels = { prefer(v) { preferred = v && visible.has(v) ? v : null; schedule(); }, suspend(on) { suspended = !!on; schedule(); } };

  afterFirstPaint(() => frameOf.forEach((f) => io.observe(f)));
})();
