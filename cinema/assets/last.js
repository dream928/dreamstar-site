// 마지막 통역 — 문이 열리고 만찬장으로 들어간 뒤, 스크롤을 따라 줄거리의 낱말이 뒤에서부터 빈 괄호로 바뀐다
const root = document.querySelector('#last'), $ = q => root.querySelector(q);
const open = $('.last__open'), film = $('.last__film'), words = [...root.querySelectorAll('.last__text s')];
const calm = document.documentElement.classList.contains('calm');
const clamp = v => Math.max(0, Math.min(1, v));
if (calm) film.poster = './media/last/hall.jpg';
let raf = 0;
const draw = () => {
  raf = 0;
  const r = open.getBoundingClientRect(), p = -r.top / (r.height - innerHeight);
  if (p < -1 || p > 2) return;
  open.classList.toggle('is-text', p > .2);
  open.classList.toggle('is-end', p > .88);
  const gone = Math.round(clamp((p - .5) / .33) * words.length);
  words.forEach((w, i) => w.classList.toggle('is-gone', i >= words.length - gone));
};
const ask = () => { raf ||= requestAnimationFrame(draw); };
addEventListener('scroll', ask, { passive: true });
addEventListener('resize', ask);
draw();
if (!calm) {
  // 만찬장 장면은 한 번만 재생하고 마지막 화면(남청색 무대)에 멈춘다. 완전히 벗어났다 돌아오면 처음부터
  new IntersectionObserver(([e]) => {
    if (e.intersectionRatio >= .5) { if (!film.ended) film.play().catch(() => {}); } else if (!e.isIntersecting) { film.pause(); if (film.currentTime) film.currentTime = 0; }
  }, { threshold: [0, .5] }).observe($('.last__pin'));
  const seen = new IntersectionObserver(list => { for (const e of list) e.isIntersecting ? e.target.play().catch(() => {}) : e.target.pause(); }, { threshold: .2 });
  for (const v of root.querySelectorAll('.last__one video,.leps video')) seen.observe(v);
}
