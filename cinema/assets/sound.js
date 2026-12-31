// 드림스타 시네마 홈페이지 소리 — CineForge Studio가 올린다(backend/homepage.py). 보는 작품·회차에 맞는 곡이 이어진다.
// 브라우저가 소리 자동 재생을 막으므로 [소리 켜기]를 눌러야 시작한다. 곡 목록: media/music/tracks.json
(async () => {
  const base = new URL('../media/music/', import.meta.url);
  let tracks;
  try { const r = await fetch(new URL('tracks.json', base), { cache: 'no-cache' }); if (!r.ok) return; tracks = await r.json(); } catch { return; }
  if (!Object.keys(tracks).length) return;
  const LEVEL = 0.55, FADE = 1200, $ = q => document.querySelector(q);
  const btn = document.createElement('button');
  btn.type = 'button'; btn.className = 'sound'; btn.setAttribute('aria-pressed', 'false');
  btn.innerHTML = '<span class="sound__bars" aria-hidden="true"><i></i><i></i><i></i></span><span class="sound__text">소리 켜기</span><span class="sound__title" aria-live="polite"></span>';
  $('.bar').after(btn);
  const label = btn.querySelector('.sound__text'), title = btn.querySelector('.sound__title');
  let on = false, now = null, hover = null;
  const players = new Map();                       // 곡 하나에 오디오 하나 — 돌아오면 멈춘 곳부터
  const player = key => {
    if (!players.has(key)) {
      const a = new Audio(new URL(tracks[key].src, base)); a.loop = true; a.volume = 0; a.preload = 'auto';
      players.set(key, { a, goal: 0 });
    }
    return players.get(key);
  };
  let last = 0, raf = 0;
  const step = t => {
    const d = Math.max(0, Math.min(100, t - last)) / FADE * LEVEL; last = t; let busy = false;
    for (const p of players.values()) {
      const v = p.a.volume, n = v < p.goal ? Math.min(p.goal, v + d) : Math.max(p.goal, v - d);
      if (n !== v) p.a.volume = n;
      if (Math.abs(n - p.goal) > 0.001 && (!d || p.a.volume !== v)) busy = true;      // iOS는 소리 크기를 못 바꾸므로 바로 멈춘다
      else if (!p.goal && !p.a.paused) p.a.pause();
    }
    raf = busy ? requestAnimationFrame(step) : 0;
  };
  const fade = () => { if (!raf) { last = performance.now(); raf = requestAnimationFrame(step); } };
  const play = key => {
    if (key === now) return;
    now = key;
    for (const p of players.values()) p.goal = 0;
    if (key) { const p = player(key); p.goal = LEVEL; p.a.play().catch(() => { if (now === key && on) set(false); }); }
    title.textContent = key ? tracks[key].title || '' : '';
    fade();
  };
  const has = k => (tracks[k] ? k : null);
  const middle = el => { const r = el?.getBoundingClientRect(); return !!r && r.top <= innerHeight / 2 && r.bottom > innerHeight / 2; };
  const OPEN = '.ep--open,.leps__one.is-open';                // 조선검객사 · 마지막 통역의 열린 회차
  const song = el => (el ? has((el.closest('#last') ? 'last_ep' : 'ep') + el.dataset.ep) : null);
  const episode = inLast => {
    const here = el => !!el && !!el.closest('#last') === inLast;
    if (hover) return here(hover) ? hover : null;
    if (innerWidth / innerHeight > 0.86) return null;          // 넓은 화면은 가리킨 회차, 세로 화면은 가운데에 온 회차
    return [...document.querySelectorAll(OPEN)].filter(here).find(middle) || null;
  };
  const pick = () => {
    if (middle($('#overlap'))) return has('overlap');
    if (middle($('#last'))) return song(episode(true)) || has('last');
    if (middle($('#sword'))) return has('sword') || has('theme');
    if (middle($('.story'))) return song(episode(false)) || has('theme');
    if (middle($('#making'))) return now || has('theme');      // 제작 과정은 듣던 곡을 이어서
    return has('theme') || has('overlap');
  };
  const update = () => play(on && !document.hidden && !$('#player')?.open ? pick() : null);
  const set = v => {
    on = v; btn.classList.toggle('is-on', v); btn.setAttribute('aria-pressed', String(v)); label.textContent = v ? '소리 끄기' : '소리 켜기'; update();
  };
  btn.addEventListener('click', () => set(!on));
  for (const el of document.querySelectorAll(OPEN)) {
    el.addEventListener('pointerenter', e => { if (e.pointerType === 'mouse') { hover = el; update(); } });
    el.addEventListener('pointerleave', () => { if (hover === el) { hover = null; update(); } });
    el.addEventListener('focusin', () => { hover = el; update(); });
    el.addEventListener('focusout', () => { if (hover === el) { hover = null; update(); } });
  }
  document.addEventListener('visibilitychange', update);
  const dialog = $('#player');
  if (dialog) new MutationObserver(update).observe(dialog, { attributes: true, attributeFilter: ['open'] });
  let timer = 0;
  addEventListener('scroll', () => { if (on && !timer) timer = setTimeout(() => { timer = 0; update(); }, 250); }, { passive: true });
})();
