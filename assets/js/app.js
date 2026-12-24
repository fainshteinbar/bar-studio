// Direction 6 interactions: watch-with-sound player, magnetic CTAs, count-up proof, hover priority.
(() => {
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const fine = matchMedia('(hover: hover) and (pointer: fine)').matches;
  const EASE_UI = 'cubic-bezier(0.23, 1, 0.32, 1)';

  // One button in the header stops everything that moves by itself, on every page of this visit (WCAG 2.2.2).
  const html = document.documentElement, motion = document.querySelector('.motion');
  const still = () => html.classList.contains('still');
  // Stopped means stopped: a clip whose start was already on its way (seen in Safari) is held the moment it begins.
  // The film in the player is the visitor's own choice and is left alone.
  const holdBack = (e) => { if (still() && e.target.matches?.('video') && !e.target.closest('dialog')) e.target.pause(); };
  document.addEventListener('play', holdBack, true); document.addEventListener('playing', holdBack, true);
  const setStill = (on) => {
    html.classList.toggle('still', on); motion.setAttribute('aria-label', on ? motion.dataset.play : motion.dataset.pause);
    window.reels?.suspend(on); window.alive?.hold(on); dispatchEvent(new CustomEvent('motion', { detail: on }));
    try { on ? sessionStorage.setItem('still', '1') : sessionStorage.removeItem('still'); } catch {}
  };
  if (motion && !reduce && !navigator.connection?.saveData) {
    motion.hidden = false;
    motion.addEventListener('click', () => setStill(!still()));
    let was = false; try { was = !!sessionStorage.getItem('still'); } catch {}
    if (was) addEventListener('DOMContentLoaded', () => setStill(true));
  }
  // Visit counting: does nothing until a website id is set (i18n/site.json umami_website_id). No personal details are sent.
  // The counter loads after the page (it must never hold the films back); what happens before that waits in a queue.
  let early = [];
  const track = (name, data) => (window.umami ? window.umami.track(name, data) : early.length < 20 && early.push([name, data]));
  addEventListener('umami', () => { const q = early; early = []; q.forEach(([n, d]) => window.umami?.track(n, d)); });
  document.addEventListener('click', (e) => {
    const a = e.target.closest('a[href^="https://wa.me/"]');
    if (a) track('whatsapp', { from: a.closest('dialog') ? 'player' : a.closest('section[id], .offer, header')?.id || (a.matches('.wa-float') ? 'float' : a.closest('header') ? 'menu' : a.closest('footer') ? 'footer' : 'intro') });
  });
  if ('IntersectionObserver' in window) {
    const seen = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { seen.unobserve(e.target); track('reached', { section: e.target.id }); } }), { rootMargin: '-40% 0px -40% 0px' });
    document.querySelectorAll('main section[id]').forEach((s) => seen.observe(s));
  }

  // The brief: three choices write the WhatsApp message.
  const brief = document.querySelector('.brief-form');
  if (brief) {
    const go = brief.querySelector('.brief-send a');
    brief.addEventListener('change', () => {
      const lines = [...brief.querySelectorAll('fieldset')].map((f) => { const c = f.querySelector('input:checked'); return c && `${f.dataset.label}: ${c.value}`; }).filter(Boolean);
      go.href = brief.dataset.wa + encodeURIComponent([brief.dataset.open, ...lines].join('\n'));
    });
    brief.addEventListener('submit', (e) => e.preventDefault());
  }

  // Opening stage: one film at a time, like a Reel. Moves on by itself every few seconds; the index, a swipe or the
  // pause button take over. Clips load one ahead, only while the stage is on screen; reduced motion or Save-Data: stills.
  const stage = (() => {
    const root = document.querySelector('.stage');
    if (!root) return null;
    const films = [...root.querySelectorAll('.film')], glows = [...root.querySelectorAll('.glow i')], tabs = [...root.querySelectorAll('.rb')];
    const pause = root.querySelector('.rb-pause');
    const still = reduce || !!navigator.connection?.saveData;
    const wideScreen = matchMedia('(min-width: 900px)');
    const HOLD = (i) => +films[i].dataset.hold || 5000;
    const clip = (v) => (wideScreen.matches && v.dataset.clipW) || v.dataset.clip;
    let cur = 0, held = false, paused = still, seen = true, ready = false, left = HOLD(0), from = 0, timer = 0;
    const video = (i) => films[i].querySelector('video');
    const warm = (i) => {
      const img = films[i].querySelector('img[data-src]'), source = films[i].querySelector('source[data-srcset]');
      if (source) { source.srcset = source.dataset.srcset; delete source.dataset.srcset; }
      if (img) { img.src = img.dataset.src; delete img.dataset.src; }
      const v = video(i);
      if (!still && v.getAttribute('src') !== clip(v)) { films[i].classList.remove('plays'); v.src = clip(v); v.preload = 'auto'; }
    };
    const sync = () => {
      const run = ready && seen && !held && !paused && !document.hidden;
      root.classList.toggle('is-running', run);
      films.forEach((f, i) => { const v = video(i); if (i === cur && run) { warm(i); v.play().catch(() => {}); } else if (i !== cur || !run) v.pause(); });
      clearTimeout(timer);
      if (from) { left -= performance.now() - from; from = 0; }
      if (run) { from = performance.now(); timer = setTimeout(() => go(cur + 1), Math.max(200, left)); }
    };
    const go = (n) => {
      n = (n + films.length) % films.length;
      if (n === cur) return;
      warm(n);
      const old = cur;
      cur = n; left = HOLD(n); from = 0;
      films.forEach((f, i) => { f.classList.toggle('on', i === n); f.classList.toggle('was', i === old); f.inert = i !== n; });
      glows.forEach((g, i) => g.classList.toggle('on', i === n));
      tabs.forEach((b, i) => { b.classList.toggle('on', i === n); b.classList.toggle('done', i < n); b.setAttribute('aria-pressed', String(i === n)); });
      if (!still) video(n).currentTime = 0;
      sync();
      if (ready) warm((n + 1) % films.length);
    };
    films.forEach((f, i) => { f.inert = i !== 0; video(i).addEventListener('playing', () => f.classList.add('plays')); });
    tabs.forEach((b, i) => b.addEventListener('click', () => go(i)));
    const label = () => { pause.setAttribute('aria-label', paused ? pause.dataset.play : pause.dataset.pause); root.classList.toggle('is-paused', paused); };
    if (!still) { pause.hidden = false; pause.addEventListener('click', () => { paused = !paused; label(); sync(); }); }
    // Swipe sideways on touch; a swipe is not a tap on the film.
    let sx = null, sy = 0;
    const area = root.querySelector('.films'), rtl = document.documentElement.dir === 'rtl';
    root.addEventListener('touchstart', (e) => { sx = e.touches.length === 1 ? e.touches[0].clientX : null; sy = e.touches[0].clientY; }, { passive: true });
    root.addEventListener('touchend', (e) => {
      if (sx === null) return;
      const dx = e.changedTouches[0].clientX - sx, dy = e.changedTouches[0].clientY - sy;
      sx = null;
      if (Math.abs(dx) < 45 || Math.abs(dx) < Math.abs(dy) * 1.4) return;
      const stop = (c) => { c.preventDefault(); c.stopPropagation(); };
      area.addEventListener('click', stop, { capture: true, once: true });
      setTimeout(() => area.removeEventListener('click', stop, { capture: true }), 350);
      go(cur + ((dx > 0) === rtl ? 1 : -1));
    }, { passive: true });
    document.addEventListener('visibilitychange', sync);
    wideScreen.addEventListener('change', sync);
    if ('IntersectionObserver' in window) {
      new IntersectionObserver(([e]) => { seen = e.isIntersecting; sync(); }, { threshold: 0.35 }).observe(root);
      // Phones: the pinned WhatsApp button waits until the opening's own button has scrolled away.
      const cta = root.querySelector('.hero-actions .pill');
      new IntersectionObserver(([e]) => document.documentElement.classList.toggle('cta-in-view', e.isIntersecting)).observe(cta);
    }
    // After load and the first paint, like the other videos (reels.js), so clips never compete with the first picture.
    const start = () => (window.requestIdleCallback ? requestIdleCallback : setTimeout)(() => { ready = true; sync(); setTimeout(() => warm(1), 2000); });
    if (document.readyState === 'complete') start(); else addEventListener('load', start, { once: true });
    return { hold(on) { held = on; sync(); } };
  })();

  // Player overlay (rule 7): native <dialog> gives the focus trap and Esc; back button closes too.
  const dlg = document.querySelector('dialog.player');
  if (dlg) {
    const vid = dlg.querySelector('.player-video');
    const pitch = dlg.querySelector('.player-pitch');
    const views = dlg.querySelector('.player-views');
    const ig = dlg.querySelector('.player-ig');
    let opener = null;
    let pushed = false;

    // Licensed-audio Reels (data-embed) play in Instagram's official embed: the iframe is created on open and removed
    // on close, so the page itself never loads anything from Instagram. "Open on Instagram" stays as the way out.
    let frame = null, tabbed = false;
    // A click inside the cross-origin embed moves focus into it, where Esc never reaches this page. When focus went
    // there by a click (not by Tab: keyboard users keep focus in the embed to operate it), it comes back to the
    // close button. The page sees no pointer events over the frame, so "the last key was not Tab" is the signal.
    addEventListener('keydown', (e) => { tabbed = e.key === 'Tab'; }, true);
    addEventListener('blur', () => {
      if (dlg.open && frame && !tabbed) setTimeout(() => { if (document.activeElement === frame) dlg.querySelector('.player-close').focus({ preventScroll: true }); }, 0);
    });
    // The player is a feed: next and previous by swipe, wheel, arrow keys or buttons, and a finished film leads into the
    // next one. A film from a row continues through that row and then the rows after it; one from the opening or the
    // wall continues through the wall (most watched first).
    const key = (a) => a.dataset.full || a.dataset.embed;
    const want = dlg.querySelector('.player-want'), up = dlg.querySelector('.player-up'), prevB = dlg.querySelector('.player-prev'), nextB = dlg.querySelector('.player-next');
    const saveData = !!navigator.connection?.saveData, ahead = document.createElement('video');
    let list = [], at = 0;
    const queue = (a) => {
      const cards = [...document.querySelectorAll('.row-card')], wall = [...document.querySelectorAll('.wall button')];
      const from = cards.indexOf(a), row = a.closest('.row');
      const pool = from >= 0 ? cards.slice(cards.indexOf(row.querySelector('.row-card'))).concat(cards) : wall.length ? wall : [...document.querySelectorAll('[data-reel]')];
      const seen = new Set();
      // Films that only play inside Instagram's own frame would stop the feed (no swipe, no end): they open by a tap only.
      list = pool.filter((x) => key(x) && (x === a || !x.dataset.embed) && !seen.has(key(x)) && seen.add(key(x)));
      at = list.findIndex((x) => key(x) === key(a));
      if (at < 0) { list.unshift(a); at = 0; }
    };
    // After a few films, one quiet offer inside the player: it leads to the three-tap brief.
    const idea = dlg.querySelector('.player-idea'), watched = new Set();
    idea?.addEventListener('click', () => { track('player_idea'); close(); setTimeout(() => { const b = document.getElementById('brief'); b?.querySelector('input')?.focus({ preventScroll: true }); b?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth' }); }, 250); });
    const name = (a) => a.dataset.name || a.dataset.pitch || a.getAttribute('aria-label') || '';
    const load = (a) => {
      const embed = a.dataset.embed;
      dlg.querySelector('.player-fail').hidden = true;
      dlg.classList.toggle('is-embed', !!embed);
      dlg.classList.toggle('is-wide', 'wide' in a.dataset);
      vid.hidden = !!embed;
      frame?.remove(); frame = null;
      if (embed) {
        vid.pause(); vid.removeAttribute('src');
        frame = document.createElement('iframe');
        frame.className = 'player-embed';
        frame.src = embed;
        frame.title = (a.dataset.pitch || '') + ' · Instagram';
        frame.allow = 'autoplay; encrypted-media; picture-in-picture; clipboard-write; web-share';
        frame.allowFullscreen = true;
        frame.setAttribute('scrolling', 'no');
        vid.after(frame);
      } else {
        vid.poster = a.dataset.poster || '';
        vid.src = a.dataset.full;
      }
      // The film's name, its sentence, and that it was made with AI.
      const line = (tag, text, lang) => { const x = document.createElement(tag); x.textContent = text; if (lang) { x.lang = lang; x.dir = lang === 'he' ? 'rtl' : 'ltr'; } return x; };
      const short = a.dataset.name, full = a.dataset.pitch || '';
      const long = short && full.startsWith(short) && /^[:.] /.test(full.slice(short.length)) ? full.slice(short.length + 2) : full; // the name is already above it
      pitch.replaceChildren(...[short ? line('b', short) : line('b', name(a), a.dataset.lang), short && long && long !== short ? line('span', long, a.dataset.lang) : null, line('small', dlg.dataset.made)].filter(Boolean));
      dlg.setAttribute('aria-label', name(a)); vid.setAttribute('aria-label', name(a));
      const note = dlg.querySelector('.player-note'); note.textContent = a.dataset.note || ''; note.hidden = !a.dataset.note;
      views.hidden = !a.dataset.views;
      views.querySelector('.ltr').textContent = a.dataset.views || '';
      ig.href = a.href || a.dataset.href;
      ig.hidden = ig.hostname !== 'www.instagram.com'; // a film with no post of its own
      want.href = dlg.dataset.wa + encodeURIComponent(dlg.dataset.waText.replace('{title}', name(a)));
      const fresh = !watched.has(key(a)); watched.add(key(a)); track('film', { title: name(a).slice(0, 60) });
      // Only on the 3rd and 8th new film, so "next" is back on the film after it.
      if (idea) idea.hidden = !(fresh && [3, 8].includes(watched.size));
      const n = list[at + 1];
      const here = document.activeElement; // a button that switches off must not drop the keyboard's place
      prevB.disabled = at === 0; nextB.disabled = up.hidden = !n;
      if (dlg.open && here?.disabled) dlg.querySelector('.player-box').focus({ preventScroll: true });
      if (n) { up.querySelector('img').src = n.dataset.poster || ''; const b = up.querySelector('b'); b.textContent = name(n); b.dir = n.dataset.name ? '' : n.dataset.lang === 'he' ? 'rtl' : 'ltr'; }
    };
    const play = () => { vid.muted = false; vid.play()?.catch((e) => { if (e.name !== 'NotAllowedError' || !dlg.open) return; /* closed before it began: stay closed */ vid.muted = true; vid.play().catch(() => {}); }); };
    // A film that does not load says so, with a way on.
    const fail = dlg.querySelector('.player-fail');
    vid.addEventListener('error', () => { if (dlg.open && vid.getAttribute('src')) fail.hidden = false; });
    const again = () => { if (fail.hidden || !dlg.open) return; const inside = fail.contains(document.activeElement); fail.hidden = true; if (inside) dlg.querySelector('.player-box').focus({ preventScroll: true }); vid.load(); play(); };
    fail.querySelector('button').addEventListener('click', again); addEventListener('online', again);
    const step = (d) => {
      const a = list[at + d];
      if (!dlg.open || !a) return;
      at += d; load(a);
      if (!a.dataset.embed) play();
      if (!reduce) (frame || vid).animate([{ transform: `translateY(${d * 60}px)`, opacity: 0.3 }, { transform: 'none', opacity: 1 }], { duration: 260, easing: EASE_UI });
    };
    prevB.addEventListener('click', () => step(-1)); nextB.addEventListener('click', () => step(1)); up.addEventListener('click', () => step(1));
    vid.addEventListener('ended', () => { if (!reduce && !document.fullscreenElement) step(1); });
    vid.addEventListener('playing', () => { const n = list[at + 1]; if (n?.dataset.full && !saveData) { ahead.preload = 'metadata'; ahead.src = n.dataset.full; } });
    document.addEventListener('keydown', (e) => { if (dlg.open && e.target !== vid && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) { e.preventDefault(); step(e.key === 'ArrowDown' ? 1 : -1); } });
    // One wheel gesture is one film: a trackpad's long tail does not skip further.
    let wheelAt = 0, wheelSum = 0, wheelStep = -1e4;
    dlg.addEventListener('wheel', (e) => {
      e.preventDefault();
      const now = performance.now(), quiet = now - wheelAt > 220 && now - wheelStep > 650; wheelAt = now;
      if (quiet) wheelSum = 0;
      if (wheelSum === null) return;
      wheelSum += e.deltaY;
      if (Math.abs(wheelSum) > 50) { step(Math.sign(wheelSum)); wheelSum = null; wheelStep = now; }
    }, { passive: false });
    let tx0 = 0, ty0 = null;
    dlg.addEventListener('touchstart', (e) => { ty0 = e.touches.length === 1 ? e.touches[0].clientY : null; tx0 = e.touches[0].clientX; }, { passive: true });
    dlg.addEventListener('touchend', (e) => {
      if (ty0 === null) return;
      const dy = e.changedTouches[0].clientY - ty0, dx = e.changedTouches[0].clientX - tx0; ty0 = null;
      if (Math.abs(dy) > 55 && Math.abs(dy) > Math.abs(dx) * 1.4) step(dy < 0 ? 1 : -1);
    }, { passive: true });

    const open = (a) => {
      if (!a || !(a.dataset.full || a.dataset.embed)) return false;
      opener = a;
      const embed = a.dataset.embed;
      queue(a); load(a);
      window.reels?.suspend(true);
      stage?.hold(true); window.dive?.hold(true); window.alive?.hold(true);
      // The player opens at once and the film grows out of the tapped poster. (A view transition first captures the
      // whole page: in Safari's engine that held the player back for up to two seconds.)
      const from = !embed && !reduce && a.querySelector('.row-media, .film img, img')?.getBoundingClientRect();
      if (from?.width) dlg.classList.add('is-morph');
      if (!dlg.open) dlg.showModal();
      dlg.querySelector('.player-box').focus({ preventScroll: true }); // up and down change the film; on the film itself they are its volume
      if (from?.width) {
        const to = vid.getBoundingClientRect(), mid = (r) => [r.left + r.width / 2, r.top + r.height / 2], [x0, y0] = mid(from), [x1, y1] = mid(to);
        const grow = vid.animate([{ transform: `translate(${x0 - x1}px, ${y0 - y1}px) scale(${from.width / to.width})` }, { transform: 'none' }], { duration: 380, easing: 'cubic-bezier(0.2, 0, 0, 1)' });
        grow.finished.catch(() => {}).finally(() => dlg.classList.remove('is-morph'));
      }
      if (!embed) play();
      // Closing goes one step back in the browser. An old #link left in the address would pull the page to its target.
      if (location.hash) history.replaceState(history.state, '', location.pathname + location.search);
      history.scrollRestoration = 'manual'; // the step back on closing must not bring back an older position
      history.pushState({ player: true }, '');
      pushed = true;
      return true;
    };
    const close = (fromHistory = false) => {
      if (!dlg.open) return;
      vid.pause();
      vid.removeAttribute('src');
      vid.load();
      ahead.removeAttribute('src'); ahead.load();
      frame?.remove();
      frame = null;
      if (dlg.open) dlg.close();
      window.reels?.suspend(still());
      stage?.hold(false); window.dive?.hold(false); window.alive?.hold(still());
      if (pushed && !fromHistory) history.back();
      pushed = false;
      opener?.focus({ preventScroll: true });
    };

    document.addEventListener('click', (e) => {
      const a = e.target.closest('[data-reel]');
      if (!a || e.defaultPrevented || e.button !== 0 || (a.href && (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey))) return;
      if (open(a)) e.preventDefault();
    });
    document.querySelector('[data-open-featured]')?.addEventListener('click', () => open(document.querySelector('.feat-media')));
    dlg.querySelector('.player-close').addEventListener('click', () => close());
    dlg.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
    dlg.addEventListener('click', (e) => { if (e.target === dlg) close(); });
    addEventListener('popstate', () => { close(true); setTimeout(() => { history.scrollRestoration = 'auto'; }); });
  }

  // Magnetic CTAs (rule 12): fine pointers only, 0.2x pull, label at half, one overshoot on release.
  if (fine && !reduce) {
    document.querySelectorAll('[data-magnetic]').forEach((el) => {
      const inner = el.querySelector('.pill-in');
      let dx = 0, dy = 0;
      const set = (x, y) => {
        el.style.transform = `translate(${x}px, ${y}px)`;
        if (inner) inner.style.transform = `translate(${x * 0.5}px, ${y * 0.5}px)`;
      };
      el.addEventListener('pointermove', (e) => {
        const r = el.getBoundingClientRect();
        dx = (e.clientX - (r.left + r.width / 2)) * 0.2;
        dy = (e.clientY - (r.top + r.height / 2)) * 0.2;
        set(dx, dy);
      });
      el.addEventListener('pointerleave', () => {
        const kf = (x, y) => [
          { transform: `translate(${x}px, ${y}px)` },
          { transform: `translate(${-x * 0.1}px, ${-y * 0.1}px)`, offset: 0.6 },
          { transform: 'translate(0, 0)' },
        ];
        el.animate(kf(dx, dy), { duration: 500, easing: EASE_UI });
        inner?.animate(kf(dx * 0.5, dy * 0.5), { duration: 500, easing: EASE_UI });
        el.style.transform = '';
        if (inner) inner.style.transform = '';
        dx = dy = 0;
      });
    });
  }

  // Count-up for the proof numbers, once, when they come into view.
  // The page-wide total waits for its typeface (at most 2.5 s), so it never changes width in front of the visitor.
  const total = document.querySelector('.proof .num');
  if (total && document.fonts) {
    const t0 = performance.now();
    total.style.visibility = 'hidden';
    const settle = () => document.fonts.load('800 40px narkiss-hadash-condensed', '9K').catch(() => []).then((f) => {
      if (f.length || performance.now() - t0 > 2500) total.style.visibility = '';
      else setTimeout(settle, 120);
    });
    settle();
  }
  const counters = document.querySelectorAll('[data-count]');
  if (counters.length && !reduce && 'IntersectionObserver' in window) {
    const fmt = new Intl.NumberFormat(document.documentElement.lang === 'he' ? 'he-IL' : 'en-US', { notation: 'compact', maximumFractionDigits: 1 });
    const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        io.unobserve(e.target);
        const el = e.target, end = +el.dataset.count, final = el.textContent, t0 = performance.now();
        if (!end) continue;
        // Count in the final figure's own shape (same decimals, equal-width digits), inside
        // its final width and flush with the page's start edge: nothing sticks out and nothing shifts.
        const digits = /\d[.,]\d/.test(final) ? 1 : 0;
        const live = new Intl.NumberFormat(fmt.resolvedOptions().locale, { notation: 'compact', minimumFractionDigits: digits, maximumFractionDigits: digits });
        const rtl = document.documentElement.dir === 'rtl';
        // Flex end: if a figure is ever wider than the box, it grows toward the page's middle, not off its edge.
        Object.assign(el.style, { display: 'inline-flex', justifyContent: rtl ? 'flex-end' : 'flex-start', inlineSize: `${Math.ceil(el.getBoundingClientRect().width)}px`, whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' });
        const shape = (v) => (end >= 1000 ? live.format(v) : String(v));
        const step = (now) => {
          const k = Math.min(1, (now - t0) / 700);
          const v = Math.round(end * ease(k));
          el.textContent = k < 1 ? shape(v) : final;
          if (k < 1) requestAnimationFrame(step); else el.removeAttribute('style');
        };
        requestAnimationFrame(step);
      }
    }, { threshold: 0.6 });
    counters.forEach((c) => io.observe(c));
  }

  // Cursor label over any Reel: eased follow (Dennis-level craft, our own form). Fine pointers only.
  if (fine && !reduce) {
    const label = document.createElement('span');
    label.className = 'cursor-label';
    label.setAttribute('aria-hidden', 'true');
    label.innerHTML = '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M8 5v14l11-7z"/></svg>' + (document.documentElement.lang === 'he' ? 'צפו עם סאונד' : 'Watch with sound');
    document.body.appendChild(label);
    document.documentElement.classList.add('has-cursor-label');
    let x = 0, y = 0, lx = 0, ly = 0, raf = 0;
    const tick = () => {
      lx += (x - lx) * 0.18; ly += (y - ly) * 0.18;
      label.style.transform = `translate(${lx + 18}px, ${ly + 18}px)`;
      raf = Math.abs(x - lx) + Math.abs(y - ly) > 0.5 ? requestAnimationFrame(tick) : 0;
    };
    const over = (el) => {
      const reel = el?.closest?.('[data-reel]');
      const on = !!reel && !el.closest('.pill') && (!reel.matches('.row-card') || !!el.closest('.row-media')) && !document.querySelector('dialog.player[open]') && !document.documentElement.classList.contains('is-dragging');
      if (on && !label.classList.contains('is-on')) { lx = x; ly = y; }
      label.classList.toggle('is-on', on);
      if (!raf) raf = requestAnimationFrame(tick);
    };
    addEventListener('pointermove', (e) => { x = e.clientX; y = e.clientY; over(e.target); }, { passive: true });
    // The page can move under a still pointer: the label goes when its film does.
    addEventListener('scroll', () => { if (label.classList.contains('is-on')) over(document.elementFromPoint(x, y)); }, { passive: true });
    document.addEventListener('pointerleave', () => label.classList.remove('is-on'));
  }

  // The floating WhatsApp button (phones, tablets) steps aside only while the page shows a WhatsApp button of
  // its own.
  const float = document.querySelector('.wa-float');
  if (float) {
    const own = new Set();
    const away = () => float.classList.toggle('is-away', own.size > 0);
    const io = new IntersectionObserver((es) => { es.forEach((e) => own[e.isIntersecting ? 'add' : 'delete'](e.target)); away(); });
    document.querySelectorAll('.offer .pill, .brief, .cta-card .pill, .g-want').forEach((e) => io.observe(e));
  }

  // Hovering a card gives its Reel priority under the playing cap.
  if (fine) {
    document.querySelectorAll('.card a, .feat-media, .row-card').forEach((a) => {
      const v = a.querySelector('video');
      if (!v) return;
      a.addEventListener('pointerenter', () => window.reels?.prefer(v));
      a.addEventListener('pointerleave', () => window.reels?.prefer(null));
    });
  }

  // Rows from 600 px: the CSS size (grid card or window fit) can leave the next card barely visible or almost whole.
  // Shrink the cards a little (at most about 10%) so a clear part of the next one always peeks. The rows are below the
  // first screen, so this never moves anything in view.
  const rowsEl = document.querySelector('.rows');
  const fitPeek = () => {
    if (!rowsEl) return;
    rowsEl.style.removeProperty('--card');
    if (innerWidth < 600) return;
    const probe = rowsEl.querySelector('.row:not(.row-top) .row-item');
    if (!probe) return;
    const cs = getComputedStyle(probe.parentElement);
    const card = probe.getBoundingClientRect().width, gap = parseFloat(cs.columnGap) || 16, pad = parseFloat(cs.paddingInlineStart) || 0;
    const room = probe.parentElement.clientWidth;
    const slots = (room - pad + gap) / (card + gap), n = Math.floor(slots), frac = slots - n;
    if (frac >= 0.15 && frac <= 0.86) return;
    const target = frac < 0.15 ? n + 0.3 : n + 1.3;   // always more slots than now: the cards only shrink
    rowsEl.style.setProperty('--card', `${Math.floor((room - pad + gap) / target - gap)}px`);
  };
  fitPeek();
  let fitQueued = 0;
  addEventListener('resize', () => { cancelAnimationFrame(fitQueued); fitQueued = requestAnimationFrame(fitPeek); }, { passive: true });

  // Rows: previous/next arrows (fine pointers; hidden at either end), and a focused card is scrolled into its strip.
  // scrollLeft is 0 at the inline start and grows negative toward the end in RTL, so the sign follows the direction.
  document.querySelectorAll('.row').forEach((row) => {
    const strip = row.querySelector('.row-strip');
    const prev = row.querySelector('.row-prev'), next = row.querySelector('.row-next');
    if (!strip) return;
    const sign = getComputedStyle(strip).direction === 'rtl' ? -1 : 1;
    const behavior = reduce ? 'auto' : 'smooth';
    const wrap = strip.parentElement, pages = row.querySelector('.row-pages');
    // Page dashes (one per screenful) and the edge fades follow the scroll position.
    const update = () => {
      const pos = Math.abs(strip.scrollLeft), max = strip.scrollWidth - strip.clientWidth;
      prev?.setAttribute('aria-disabled', String(pos <= 2));
      next?.setAttribute('aria-disabled', String(pos >= max - 2));
      wrap.classList.toggle('is-moved', pos > 2);
      wrap.classList.toggle('is-end', pos >= max - 2);
      if (!pages) return;
      const n = max > 2 ? Math.ceil(strip.scrollWidth / strip.clientWidth - 0.05) : 0;
      if (pages.childElementCount !== n) pages.innerHTML = '<i></i>'.repeat(n);
      const cur = max > 2 ? Math.round((pos / max) * (n - 1)) : 0;
      [...pages.children].forEach((d, k) => d.classList.toggle('on', k === cur));
    };
    const go = (d) => strip.scrollBy({ left: d * sign * strip.clientWidth * 0.85, behavior });
    prev?.addEventListener('click', () => prev.getAttribute('aria-disabled') !== 'true' && go(-1));
    next?.addEventListener('click', () => next.getAttribute('aria-disabled') !== 'true' && go(1));
    let queued = false;
    strip.addEventListener('scroll', () => { if (!queued) { queued = true; requestAnimationFrame(() => { queued = false; update(); }); } }, { passive: true });
    // Mouse drag: the strip follows the pointer (no snapping meanwhile), then snaps to the nearest card. A drag never
    // counts as a click on the card it started on. Touch and pen keep the browser's own swiping.
    let drag = null;
    strip.addEventListener('pointerdown', (e) => {
      if (e.pointerType !== 'mouse' || e.button !== 0) return;
      drag = { x: e.clientX, left: strip.scrollLeft, moved: false, id: e.pointerId };
    });
    strip.addEventListener('pointermove', (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      const dx = e.clientX - drag.x;
      if (!drag.moved && Math.abs(dx) < 6) return;
      if (!drag.moved) { drag.moved = true; strip.setPointerCapture(e.pointerId); strip.classList.add('is-dragging'); document.documentElement.classList.add('is-dragging'); }
      strip.scrollLeft = drag.left - dx;
    });
    const endDrag = (e) => {
      if (!drag || (e && e.pointerId !== drag.id)) return;
      const moved = drag.moved;
      drag = null;
      if (!moved) return;
      strip.classList.remove('is-dragging');
      document.documentElement.classList.remove('is-dragging');
      // Swallow the click that follows the release; snapping resumes once the class is gone.
      const swallow = (c) => { c.preventDefault(); c.stopPropagation(); };
      strip.addEventListener('click', swallow, { capture: true, once: true });
      setTimeout(() => strip.removeEventListener('click', swallow, { capture: true }), 0);
    };
    strip.addEventListener('pointerup', endDrag);
    strip.addEventListener('pointercancel', endDrag);
    strip.addEventListener('dragstart', (e) => e.preventDefault());
    strip.addEventListener('focusin', (e) => {
      const item = e.target !== strip && e.target.closest('.row-item');
      if (item) item.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior });
    });
    // Also when a row skipped by content-visibility gets its real size.
    if ('ResizeObserver' in window) new ResizeObserver(update).observe(strip); else addEventListener('resize', update, { passive: true });
    update();
  });

  // Folded rows (data/niches.json fold: true): hidden here, so without JS every row shows. A chip or a link to a
  // folded row opens them.
  if (rowsEl) {
    const btn = rowsEl.querySelector('.unfold');
    const unfold = () => { rowsEl.classList.remove('is-folded'); if (btn) btn.hidden = true; };
    const folded = (hash) => hash.length > 1 && !!document.getElementById(hash.slice(1))?.classList.contains('row-fold');
    if (btn && !folded(location.hash)) { rowsEl.classList.add('is-folded'); btn.hidden = false; }
    btn?.addEventListener('click', () => { unfold(); rowsEl.querySelector('.row-fold .row-strip')?.focus({ preventScroll: true }); });

    // Jump chips: light the row under the sticky bar and keep its chip in view (scrolling only the chip strip).
    const list = rowsEl.querySelector('.chips ul');
    const chips = new Map([...rowsEl.querySelectorAll('.chips a')].map((a) => [a.hash.slice(1), a]));
    chips.forEach((a) => a.addEventListener('click', () => { if (folded(a.hash)) unfold(); }));
    // The page's light: a very soft blur of the row's first film, cross-fading as the rows go by (none past the rows).
    const lamps = [...document.querySelectorAll('.light i')];
    let lamp = 0, lit = '';
    const glow = (id) => {
      const src = (id && document.getElementById(id)?.dataset.glow) || '';
      if (src === lit) return;
      lit = src;
      lamps[lamp].classList.remove('on');
      if (!src) return;
      lamp = 1 - lamp;
      lamps[lamp].style.backgroundImage = `url(${src})`;
      lamps[lamp].classList.add('on');
    };
    const light = (id) => chips.forEach((a, k) => {
      const on = k === id;
      if (on === a.classList.contains('on')) return;
      a.classList.toggle('on', on);
      if (!on) return a.removeAttribute('aria-current');
      a.setAttribute('aria-current', 'true');
      const l = list.getBoundingClientRect(), r = a.getBoundingClientRect();
      list.scrollBy({ left: r.left + r.width / 2 - (l.left + l.width / 2), behavior: reduce ? 'auto' : 'smooth' });
    });
    if ('IntersectionObserver' in window) {
      const io = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { light(e.target.id); glow(e.target.id); } }), { rootMargin: '-35% 0px -64% 0px' });
      rowsEl.querySelectorAll('.row').forEach((r) => io.observe(r));
      new IntersectionObserver(([e]) => { if (!e.isIntersecting) glow(''); }, { rootMargin: '-35% 0px -35% 0px' }).observe(rowsEl);
    }
  }
})();

// The header's logo turns into the winking face of the e-mail signature: once after the page opens, on every return to the
// top, and under the pointer. It never loops beside the text people are reading.
(() => {
  const logo = document.querySelector('.nav .logo'), face = logo?.querySelector('.logo-live');
  if (!face || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const wink = () => { if (!document.documentElement.classList.contains('still')) face.classList.add('is-wink'); };
  face.addEventListener('animationend', (e) => { if (e.animationName === 'lgTurn') face.classList.remove('is-wink'); });
  logo.addEventListener('pointerenter', wink); logo.addEventListener('focus', wink);
  setTimeout(wink, 1800);
  let away = false;
  addEventListener('scroll', () => { if (scrollY > innerHeight) away = true; else if (away && scrollY < 40) { away = false; wink(); } }, { passive: true });
})();
