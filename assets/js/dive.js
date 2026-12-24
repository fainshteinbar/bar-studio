// The opening journey: every film holds a circle, and the scroll goes through it into the next one; the last opens onto
// the wall of all films. The page scrolls at its own speed (nothing is hijacked). Films, circles and texts:
// data/overrides.json dive. Without WebGL the first film stays as a still and the wall follows below it.
(() => {
  const root = document.querySelector('.dive');
  if (!root) return;
  const $ = (s) => root.querySelector(s), $$ = (s) => [...root.querySelectorAll(s)];
  const view = $('.dive-view'), cv = $('.dive-canvas'), still = $('.dive-still'), caps = $$('.cap'), dots = $$('.dive-nav a:not(.dive-skip)'), wall = $('.wall'), tiles = [...wall.children], html = document.documentElement;
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches, save = calm || !!navigator.connection?.saveData;
  const fine = matchMedia('(hover: hover) and (pointer: fine)').matches, rtl = html.dir === 'rtl';
  const FILMS = JSON.parse(root.dataset.dive), N = FILMS.length;
  const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)), smooth = (x) => x * x * (3 - 2 * x);
  const gl = cv.getContext('webgl', { antialias: false, alpha: false, powerPreference: 'high-performance', failIfMajorPerformanceCaveat: true }); // null on a computer without a graphics card: drawing there would freeze the page
  if (!gl) { root.classList.add('no-gl'); tiles.forEach((li) => { const i = li.querySelector('img'); i.loading = 'lazy'; i.src = i.dataset.src; }); return; }

  const FS = `precision highp float;
  uniform sampler2D A,B; uniform vec2 res,aSize,aC,aQ,bSize,bF,m; uniform float aR,aS,bS,t,cyan,lens,time,blur;
  vec2 mir(vec2 u){ return 1.-abs(mod(u,2.)-1.); }
  vec3 a(vec2 p){ return texture2D(A,mir(aC+(p-aQ)/(aS*aSize))).rgb; }
  vec3 b1(vec2 p,vec2 c,float s){ return texture2D(B,mir(bF+(p-c)/(s*bSize))).rgb; }
  // the next film seen through a ball of glass: bent and split into colours near the rim
  vec3 glass(vec2 p,vec2 c,float R,float s,float amt){
    vec2 d=p-c; float k=clamp(length(d)/R,0.,1.), w=amt*pow(k,5.);
    if(cyan>.5) return vec3(0.,.761,1.)*(1.-.12*w);
    return vec3(b1(c+d*(1.-w*.55),c,s).r,b1(c+d*(1.-w*.62),c,s).g,b1(c+d*(1.-w*.69),c,s).b); }
  void main(){
    float asp=res.x/res.y; vec2 p=vec2((gl_FragCoord.x/res.x-.5)*asp,.5-gl_FragCoord.y/res.y); float px=1.5/res.y;
    vec2 d=p-aQ; float R=aR*aS, dist=length(d); vec3 col=vec3(0.);
    if(blur>.002 && dist>R*.9){ float n=fract(sin(dot(gl_FragCoord.xy,vec2(12.99,78.23)))*43758.5); for(int i=0;i<10;i++){ float f=(float(i)+n)/10.; col+=a(aQ+d*(1.-blur*f)); } col/=10.; } else col=a(p);
    float inside=smoothstep(R+px,R-px-R*.03,dist), open=smoothstep(.02,.3,t);
    if(open>0. && inside>0.) col=mix(col,glass(p,aQ,R,bS,1.-t),inside*open);
    float rim=smoothstep(R*.09+px,0.,abs(dist-R))*open*(1.-smoothstep(.55,.95,t)); col+=rim*rim*vec3(.14,.27,.34);
    float rest=1.-smoothstep(0.,.05,t), pulse=fract(time*.45), rr=max(R,.03)*(1.+pulse*.55);
    col+=rest*vec3(0.,.76,1.)*(smoothstep(px*1.6,0.,abs(dist-rr))*(1.-pulse)*.9);
    if(lens>.001){ float L=.105*lens; float dl=length(p-m); if(dl<L+px){ vec3 g=glass(p,m,L,.34,1.); g+=.35*smoothstep(L*.75,L,dl); col=mix(col,g,smoothstep(L+px,L-px,dl)); } }
    col+=(fract(sin(dot(gl_FragCoord.xy+time,vec2(12.9898,78.233)))*43758.5453)-.5)*.035;
    gl_FragColor=vec4(col,1.); }`;
  const U = {};
  const program = () => {
    const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) console.error(gl.getShaderInfoLog(s)); return s; };
    const pr = gl.createProgram(); gl.attachShader(pr, sh(gl.VERTEX_SHADER, 'attribute vec2 v;void main(){gl_Position=vec4(v,0.,1.);}')); gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(pr); gl.useProgram(pr);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW); gl.enableVertexAttribArray(0); gl.bindAttribLocation(pr, 0, 'v'); gl.vertexAttribPointer(gl.getAttribLocation(pr, 'v'), 2, gl.FLOAT, false, 0, 0);
    for (const n of ['A', 'B', 'res', 'aSize', 'aC', 'aQ', 'bSize', 'bF', 'm', 'aR', 'aS', 'bS', 't', 'cyan', 'lens', 'time', 'blur']) U[n] = gl.getUniformLocation(pr, n);
    gl.uniform1i(U.A, 0); gl.uniform1i(U.B, 1);
  };
  program();
  const texture = () => {
    const x = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, x);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, 1, 1, 0, gl.RGB, gl.UNSIGNED_BYTE, new Uint8Array([7, 7, 28]));
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    return x;
  };
  const put = (s, src) => { gl.bindTexture(gl.TEXTURE_2D, s.tex); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, src); };
  for (const s of FILMS) { s.tex = texture(); s.video = Object.assign(document.createElement('video'), { muted: true, playsInline: true, preload: 'none' }); s.video.addEventListener('ended', () => { if (s.on) s.video.play().catch(() => {}); }); } // looped here, not by the browser: Safari's engine gets stuck on clips this short (see alive.js)
  // Stills and clips load one film ahead.
  const warm = (s) => { if (!s || s.warm) return; s.warm = true; const i = new Image(); i.onload = () => { if (!s.live) put(s, i); s.warmed = true; }; i.src = s.p; };
  const run = (s, on) => { s.on = on && !save; if (s.on) { if (!s.video.src) s.video.src = s.v; if (s.video.paused) s.video.play().catch(() => {}); } else if (!s.video.paused) s.video.pause(); };

  // The wall is real buttons; the journey shows a picture of it until it has arrived. Same grid, so the swap is unseen.
  const pic = { tex: texture(), w: 16, h: 9, c: [0.5, 0.5], r: 0.1, f: [0.5, 0.5] }, sheet = document.createElement('canvas');
  let W = 0, H = 0, asp = 1, cell = null, wallOn = false, drawQueued = false;
  // Laid once as a bare ground; then every poster is cut to its tile off the main thread and put in alone, one a frame.
  // (Redrawing the whole sheet for each poster froze a phone for up to 0.4 s.)
  let laid = 0, busy = false; const queue = [];
  const putTile = () => {
    const job = queue.shift(); if (!job) { busy = false; return; }
    if (job.laid === laid) try {
      sheet.width = job.w; sheet.height = job.h; const g = sheet.getContext('2d'), m = g.createLinearGradient(0, -job.y, 0, job.H - job.y);
      m.addColorStop(0, 'rgb(7 7 28 / 0.35)'); m.addColorStop(0.45, 'rgb(7 7 28 / 0.1)'); m.addColorStop(1, 'rgb(7 7 28 / 0.95)');
      g.fillStyle = '#07071C'; g.fillRect(0, 0, job.w, job.h); g.drawImage(job.bmp, 0, 0); g.fillStyle = m; g.fillRect(0, 0, job.w, job.h);
      gl.bindTexture(gl.TEXTURE_2D, pic.tex); gl.texSubImage2D(gl.TEXTURE_2D, 0, job.x, job.y, gl.RGB, gl.UNSIGNED_BYTE, sheet);
    } catch {}
    job.bmp.close(); requestAnimationFrame(putTile);
  };
  const drawWall = () => {
    if (drawQueued) return; drawQueued = true;
    requestAnimationFrame(() => {
      drawQueued = false; const mine = ++laid, q = Math.min(1.5, (W < 700 ? 1024 : 2048) / Math.max(W, H)), TW = Math.round(W * q), TH = Math.round(H * q), g = sheet.getContext('2d');
      sheet.width = TW; sheet.height = TH; g.fillStyle = '#07071C'; g.fillRect(0, 0, TW, TH); put(pic, sheet);
      tiles.forEach((li) => {
        if (li.hidden) return; const i = li.querySelector('img'); if (!i.getAttribute('src')) i.src = i.dataset.src;
        i.decode().then(() => {
          if (mine !== laid) return;
          const o = view.getBoundingClientRect(), r = li.getBoundingClientRect(), b = li.firstElementChild, crop = b.matches('.tl:not(.tl-cover)'), z = crop ? +b.style.getPropertyValue('--z') : 1, k = Math.max(r.width / i.naturalWidth, r.height / i.naturalHeight) * z, c = crop ? parseFloat(b.style.getPropertyValue('--c')) / 100 * i.naturalHeight : 0;
          // The part of the tile inside the view, in the sheet's pixels, and the same part of the poster.
          const x = Math.max(0, Math.round((r.left - o.left) * q)), y = Math.max(0, Math.round((r.top - o.top) * q)), w = Math.min(TW, Math.round((r.right - o.left) * q)) - x, h = Math.min(TH, Math.round((r.bottom - o.top) * q)) - y;
          if (w < 1 || h < 1) return;
          const sx = (i.naturalWidth - r.width / k) / 2 + (x / q - (r.left - o.left)) / k, sy = (i.naturalHeight - r.height / k) / 2 - c + (y / q - (r.top - o.top)) / k;
          return createImageBitmap(i, Math.round(sx), Math.round(sy), Math.max(1, Math.round(w / q / k)), Math.max(1, Math.round(h / q / k)), { resizeWidth: w, resizeHeight: h, resizeQuality: 'medium' }).then((bmp) => { queue.push({ laid: mine, bmp, x, y, w, h, H: TH }); if (!busy) { busy = true; requestAnimationFrame(putTile); } });
        }).catch(() => {});
      });
    });
  };
  const layWall = () => {
    const cols = Math.max(4, Math.round(W / 165)), cw = W / cols, ch = cw * 16 / 9, rows = Math.ceil(H / ch);
    wall.style.setProperty('--cols', cols);
    tiles.forEach((li, i) => { li.hidden = i >= cols * rows; });
    cell = true; if (wallOn) drawWall();
  };
  const loadWall = () => { if (wallOn) return; wallOn = true; drawWall(); };

  // A film covers the view; its centre stays inside the picture.
  const fit = (s) => {
    if (s === pic) return { z: [asp, 1], f: [0.5, 0.5], q: [0, 0], r: 0.1 };
    const ta = s.w / s.h, th = Math.max(1, asp / ta), tw = th * ta, hx = asp / 2 / tw, hy = 0.5 / th;
    const f = [clamp(asp < 0.9 ? s.c[0] : s.f[0], hx, 1 - hx), clamp(s.f[1], hy, 1 - hy)];
    return { z: [tw, th], f, q: [(s.c[0] - f[0]) * tw, (s.c[1] - f[1]) * th], r: s.r * th };
  };
  let sharp = 1, slow = 0, prev = 0; // a weak graphics chip draws fewer pixels: frames over 40 ms on average, twice at most
  const pace = (now) => {
    const dt = now - prev; prev = now;
    if (dt > 400 || sharp < 0.5) return;
    slow = slow * 0.95 + dt * 0.05;
    if (slow > 40) { sharp *= 0.68; slow = 0; size(); }
  };
  const size = () => {
    const q = Math.min(devicePixelRatio || 1, innerWidth < 700 ? 1.5 : 1.6) * sharp;
    W = view.clientWidth; H = view.clientHeight; asp = W / H; cv.width = Math.round(W * q); cv.height = Math.round(H * q); layWall();
    const a = fit(FILMS[0]), px = (d, z) => (z - d < 0.001 ? 50 : (a.f[d === 1 ? 1 : 0] * z - d / 2) / (z - d) * 100);
    still.style.objectPosition = `${px(asp, a.z[0])}% ${px(1, a.z[1])}%`;
  };
  new ResizeObserver(size).observe(view); size();

  // At the wall a few tiles come alive, a different one every moment.
  const slots = []; let beat = 0, turn = 0;
  const swap = (v) => {
    const pool = tiles.filter((li) => !li.hidden && li.firstElementChild.dataset.rail && !li.querySelector('video'));
    v.classList.remove('on');
    setTimeout(() => { if (!beat || !pool.length) return; const b = pool[(turn += 7) % pool.length].firstElementChild; if (b.querySelector('video')) return; b.append(v); v.src = b.dataset.rail; v.play().catch(() => {}); }, 400);
  };
  const life = (on) => {
    if (save || on === !!beat) return;
    if (!on) { clearInterval(beat); beat = 0; slots.forEach((v) => { v.pause(); v.classList.remove('on'); }); return; }
    if (!slots.length) for (let i = 0; i < (W < 700 ? 4 : 7); i++) { const v = Object.assign(document.createElement('video'), { muted: true, loop: true, playsInline: true, tabIndex: -1 }); v.addEventListener('playing', () => { if (beat) v.classList.add('on'); }); slots.push(v); }
    let n = 0; beat = setInterval(() => swap(slots[n++ % slots.length]), 1300);
    slots.forEach((v, i) => setTimeout(() => beat && swap(v), i * 180));
  };

  let paused = false, cur = null, lens = 0, mx = 0, my = 0, tx = 0, ty = 0, over = false, last = 0, held = false, awake = false, idle = false;
  if (fine && !calm) {
    view.addEventListener('pointermove', (e) => { const r = view.getBoundingClientRect(); tx = ((e.clientX - r.left) / W - 0.5) * asp; ty = (e.clientY - r.top) / H - 0.5; if (!over) { mx = tx; my = ty; } over = !e.target.closest('a,button'); });
    view.addEventListener('pointerleave', () => { over = false; });
  }
  const frame = (now) => {
    const r = root.getBoundingClientRect(), max = r.height - H;
    if (r.bottom < 0 || document.hidden || held) { FILMS.forEach((s) => run(s, false)); life(false); idle = true; return; }
    requestAnimationFrame(frame); pace(now);
    // The last stretch (one view) belongs to the wall, at rest.
    const target = clamp(-r.top / Math.max(1, max) * (N + 0.35), 0, N);
    cur = cur === null || calm || Math.abs(target - cur) > 1.5 ? target : cur + (target - cur) * 0.18;
    if (Math.abs(target - cur) < 0.0005) cur = target;
    const i = Math.min(N - 1, Math.floor(cur)), u = cur - i;
    let t = smooth(clamp((u - 0.32) / 0.68));
    if (calm) t = i === N - 1 && u > 0.5 ? 1 : 0;
    const a = FILMS[i], b = FILMS[i + 1] || pic, fa = fit(a), fb = fit(b);
    warm(a); if (b !== pic) warm(b); if (cur > N - 2.3) loadWall();
    FILMS.forEach((s, k) => run(s, !paused && t < 1 && (k === i || (k === i + 1 && (t > 0 || over)))));
    for (const s of [a, b]) if (s.video && s.video.readyState > 1 && !s.video.paused) { put(s, s.video); s.live = true; }
    const end = Math.hypot(asp, 1) / 2 * 1.06, S = Math.exp(Math.log(Math.max(1, end / fa.r)) * t), k = 1 - smooth(clamp(t * 1.15));
    lens += ((over && t < 0.02 ? 1 : 0) - lens) * 0.14; mx += (tx - mx) * 0.2; my += (ty - my) * 0.2;
    gl.viewport(0, 0, cv.width, cv.height);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, a.tex); gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, b.tex); gl.activeTexture(gl.TEXTURE0);
    gl.uniform2f(U.res, cv.width, cv.height); gl.uniform2f(U.aSize, ...fa.z); gl.uniform2f(U.aC, ...a.c); gl.uniform2f(U.aQ, fa.q[0] * k, fa.q[1] * k); gl.uniform1f(U.aR, fa.r); gl.uniform1f(U.aS, S);
    gl.uniform2f(U.bSize, ...fb.z); gl.uniform2f(U.bF, ...fb.f);
    gl.uniform1f(U.bS, Math.pow(fa.r * S / Math.max(end, fa.r), 0.55)); gl.uniform1f(U.t, t); gl.uniform1f(U.cyan, 0); gl.uniform1f(U.lens, lens); gl.uniform2f(U.m, mx, my); gl.uniform1f(U.time, calm || paused ? 0 : now / 1000 % 100); gl.uniform1f(U.blur, 0.22 * Math.sin(Math.PI * t));
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (!gl.isContextLost() && (a.live || a.warmed)) root.classList.add('is-live');
    const at = t < 0.16 ? i : t > 0.93 ? i + 1 : -1;
    if (at !== last) {
      last = at; root.classList.toggle('moving', at < 0); root.classList.toggle('at-wall', at === N); wall.inert = at !== N;
      caps.forEach((c) => { const on = +c.dataset.i === at; c.classList.toggle('on', on); c.inert = !on; });
    }
    life(at === N && !paused);
    const near = Math.round(cur); dots.forEach((d, j) => d.classList.toggle('on', j === near));
  };
  addEventListener('motion', (e) => { paused = e.detail; }); // the header's button (assets/js/app.js)
  const start = () => { if (!awake || idle) { awake = true; idle = false; requestAnimationFrame(frame); } };
  wall.inert = true; caps.forEach((c) => { c.inert = !c.classList.contains('on'); }); dots[0]?.classList.add('on');
  // The first film is a plain still until the page has settled or the visitor moves: the drawing never delays the load.
  const wake = () => { if (!awake) { warm(FILMS[0]); warm(FILMS[1]); start(); } };
  ['scroll', 'pointermove', 'touchstart', 'keydown'].forEach((e) => addEventListener(e, wake, { passive: true, once: true }));
  addEventListener('load', () => setTimeout(wake, 2500));
  new IntersectionObserver(([e]) => { if (e.isIntersecting && awake) start(); }, { rootMargin: '0px 0px -30% 0px' }).observe(root);
  document.addEventListener('visibilitychange', () => { if (!document.hidden && awake) start(); });
  // A phone short of memory can take the drawing away: the still stands in until it is given back, then everything is rebuilt.
  cv.addEventListener('webglcontextlost', (e) => { e.preventDefault(); root.classList.remove('is-live'); });
  cv.addEventListener('webglcontextrestored', () => { program(); FILMS.forEach((s) => { s.tex = texture(); s.live = s.warm = s.warmed = false; }); pic.tex = texture(); if (wallOn) drawWall(); start(); });
  window.dive = { hold(on) { held = on; if (!on && awake) start(); } };
})();

// The close: the pool of cyan shrinks into the dot of the logo.
(() => {
  const sec = document.querySelector('.cta'), pool = sec?.querySelector('.cta-card'), mark = sec?.querySelector('.cta-logo svg');
  if (!pool || !mark || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const dot = [...mark.querySelectorAll('circle,ellipse,path')].find((e) => /00c2ff/i.test(e.outerHTML));
  if (!dot) return;
  sec.classList.add('closes');
  let cur = null, tick = 0; // the circle follows the scroll softly: one notch of a wheel is a movement, not a jump
  const close = () => {
    const r = sec.getBoundingClientRect(), held = pool.contains(document.activeElement) && document.activeElement.matches(':focus-visible'), o = pool.parentElement.getBoundingClientRect(), H = o.height, W = o.width;
    if (r.top > H || r.bottom < 0) { cur = null; return; }
    const goal = held ? 0 : clamp01((-r.top / Math.max(1, r.height - H) - 0.35) / 0.55), b = dot.getBoundingClientRect();
    cur = cur === null || held || document.documentElement.classList.contains('still') || Math.abs(goal - cur) < 0.002 ? goal : cur + (goal - cur) * 0.15; const p = cur;
    if (cur !== goal && !tick) tick = requestAnimationFrame(() => { tick = 0; close(); });
    const x = b.left - o.left + b.width / 2, y = b.top - o.top + b.height / 2, big = Math.hypot(Math.max(x, W - x), Math.max(y, H - y)) + 4, e = 1 - Math.pow(1 - p, 3);
    pool.style.clipPath = p ? `circle(${big + (b.width / 2 - big) * e}px at ${x}px ${y}px)` : ''; pool.classList.toggle('shut', p > 0.06); document.documentElement.classList.toggle('cta-shut', p > 0.06); /* never inert: someone on a keyboard still reaches the links, and the pool opens for them */ mark.parentElement.inert = p <= 0.06;
  };
  const clamp01 = (x) => Math.min(1, Math.max(0, x));
  addEventListener('scroll', close, { passive: true }); addEventListener('resize', close); pool.addEventListener('focusin', close); pool.addEventListener('focusout', () => setTimeout(close)); close();
})();
