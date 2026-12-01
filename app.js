// 문파런 화면 (GitHub Pages). 경주 계산은 race.js, 문파장 조작 전달 · 저장은 Firebase Realtime Database.
// 모든 화면은 /room/round 의 시드 · 시작 시각 · 일시정지 값으로 같은 경주를 같은 순간에 그린다.
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js';
import { getAuth, onAuthStateChanged, signInAnonymously, signInWithEmailAndPassword, signOut, updatePassword, reauthenticateWithCredential, EmailAuthProvider } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js';
import { getDatabase, ref, onValue, onChildAdded, set, update, push, remove, runTransaction, serverTimestamp, onDisconnect, query, orderByChild, startAt, limitToLast } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-database.js';
import { firebaseConfig, LEADER_EMAIL, LEADER_UID, codeToPassword } from './firebase-config.js?v=20261201a';
import { COUNT_MS, SEP, keyOf, newSeed, shuffle, SK, drawOrder, GRID_LANES, gridOf, trackAt, makeHeats, pos, activeOf, locate, prevWinners, revealedAt } from './race.js?v=20261201a';

const fbApp = initializeApp(firebaseConfig);
const auth = getAuth(fbApp), db = getDatabase(fbApp);

const BANNER_MS = 1700, GO_MS = 700;
const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
const root = document.documentElement;
const $ = id => document.getElementById(id);

// 명단 · 인원 · 줄 자리는 Firebase /room/roster 에서 온다 (처음엔 비어 있음). 내 번호만 이 브라우저에 기억.
const state = {
  members: [],
  lineup: null, // 출발 줄 서는 자리 (null = 명단 순서)
  myNo: 0, // 내 도깨비불 번호 (0 = 없음)
  ready: false, // 경주가 끝난 뒤 '자리 섞기'를 누르면 다음 판 출발 대기 화면으로
  drawCount: 3,
  allowDup: false,
  round: null,
  history: [],
  uid: null,
  leader: false,
  viewers: 0,
  connected: true,
};
// 서버 시각: 기기 시계가 달라도 모두 같은 시각으로 그리도록 Firebase 서버와의 차이를 더한다
let offset = 0;
const serverNow = () => Date.now() + offset;
const elapsed = r => (r.status === 'paused' && r.pausedAt != null ? r.pausedAt : serverNow()) - r.startAt - r.pausedTotal;
const lineupOf = n => state.lineup && state.lineup.length === n ? state.lineup : [...Array(n).keys()];
const arr = x => Array.isArray(x) ? x : x ? Object.values(x) : [];


/* ---------- 명단 입력 ---------- */
function addTokens(parts) {
  let n = 0;
  for (const raw of parts) {
    const t = raw.trim();
    if (!t) continue;
    state.members.push(t.slice(0, 24));
    n++;
  }
  return n;
}
const isLocked = () => !!state.round && !state.ready && (state.round.status === 'live' || state.round.status === 'paused');
const dupFlags = () => { const seen = new Set(); return state.members.map(m => { const k = m.trim().toLowerCase(); if (seen.has(k)) return true; seen.add(k); return false; }); };
const setCount = v => { state.drawCount = Math.max(1, Math.min(999, Math.round(+v) || 1)); renderSetup(); saveRoster(); };

function bindTagInput(input) {
  const flush = all => {
    if (isLocked()) return;
    const v = input.value;
    if (!all && !SEP.test(v)) return;
    const parts = v.split(SEP);
    const rest = all ? '' : parts.pop();
    const added = addTokens(parts);
    input.value = rest.replace(/^\s+/, '');
    if (added) { renderSetup(); saveRoster(); }
  };
  input.addEventListener('input', e => { if (!e.isComposing) flush(false); });
  input.addEventListener('compositionend', () => flush(false));
  input.addEventListener('paste', e => {
    const t = (e.clipboardData && e.clipboardData.getData('text')) || '';
    if (!SEP.test(t)) return;
    e.preventDefault();
    input.value += t;
    flush(false);
  });
  input.addEventListener('keydown', e => {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === 'Enter') { e.preventDefault(); flush(true); }
    else if (e.key === 'Backspace' && input.value === '' && !isLocked() && state.members.length) { state.members.pop(); renderSetup(); saveRoster(); }
  });
  input.addEventListener('blur', () => flush(true));
}
bindTagInput($('memInput'));
$('memBox').addEventListener('click', e => { if (e.target === e.currentTarget || e.target.classList.contains('chips')) $('memInput').focus(); });
document.addEventListener('click', e => {
  const x = e.target.closest('.chip .x');
  if (!x || isLocked()) return;
  state.members.splice(+x.dataset.i, 1);
  renderSetup(); saveRoster();
});
$('dupBtn').addEventListener('click', () => {
  const f = dupFlags(), n = f.filter(Boolean).length;
  state.members = state.members.filter((_, i) => !f[i]);
  renderSetup(); saveRoster();
  if (n) toast(`중복 ${n}개를 지웠어요`);
});
(() => {
  const btn = $('memClear');
  let timer = null;
  btn.addEventListener('click', () => {
    if (!timer) {
      btn.textContent = '한 번 더 누르면 다 지워져요'; btn.classList.add('armed');
      timer = setTimeout(() => { timer = null; btn.textContent = '다 지우기'; btn.classList.remove('armed'); }, 3000);
      return;
    }
    clearTimeout(timer); timer = null;
    btn.textContent = '다 지우기'; btn.classList.remove('armed');
    state.members = [];
    renderSetup(); saveRoster();
  });
})();
$('cntMinus').addEventListener('click', () => setCount(state.drawCount - 1));
$('cntPlus').addEventListener('click', () => setCount(state.drawCount + 1));
$('cntAll').addEventListener('click', () => setCount(distinctCount() || 1));
$('cnt').addEventListener('change', e => setCount(e.target.value));
$('allowDup').addEventListener('change', e => { state.allowDup = e.target.checked; renderSetup(); saveRoster(); });

// 칩 앞 번호 배지 = 경주장의 그 도깨비불 색. 경주 전에 내 색을 알 수 있다.
function chip(label, i, dup, col) {
  const c = document.createElement('span');
  c.className = 'chip' + (dup ? ' dup' : '');
  c.dataset.i = i;
  const n = document.createElement('span'); n.className = 'n'; n.textContent = String(i + 1); n.style.background = col; c.append(n);
  const t = document.createElement('span'); t.className = 't'; t.textContent = label; c.append(t);
  if (dup) { const d = document.createElement('em'); d.textContent = '중복'; c.append(d); }
  const x = document.createElement('button');
  x.type = 'button'; x.className = 'x leader-only'; x.dataset.i = i;
  x.setAttribute('aria-label', `${label} 지우기`); x.textContent = '×'; x.disabled = isLocked();
  c.append(x);
  return c;
}
// 같은 닉네임을 여러 번 넣는 것은 허용 (기여도 높은 사람 가중치, 2026-12-01 jay). 막지 않고 안내만 한다.

const distinctCount = () => new Set(state.members.map(keyOf)).size;
function setupProblem() {
  const m = state.members.length, c = state.drawCount, people = distinctCount();
  if (!m) return '닉네임을 먼저 넣어 주세요.';
  if (!state.allowDup && c > people) return `뽑을 인원 ${c}명이 문파원 ${people}명보다 많아요. ‘중복 당첨 허용’을 켜거나 인원을 줄여 주세요.`;
  return '';
}
function renderSetup() {
  const locked = isLocked(), flags = dupFlags(), pal = paletteOf(state.members);
  $('memChips').replaceChildren(...state.members.map((m, i) => chip(m, i, flags[i], pal[i])));
  const people = distinctCount();
  $('memCount').textContent = people < state.members.length ? `${people}명 · 도깨비불 ${state.members.length}개` : `${people}명`;
  $('drawNote').textContent = state.allowDup ? `${state.drawCount}판 · 판마다 1등` : `${people}명 중 ${state.drawCount}명`;
  $('cnt').value = state.drawCount;
  const dups = flags.filter(Boolean).length;
  $('dupBtn').textContent = dups ? `중복 지우기 (${dups})` : '중복 지우기';
  $('dupBtn').disabled = locked || !dups;
  $('dupNote').hidden = !dups;
  $('dupNote').textContent = dups ? `중복 닉네임이 ${dups}개 있어요. 의도한 거면 그대로 진행하세요.` : '';
  for (const id of ['memInput', 'allowDup', 'memClear', 'cnt', 'cntMinus', 'cntPlus', 'cntAll']) $(id).disabled = locked;
  $('allowDup').checked = state.allowDup;
  $('lockNote').hidden = !locked;
  const p = setupProblem();
  $('setupWarn').hidden = !p || locked;
  $('setupWarn').textContent = p;
  $('startErr').hidden = true;
  renderEntrants();
  if (!locked) renderLive();
}
// 경주장 위 '참여 인원': 경주 중엔 그 판에 나간 명단, 출발 전엔 지금 명단. 번호 배지 색 = 경주장의 불 색
let entrantsKey = '';
function renderEntrants() {
  const r = state.round, pool = r && !state.ready ? r.pool : state.members;
  const people = new Set(pool.map(keyOf)).size;
  $('entrantsCount').textContent = people < pool.length ? `${people}명 · 도깨비불 ${pool.length}개` : `${people}명`;
  const key = pool.join('\n') + '|' + state.myNo;
  if (key === entrantsKey) return;
  entrantsKey = key;
  const pal = paletteOf(pool), mine = state.myNo >= 1 && state.myNo <= pool.length ? keyOf(pool[state.myNo - 1]) : null;
  if (!pool.length) { const p = document.createElement('p'); p.className = 'empty'; p.textContent = '아직 명단이 없어요.'; $('entrantList').replaceChildren(p); return; }
  $('entrantList').replaceChildren(...pool.map((m, i) => {
    const c = document.createElement('span');
    c.className = 'entrant' + (mine && keyOf(m) === mine ? ' me' : '');
    const b = document.createElement('span'); b.className = 'no-badge'; b.textContent = String(i + 1); b.style.background = pal[i];
    c.append(b, m);
    if (mine && keyOf(m) === mine) { const e = document.createElement('em'); e.textContent = '나'; c.append(e); }
    return c;
  }));
}

/* ---------- 트랙 그리기 ---------- */
const cv = $('track'), ctx = cv.getContext('2d');
const fx = $('fx'), fctx = fx.getContext('2d');
const colors = {};
let G = null;
function readColors() {
  const cs = getComputedStyle(root);
  for (const k of ['bg', 'surface-2', 'ink', 'muted', 'line', 'accent', 'hot', 'gold', 'blue', 'silver', 'bronze', 'field', 'lane', 'lane-edge', 'prank', 'ice']) colors[k] = cs.getPropertyValue('--' + k).trim();
}
function rgba(hex, a) {
  const h = hex.replace('#', '');
  return `rgba(${parseInt(h.slice(0, 2), 16)},${parseInt(h.slice(2, 4), 16)},${parseInt(h.slice(4, 6), 16)},${a})`;
}
function buildGeom(w, h) {
  // 트랙 띠를 넓게 (2026-12-01 jay: 공이 너무 작아 숫자가 안 보임 → 공 지름 폰 19px · PC 23px, 줄 3개)
  // 폰은 줄 4개(띠 72), PC는 줄 5개(띠 118). 줄이 많을수록 덜 겹친다
  const lanes = w < 600 ? 4 : 5, band = w < 600 ? 72 : 118, m = 10, R = band * 0.95;
  const x0 = m + band / 2, y0 = m + band / 2, x1 = w - m - band / 2, y1 = h - m - band / 2;
  const sw = x1 - x0 - 2 * R, sh = y1 - y0 - 2 * R, arc = Math.PI * R / 2;
  const segs = [
    { t: 'L', len: sw, p: [x0 + R, y0], d: [1, 0], n: [0, -1] },
    { t: 'A', len: arc, c: [x1 - R, y0 + R], a0: -Math.PI / 2 },
    { t: 'L', len: sh, p: [x1, y0 + R], d: [0, 1], n: [1, 0] },
    { t: 'A', len: arc, c: [x1 - R, y1 - R], a0: 0 },
    { t: 'L', len: sw, p: [x1 - R, y1], d: [-1, 0], n: [0, 1] },
    { t: 'A', len: arc, c: [x0 + R, y1 - R], a0: Math.PI / 2 },
    { t: 'L', len: sh, p: [x0, y1 - R], d: [0, -1], n: [-1, 0] },
    { t: 'A', len: arc, c: [x0 + R, y0 + R], a0: Math.PI },
  ];
  const L = segs.reduce((s, g) => s + g.len, 0);
  // f0: 출발·결승선 자리 = 윗변의 80% 지점 (출발 대기 줄이 직선 위에 서도록)
  return { w, h, band, lanes, R, x0, y0, x1, y1, segs, L, f0: (sw * 0.8) / L };
}
// f: 트랙 위 자리 (0 = 출발·결승선, 1 = 한 바퀴, 음수 = 출발선 뒤), d: 트랙 가운데선에서 바깥쪽으로 떨어진 거리
function pointAt(f, d) {
  let s = ((((f + G.f0) % 1) + 1) % 1) * G.L;
  for (const g of G.segs) {
    if (s <= g.len) {
      if (g.t === 'L') return [g.p[0] + g.d[0] * s + g.n[0] * d, g.p[1] + g.d[1] * s + g.n[1] * d];
      const a = g.a0 + (s / g.len) * (Math.PI / 2);
      return [g.c[0] + Math.cos(a) * (G.R + d), g.c[1] + Math.sin(a) * (G.R + d)];
    }
    s -= g.len;
  }
  return [G.x0 + G.R, G.y0];
}
function roundRect(x0, y0, x1, y1, r) {
  ctx.beginPath();
  ctx.moveTo(x0 + r, y0); ctx.lineTo(x1 - r, y0); ctx.arc(x1 - r, y0 + r, r, -Math.PI / 2, 0);
  ctx.lineTo(x1, y1 - r); ctx.arc(x1 - r, y1 - r, r, 0, Math.PI / 2);
  ctx.lineTo(x0 + r, y1); ctx.arc(x0 + r, y1 - r, r, Math.PI / 2, Math.PI);
  ctx.lineTo(x0, y0 + r); ctx.arc(x0 + r, y0 + r, r, Math.PI, Math.PI * 1.5);
  ctx.closePath();
}
function sizeCanvas() {
  const w = cv.clientWidth || cv.parentElement.clientWidth;
  // 폰은 세로로 길게(폭×1.6), PC는 폭×0.52 (가운데 순위판 자리를 남기도록 최소 500)
  const h = Math.round(w < 600 ? Math.min(640, Math.max(480, w * 1.6)) : Math.min(600, Math.max(500, w * 0.52)));
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  if (!G || G.w !== w || G.h !== h || cv.width !== Math.round(w * dpr)) {
    cv.style.height = h + 'px';
    cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
    fx.style.height = h + 'px'; fx.width = cv.width; fx.height = cv.height;
    G = buildGeom(w, h);
    // 순위판 자리 = 트랙 안쪽 마당에서 조금 들어온 곳. 순위판은 이 칸을 넘지 않는다.
    // 가운데 칸이 180px보다 좁은 폰에서는 순위판을 경주장 아래로 뺀다 (2026-12-01 jay: "너무 좁으면 그냥 밑으로 빼자")
    const inset = 14, b2 = G.band / 2, fl = $('field').style, fieldW = G.x1 - G.x0 - G.band - inset * 2;
    const below = fieldW < 180;
    $('stage').classList.toggle('board-below', below);
    if (below) { fl.left = fl.right = fl.top = fl.bottom = fl.width = fl.height = ''; }
    else {
      fl.left = `${G.x0 + b2 + inset}px`; fl.right = 'auto'; fl.bottom = 'auto';
      fl.top = `calc(var(--hud-h) + ${G.y0 + b2 + inset}px)`;
      fl.width = `${Math.max(0, fieldW)}px`;
      fl.height = `${Math.max(0, G.y1 - G.y0 - G.band - inset * 2)}px`;
    }
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  fctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}
function drawTrack() {
  const { w, h, band, R, x0, y0, x1, y1 } = G, b2 = band / 2;
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = colors.bg; ctx.fillRect(0, 0, w, h);
  // 트랙 바닥
  roundRect(x0 - b2, y0 - b2, x1 + b2, y1 + b2, R + b2); ctx.fillStyle = colors.lane; ctx.fill();
  ctx.lineWidth = 2; ctx.strokeStyle = colors['lane-edge']; ctx.stroke();
  // 안쪽 마당
  roundRect(x0 + b2, y0 + b2, x1 - b2, y1 - b2, Math.max(4, R - b2));
  const g = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, Math.max(w, h) * 0.6);
  g.addColorStop(0, rgba(colors.accent, 0.10)); g.addColorStop(1, colors.field);
  ctx.fillStyle = g; ctx.fill();
  ctx.strokeStyle = colors['lane-edge']; ctx.stroke();
  // 줄 사이 점선
  const us = band - 8;
  ctx.save(); ctx.setLineDash([6, 9]); ctx.lineWidth = 1; ctx.strokeStyle = rgba(colors.muted, 0.28);
  for (let j = 1; j < G.lanes; j++) { const o = -us / 2 + j * us / G.lanes; roundRect(x0 - o, y0 - o, x1 + o, y1 + o, Math.max(2, R + o)); ctx.stroke(); }
  ctx.restore();
  // 출발·결승선 (체크무늬): 윗변 오른쪽. 출발 대기 줄이 그 뒤(왼쪽) 직선 위에 선다.
  const rows = Math.round(band / 11), [fx] = pointAt(0, 0), sq = band / rows;
  for (let row = 0; row < rows; row++) for (let c = 0; c < 2; c++) {
    ctx.fillStyle = (row + c) % 2 ? colors.ink : colors.bg;
    ctx.fillRect(fx - sq + c * sq, y0 - b2 + row * sq, sq, sq);
  }
  ctx.fillStyle = colors.muted; ctx.font = `600 10px 'IBM Plex Sans KR', sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
  ctx.fillText('출발 · 결승', fx, y0 + b2 + 3);
}
/* ---------- 도깨비불 색: 사람마다 한 색 (같은 사람을 두 번 넣으면 두 불이 같은 색) ----------
   색상을 황금각(137.5°)씩 돌려서 명단에서 이웃한 사람끼리, 그래서 트랙에서 이웃한 불끼리 색이 확 다르게. 밝기도 두 단계로 번갈아. */
function oklchHex(L, C, hDeg) {
  const h = hDeg * Math.PI / 180, a = C * Math.cos(h), b = C * Math.sin(h);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.2914855480 * b) ** 3;
  const enc = x => { x = Math.max(0, Math.min(1, x)); x = x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055; return Math.round(x * 255).toString(16).padStart(2, '0'); };
  return '#' + enc(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s) + enc(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s) + enc(-0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s);
}
const personColor = j => oklchHex(j % 2 ? 0.7 : 0.83, j % 2 ? 0.15 : 0.13, (30 + j * 137.508) % 360);
let palKey = null, palVal = [];
function paletteOf(pool) {
  const key = pool.join('\n');
  if (key !== palKey) {
    const idx = new Map();
    palVal = pool.map(m => { const k = keyOf(m); if (!idx.has(k)) idx.set(k, idx.size); return personColor(idx.get(k)); });
    palKey = key;
  }
  return palVal;
}
// 공 위 닉네임: 8글자가 넘으면 7글자 + '…'. 글씨 색은 공 색을 흰색 쪽으로 25% 밝혀서 트랙 위에서도 잘 읽히게
const shortName = s => { const a = Array.from(String(s)); return a.length > 8 ? a.slice(0, 7).join('') + '…' : a.join(''); };
const lightCache = new Map(), nameShow = new Map();
function lightOf(hex) {
  if (!lightCache.has(hex)) {
    const h = hex.replace('#', '');
    lightCache.set(hex, '#' + [0, 2, 4].map(j => { const v = parseInt(h.slice(j, j + 2), 16); return Math.round(v + (255 - v) * 0.25).toString(16).padStart(2, '0'); }).join(''));
  }
  return lightCache.get(hex);
}
// 내 번호 하이라이트 (2026-12-01 jay): 그 번호 사람의 불 전부 (같은 사람을 두 번 넣었으면 두 불 다)
const myKeyIn = pool => state.myNo >= 1 && state.myNo <= pool.length ? keyOf(pool[state.myNo - 1]) : null;
// 줄(레인, 폰 4 · PC 5). 앞 불과 너무 붙으면 여유 있는 줄로 부드럽게 비켜 간다. 화면 꾸밈일 뿐 결과·진행률과는 상관없다.
let LS = { key: '' };
function draw(r, loc) {
  sizeCanvas();
  drawTrack();
  const racing = r && loc;
  const pool = racing ? r.pool : state.members;
  const n = pool.length;
  const pal = paletteOf(pool);
  const myKey = myKeyIn(pool), isMine = i => !!myKey && keyOf(pool[i]) === myKey;
  const H = racing ? r.heats[loc.h] : null;
  const tau = H && (loc.phase === 'race' || loc.phase === 'hold' || loc.phase === 'end') ? loc.tau : 0;
  const xs = pool.map((_, i) => H ? pos(tau, H.T[i], H.P[i]) : 0);
  const crossed = i => !!H && H.T[i] <= tau;
  // 출발 대기 줄: 경주 중엔 그 판의 줄, 대기 화면에선 지금 줄 서는 자리 (명단 순서 또는 '자리 섞기' 결과)
  const grid = H || gridOf(lineupOf(n));
  const fOf = (i, t = tau) => trackAt(grid, i, Math.min(1.04, H ? pos(t, H.T[i], H.P[i]) : 0));
  const fs = pool.map((_, i) => fOf(i));
  // 순위: 도착한 불은 들어온 순서, 나머지는 트랙 위에서 앞선 순 (한 바퀴만 도니까 트랙 위 앞뒤 = 순위)
  const order = [...Array(n).keys()].sort((a, b) => {
    const ca = crossed(a), cb = crossed(b);
    if (ca && cb) return H.T[a] - H.T[b];
    if (ca !== cb) return ca ? -1 : 1;
    return fs[b] - fs[a];
  });
  const leader = H && loc.phase === 'race' ? order.find(i => !crossed(i)) : -1;

  const band = G.band, b2 = band / 2, usable = band - 8, lanes = G.lanes;
  // 출발 줄(4명씩)의 자리 → 그리는 줄 (PC 5줄이면 양 끝과 그 안쪽에 고르게)
  const laneOf = l0 => lanes === GRID_LANES ? l0 : Math.round(l0 * (lanes - 1) / (GRID_LANES - 1));
  const rad = band < 66 ? 9.5 : 11.5;
  const laneD = l => -usable / 2 + (l + 0.5) * (usable / lanes);
  const now = performance.now();
  const live = !!H && (loc.phase === 'race' || loc.phase === 'hold');
  const rankPos = new Array(n);
  order.forEach((i, q) => { rankPos[i] = q; });
  const waiting = i => !!H && tau < H.go[i];
  // 결승선을 지난 불은 0.6초에 걸쳐 사라진다 (먼저 들어온 3명만 남김). 들어온 불이 결승선에 쌓여 번호를 가리지 않게.
  const shown = i => isMine(i) || !crossed(i) || rankPos[i] < 3 ? 1 : Math.max(0, 1 - (tau - H.T[i]) / 600);
  // 지금 걸린 효과 (내 스킬 / 맞은 방해)
  const S = pool.map((_, i) => live && !crossed(i) ? { self: activeOf(H.P[i].ev, tau, 'self'), deb: activeOf(H.P[i].ev, tau, 'debuff') } : {});
  // 줄 고르기: 출발 대기 줄의 자기 줄에서 시작. 달리는 중엔 앞쪽 불부터 차례로, 지금 줄에서 앞 불과 지름 1.1배보다 가까우면 더 여유 있는 줄로
  const sKey = `${racing ? `${r.id}:${loc.h}` : 'idle'}|${n}|${G.w}`;
  if (LS.key !== sKey) LS = { key: sKey, lane: grid.lane0.map(laneOf), d: grid.lane0.map(l0 => laneD(laneOf(l0))), f: fs.slice(), t: now };
  const dt = Math.min(100, Math.max(0, now - LS.t));
  LS.t = now;
  // 대기 화면: '자리 섞기'를 누르면 불들이 새 자리로 미끄러져 간다
  if (!H) {
    LS.lane = grid.lane0.map(laneOf);
    const k = reduce ? 1 : Math.min(1, dt / 120);
    for (let i = 0; i < n; i++) LS.f[i] += (fs[i] - LS.f[i]) * k;
  }
  if (live && tau > 0) {
    const sArc = fs.map(f => (f + 1) * G.L), need = rad * 2.2, last = new Array(lanes).fill(Infinity);
    const room = (l, i) => last[l] === Infinity ? G.L : last[l] - sArc[i];
    for (const i of [...Array(n).keys()].filter(i => shown(i) > 0).sort((a, b) => sArc[b] - sArc[a])) {
      let best = LS.lane[i];
      if (!waiting(i) && room(best, i) < need) for (let l = 0; l < lanes; l++) if (room(l, i) > room(best, i) + 4) best = l;
      LS.lane[i] = best; last[best] = sArc[i];
    }
  }
  for (let i = 0; i < n; i++) {
    const step = reduce ? Infinity : 0.08 * dt, gap = laneD(LS.lane[i]) - LS.d[i];
    LS.d[i] += Math.max(-step, Math.min(step, gap));
  }
  const pts = pool.map((_, i) => {
    let d = LS.d[i];
    if (S[i].deb && S[i].deb.dk === 'stun' && !reduce) d += Math.sin(now * 0.04 + i) * 2.5;
    const f = H ? fs[i] : LS.f[i], [px, py] = pointAt(f, d);
    return { f, d, px, py };
  });
  // 방해 스킬: 쏜 불은 자기 색 고리가 퍼지고, 맞은 불에는 쏜 사람 색 고리가 조여 든다. 막은 불은 금색 고리.
  if (live && !reduce) for (const c of H.log) {
    const age = tau - c.t0;
    if (!c.hit || age < 0 || age > 550) continue;
    const a = 1 - age / 550, from = pts[c.by];
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = rgba(pal[c.by], 0.9 * a);
    ctx.beginPath(); ctx.arc(from.px, from.py, rad * (1.5 + (c.aoe ? 5 : 2.5) * (1 - a)), 0, Math.PI * 2); ctx.stroke();
    for (const v of c.targets.concat(c.blocked)) {
      const to = pts[v];
      ctx.strokeStyle = rgba(c.blocked.includes(v) ? colors.gold : pal[c.by], 0.95 * a);
      ctx.beginPath(); ctx.arc(to.px, to.py, rad * (1.2 + 3 * a), 0, Math.PI * 2); ctx.stroke();
    }
  }
  const casting = i => { for (let j = H.log.length - 1; j >= 0; j--) { const c = H.log[j]; if (c.by === i && c.hit && tau >= c.t0 && tau - c.t0 < 700) return SK[c.name].icon; } return null; };
  // 스킬 이름표: 쓴 사람은 1초, 막은 사람은 0.8초
  const pillFor = i => {
    for (let j = H.log.length - 1; j >= 0; j--) {
      const c = H.log[j], age = tau - c.t0;
      if (age < 0) continue;
      if (age > 1000) break;
      if (c.by === i) return { text: `${SK[c.name].icon} ${c.name}`, ult: SK[c.name].ult, kind: c.hit ? 'hit' : 'self' };
      if (age < 800 && c.blocked.includes(i)) return { text: '🛡️ 막음!', kind: 'block' };
    }
    return null;
  };
  const labels = [];
  // 몸통은 늘 자기 색 (내 색이 바뀌지 않게). 걸린 효과는 테두리·빛무리 색으로 보여 준다.
  const drawOne = i => {
    const vis = shown(i), me = isMine(i);
    if (vis <= 0) return;
    const { self, deb } = S[i], { f, d, px, py } = pts[i];
    const done = crossed(i), win = done && H.rank[i] < H.k, own = pal[i];
    const ring = deb ? (deb.dk === 'stun' ? colors.muted : deb.dk === 'freeze' ? colors.ice : colors.prank)
      : self ? (self.jumps ? colors.ink : self.mult > 1 ? colors.hot : null) : null;
    const glow = win ? colors.gold : ring || own;
    const rr = rad * (reduce || !live ? 1 : 1 + 0.07 * Math.sin(now * 0.018 + i * 1.7)) * (self && self.mult > 1.5 && !deb ? 1.15 : 1) * (me ? 1.3 : 1);
    ctx.globalAlpha = vis * (done && !win ? 0.5 : self && self.stealth && !deb ? 0.35 : 1) * (myKey && !me ? 0.8 : 1);
    if (live && !done && !reduce && !waiting(i)) {
      const segs = self && !deb && (self.jumps || self.mult > 1.5) ? 7 : 4;
      for (let j = segs; j >= 1; j--) {
        if (tau - j * 70 < H.go[i]) continue;
        const [tx, ty] = pointAt(fOf(i, tau - j * 70), d);
        ctx.fillStyle = rgba(own, 0.34 * (1 - j / (segs + 1)));
        ctx.beginPath(); ctx.arc(tx, ty, rr * (1 - j * (0.6 / segs)), 0, Math.PI * 2); ctx.fill();
      }
    }
    if (self && self.jumps && !reduce) {
      const k2 = Math.min(1, (tau - self.t0) / (self.t1 - self.t0));
      ctx.strokeStyle = rgba(colors.ink, 0.8 * (1 - k2)); ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(px, py, rr * (1.2 + 2.6 * k2), 0, Math.PI * 2); ctx.stroke();
    }
    const g = ctx.createRadialGradient(px, py, 0, px, py, rr * 2.2);
    g.addColorStop(0, rgba(glow, 0.5)); g.addColorStop(1, rgba(glow, 0));
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(px, py, rr * 2.2, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = own; ctx.beginPath(); ctx.arc(px, py, rr, 0, Math.PI * 2); ctx.fill();
    // 어두운 테두리: 공끼리 붙어도 경계가 보이게
    ctx.strokeStyle = colors.bg; ctx.lineWidth = 1.5; ctx.stroke();
    if (ring) { ctx.strokeStyle = ring; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.arc(px, py, rr + 2.5, 0, Math.PI * 2); ctx.stroke(); }
    if (win) { ctx.strokeStyle = colors.gold; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(px, py, rr + 3, 0, Math.PI * 2); ctx.stroke(); }
    if (self && self.shield) { ctx.strokeStyle = rgba(colors.gold, 0.9); ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(px, py, rr + 5, 0, Math.PI * 2); ctx.stroke(); }
    // 내 불: 흰 테 두 겹이 숨 쉬듯 깜빡인다
    if (me) {
      const pulse = reduce ? 0 : (Math.sin(now * 0.008) + 1) * 1.5;
      ctx.save(); ctx.globalAlpha = 1;
      ctx.strokeStyle = colors.ink; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(px, py, rr + 5 + pulse, 0, Math.PI * 2); ctx.stroke();
      ctx.strokeStyle = rgba(colors.ink, 0.35); ctx.lineWidth = 5;
      ctx.beginPath(); ctx.arc(px, py, rr + 10 + pulse * 1.5, 0, Math.PI * 2); ctx.stroke();
      ctx.restore();
    }
    const alpha = ctx.globalAlpha;
    ctx.globalAlpha = 1;
    const icon = deb ? SK[deb.name].icon : self ? SK[self.name].icon : live ? casting(i) : null;
    const pill = live && !done ? pillFor(i) : null;
    // 공 안 숫자 대신 공 위에 닉네임 (2026-12-02 jay, 시안 B). 글자 자리는 깜빡임(rr)이 아니라 고정 크기(rad) 기준이라 떨리지 않는다
    labels.push({ px, py, r0: rad * (me ? 1.3 : 1), icon, pill, me, i, a: alpha });
  };
  // 뒤처진 불부터 그려서 앞선 불이 위로. 내 불은 맨 마지막(맨 위)에
  for (let q = order.length - 1; q >= 0; q--) if (!isMine(order[q])) drawOne(order[q]);
  order.filter(isMine).forEach(i => drawOne(i));
  // 위 레이어(fx): 닉네임은 공 바로 위, 스킬 아이콘은 공 아래, 스킬 이름표는 닉네임 위. (1·2·3위 메달은 불 번호와 헷갈려서 뺌, 2026-12-01 jay)
  fctx.clearRect(0, 0, G.w, G.h);
  fctx.textAlign = 'center'; fctx.lineJoin = 'round';
  fctx.textBaseline = 'middle';
  for (const L of labels) if (L.icon) {
    fctx.globalAlpha = L.a;
    fctx.fillStyle = colors.ink;
    fctx.font = `${Math.round(Math.max(11, L.r0 * 1.3))}px sans-serif`;
    fctx.fillText(L.icon, L.px, L.py + L.r0 + 9);
  }
  // 닉네임: 공 색을 밝힌 글씨 + 어두운 테두리 (바탕 없이 글씨만, 겹쳐도 덜 답답하게). 뒤처진 불부터 그려서 앞선 불 · 내 불 이름이 위로.
  // 내 불은 흰 글씨로 '닉네임 · 4위' (출발 전엔 '나 · 닉네임')
  // 이름끼리 겹치면 내 이름 → 스킬 이름표가 뜬 불 → 앞선 불 순으로 자리를 잡고, 자리가 없는 뒤쪽 이름은 부드럽게 숨겼다가 떨어지면 다시 보인다
  const nameFs = G.w < 600 ? 11 : 12;
  for (const L of labels) {
    const nm = shortName(pool[L.i]);
    L.text = L.me ? (H ? `${nm} · ${rankPos[L.i] + 1}위` : `나 · ${nm}`) : nm;
    L.fz = L.me ? nameFs + 2 : nameFs;
    fctx.font = `700 ${L.fz}px 'IBM Plex Sans KR', sans-serif`;
    const w = fctx.measureText(L.text).width;
    L.nx = Math.max(w / 2 + 3, Math.min(G.w - w / 2 - 3, L.px));
    L.ny = Math.max(L.fz + 2, L.py - L.r0 - (L.me ? 15 : 5));
    L.box = [L.nx - w / 2 - 2, L.ny - L.fz - 1, L.nx + w / 2 + 2, L.ny + 3];
    if (L.pill) {
      // 스킬 이름표: 닉네임 바로 위에 잠깐
      const big = L.pill.ult;
      fctx.font = `700 ${big ? 12 : 11}px 'IBM Plex Sans KR', sans-serif`;
      const pw = fctx.measureText(L.pill.text).width + 14, ph = big ? 21 : 18;
      const x = Math.max(2, Math.min(G.w - pw - 2, L.nx - pw / 2)), y = Math.max(2, L.ny - L.fz - 3 - ph);
      L.pb = { x, y, w: pw, h: ph, big };
      L.box = [Math.min(L.box[0], x), y, Math.max(L.box[2], x + pw), L.box[3]];
    }
  }
  // 경주 중엔 이미 보이던 이름이 자리를 지켜서(깜빡임 줄이기) 0.3씩 부드럽게, 멈춘 화면은 바로
  const ease = live && !reduce ? 0.3 : 1, shownNow = L => (nameShow.get(L.i) ?? 0) > 0.5;
  const rank = L => L.me ? 0 : L.pill ? 1 : shownNow(L) ? 2 : 3, taken = [];
  const pick = labels.map((L, q) => [rank(L), -q, L]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map(x => x[2]);
  for (const L of pick) {
    const [a0, b0, a1, b1] = L.box;
    const free = L.me || !taken.some(([c0, d0, c1, d1]) => a0 < c1 && c0 < a1 && b0 < d1 && d0 < b1);
    if (free && L.a > 0.3) taken.push(L.box);
    const want = free ? 1 : 0, prev = nameShow.has(L.i) ? nameShow.get(L.i) : want;
    nameShow.set(L.i, prev + (want - prev) * ease);
  }
  // 그리는 순서: 뒤처진 불 → 앞선 불, 내 불은 맨 위
  fctx.textBaseline = 'alphabetic';
  for (const L of [...labels.filter(L => !L.me), ...labels.filter(L => L.me)]) {
    const k = L.a * nameShow.get(L.i);
    if (k < 0.02) continue;
    fctx.globalAlpha = k;
    fctx.font = `700 ${L.fz}px 'IBM Plex Sans KR', sans-serif`;
    fctx.strokeStyle = colors.bg; fctx.lineWidth = 3.5; fctx.strokeText(L.text, L.nx, L.ny);
    fctx.fillStyle = L.me ? '#ffffff' : lightOf(pal[L.i]); fctx.fillText(L.text, L.nx, L.ny);
    if (L.pb) {
      const { x, y, w, h, big } = L.pb;
      fctx.fillStyle = L.pill.ult ? colors.gold : L.pill.kind === 'hit' ? colors.hot : L.pill.kind === 'block' ? colors.ink : colors.accent;
      fctx.beginPath();
      if (fctx.roundRect) fctx.roundRect(x, y, w, h, h / 2); else fctx.rect(x, y, w, h);
      fctx.fill();
      fctx.font = `700 ${big ? 12 : 11}px 'IBM Plex Sans KR', sans-serif`;
      fctx.fillStyle = colors.bg; fctx.textBaseline = 'middle';
      fctx.fillText(L.pill.text, x + w / 2, y + h / 2 + 0.5);
      fctx.textBaseline = 'alphabetic';
    }
  }
  fctx.globalAlpha = 1;
  return { order, rankPos, xs, H, tau, crossed, leader, pal, prevK: racing ? prevWinners(r, loc.h) : 0 };
}

/* ---------- 라운드 조작 (문파장 → Firebase) ----------
   문파장 화면이 /room/round 에 시드 · 시작 시각 · 일시정지를 쓰고, 모든 화면이 그 값으로 같은 장면을 그린다.
   버튼은 문파장 화면에만 보이고, 실제로 막는 건 DB 보안 규칙이다. */
let raf = 0;
function loop() {
  cancelAnimationFrame(raf);
  const tick = () => { renderLive(); if (state.round && state.round.status === 'live') raf = requestAnimationFrame(tick); };
  raf = requestAnimationFrame(tick);
}
const fmtTime = ms => { const d = new Date(ms), p = n => String(n).padStart(2, '0'); return `${d.getMonth() + 1}월 ${d.getDate()}일 ${p(d.getHours())}:${p(d.getMinutes())}`; };
const timeLabel = () => fmtTime(serverNow());
// 끝까지 달린 판: 화면은 각자 '끝'을 그리고, 문파장 화면이 DB에 끝 표시와 장부를 한 번만 남긴다 (창이 여러 개여도 한 번)
const closed = new Set();
function closeRound(status) {
  const r = state.round;
  r.status = status;
  r.revealed = r.results.length;
  r.frozenLoc = locate(r, Infinity);
  r.endLabel = r.endLabel || timeLabel();
  renderSetup();
  if (!state.leader || closed.has(r.id)) return;
  closed.add(r.id);
  runTransaction(ref(db, 'room/round/status'), s => (s === 'live' ? 'done' : undefined)).then(res => {
    if (!res.committed) return;
    update(ref(db, 'room/round'), { endAt: serverTimestamp() }).catch(fail);
    push(ref(db, 'history'), { at: serverTimestamp(), total: r.results.length, revealed: r.results.length, status: 'done', results: r.results }).catch(fail);
  }).catch(fail);
}
const roundRef = () => ref(db, 'room/round');
$('btnStart').addEventListener('click', () => {
  if (!state.leader) return;
  const p = setupProblem();
  if (p) { $('startErr').textContent = p; $('startErr').hidden = false; return; }
  const n = state.members.length;
  set(roundRef(), {
    id: Date.now(), seed: newSeed(), pool: state.members.slice(), drawCount: state.drawCount, allowDup: state.allowDup,
    lineup: state.lineup && state.lineup.length === n ? state.lineup : null,
    startAt: serverTimestamp(), pausedTotal: 0, status: 'live',
  }).catch(fail);
});
// 출발 전 · 경주가 끝난 뒤 '자리 섞기' (문파장만). 줄 서는 자리만 바뀌고 당첨 확률과는 상관없다.
let idleRaf = 0;
function animateIdle() {
  cancelAnimationFrame(idleRaf);
  const end = performance.now() + 800;
  const tick = () => { renderLive(); if (performance.now() < end) idleRaf = requestAnimationFrame(tick); };
  idleRaf = requestAnimationFrame(tick);
}
$('boardShuffle').addEventListener('click', () => {
  if (!state.leader || isLocked()) return;
  const n = state.members.length;
  if (n < 2) { toast('두 명 이상일 때 섞을 수 있어요'); return; }
  state.lineup = shuffle([...Array(n).keys()]);
  saveRoster();
  const r = state.round;
  if (r && !state.ready && (r.status === 'done' || r.status === 'aborted')) update(roundRef(), { ready: true }).catch(fail);
  toast('출발 자리를 섞었어요');
});
$('btnPause').addEventListener('click', () => {
  const r = state.round; if (!state.leader || !r || r.status !== 'live') return;
  update(roundRef(), { status: 'paused', pausedAt: serverTimestamp() }).catch(fail);
});
$('btnResume').addEventListener('click', () => {
  const r = state.round; if (!state.leader || !r || r.status !== 'paused' || r.pausedAt == null) return;
  update(roundRef(), { status: 'live', pausedAt: null, pausedTotal: r.pausedTotal + Math.max(0, serverNow() - r.pausedAt) }).catch(fail);
});
$('btnStop').addEventListener('click', () => {
  const r = state.round; if (!state.leader || !r || (r.status !== 'live' && r.status !== 'paused')) return;
  const revealed = revealedAt(r, locate(r, elapsed(r)));
  update(roundRef(), { status: 'aborted', stoppedAt: serverTimestamp(), endAt: serverTimestamp() }).catch(fail);
  push(ref(db, 'history'), { at: serverTimestamp(), total: r.results.length, revealed, status: 'aborted', results: r.results.slice(0, revealed) }).catch(fail);
});


/* ---------- 화면 갱신 ---------- */
let hudKey = '';
function hud(l, rHtml, flash, frac) {
  $('timeFill').style.width = `${Math.max(0, Math.min(1, frac)) * 100}%`;
  const key = l + '|' + rHtml + '|' + flash;
  if (key === hudKey) return;
  hudKey = key;
  $('hudL').textContent = l;
  $('hudR').innerHTML = rHtml;
  $('hud').classList.toggle('flash', !!flash);
}
let boardKey = '', lastLeader = -1, swapAt = -1e9, lastHeat = -1;
// rows: [번호, 닉네임, 오른쪽 글, 당첨?, 불 색, 순위]. all: 최종 결과판에 '다 보기' 버튼
function board(title, note, rows, lines = null, all = false) {
  const key = title + '|' + note + '|' + rows.map(x => x.join('/')).join(',') + '|' + (lines ? lines.map(l => l.text).join(',') : '-') + '|' + all;
  if (key === boardKey) return;
  boardKey = key;
  $('boardAll').hidden = !all;
  $('board').classList.toggle('racing', !!lines);
  $('ticker').hidden = !lines || !lines.length;
  $('ticker').replaceChildren(...(lines || []).map(l => { const s = document.createElement('span'); s.textContent = l.text; if (l.ult) s.className = 'ult'; return s; }));
  $('boardTitle').textContent = title;
  $('boardNote').textContent = note;
  $('boardNote').hidden = !note;
  $('rank').replaceChildren(...rows.map(([no, name, right, win, col, rk, me], q) => {
    const li = document.createElement('li');
    li.className = [win ? 'win' : '', me ? 'me' : ''].join(' ').trim();
    const md = document.createElement('span'); md.className = 'md'; md.textContent = rk || `${q + 1}번째`;
    const nm = document.createElement('span'); nm.className = 'nm';
    // 자기 색 점 (공 위에 닉네임이 떠서 번호는 뺌, 2026-12-02 jay). 폰에서는 점은 윗줄, 닉네임은 아랫줄
    const badge = document.createElement('span'); badge.className = 'no'; badge.title = `${no}번`;
    if (col) badge.style.background = col;
    nm.textContent = name;
    const pc = document.createElement('span'); pc.className = 'pc'; pc.textContent = right;
    li.append(md, badge, nm, pc);
    return li;
  }));
}
const idleNote = () => (state.allowDup
  ? `${state.members.length}명 출전 · ${state.drawCount}판, 판마다 1등 당첨`
  : `${state.members.length}명 출전 · 먼저 들어온 ${state.drawCount}명 당첨`);
const secs = ms => (Math.max(0, ms) / 1000).toFixed(1);

// 순위판 안 버튼: '자리 섞기'는 출발 전·경주가 끝난 뒤 문파장에게만, '다 보기'는 board() 가 정한다
const boardBtns = shuffle => {
  $('boardShuffle').hidden = !(shuffle && root.dataset.mode === 'leader');
  $('boardBtns').hidden = $('boardShuffle').hidden && $('boardAll').hidden;
};
function renderStage() {
  const r = state.round;
  $('count').hidden = true;
  $('veil').hidden = !(r && r.status === 'paused');
  $('field').hidden = false;
  // state.ready: 경주가 끝난 뒤 '자리 섞기'를 누르면 다음 판 출발 대기 화면으로 (당첨 순서 목록은 그대로 둔다)
  if (!r || state.ready) {
    draw(null, null);
    hud('출발선 대기', '문파장이 시작하면 같이 달려요', false, 0);
    board('출발 대기', idleNote(), [], null);
    boardBtns(true);
    return;
  }
  const heats = r.heats.length;
  const heatTag = h => heats > 1 ? `${h + 1}/${heats}판 · ` : '';
  if (r.status === 'done' || r.status === 'aborted') {
    draw(r, r.frozenLoc);
    hud(r.status === 'done' ? '다 뽑았어요!' : '중단됨', `${r.revealed} / ${r.results.length}명 당첨`, r.status === 'done', 1);
    const pal = paletteOf(r.pool);
    board(r.status === 'done' ? '최종 결과' : '중단된 경주', '',
      r.results.slice(0, r.revealed).slice(0, 6).map(x => [x.no, x.member, '당첨', true, pal[x.no - 1], '', myKeyIn(r.pool) === keyOf(x.member)]), null, true);
    boardBtns(true);
    return;
  }
  boardBtns(false);
  const e = elapsed(r);
  const loc = locate(r, e);
  if (r.status === 'live' && loc.phase === 'end') { r.loc = loc; closeRound('done'); renderStage(); return; }
  r.loc = loc;
  r.revealed = revealedAt(r, loc);
  const info = draw(r, loc);
  const H = info.H;
  if (loc.phase === 'count' || loc.phase === 'intro') {
    $('count').hidden = false;
    $('field').hidden = true;
    $('count').textContent = loc.phase === 'count' ? String(3 - Math.floor(e / 1000)) : `${loc.h + 1}판`;
    hud(loc.phase === 'count' ? '곧 출발' : `${loc.h + 1}번째 판 곧 출발`, `${heatTag(loc.h)}남은 시간 <b>${secs(H.race)}초</b>`, false, 0);
    return;
  }
  if (loc.tau < GO_MS && !reduce) { $('count').hidden = false; $('count').textContent = '출발!'; $('field').hidden = true; }
  // 방금 결승선을 통과한 당첨자 알림
  let banner = '';
  for (let j = H.k - 1; j >= 0; j--) {
    const T = H.T[H.order[j]];
    if (T <= loc.tau) { if (loc.tau - T < BANNER_MS) banner = `${info.prevK + j + 1}번째 당첨 · #${H.order[j] + 1} ${r.pool[H.order[j]]}`; break; }
  }
  const right = `${heatTag(loc.h)}남은 시간 <b>${secs(H.race - loc.tau)}초</b>`;
  if (loc.h !== lastHeat) { lastHeat = loc.h; lastLeader = -1; swapAt = -1e9; }
  if (loc.phase === 'race' && info.leader >= 0 && info.leader !== lastLeader) {
    if (lastLeader >= 0 && loc.tau > 1500) swapAt = loc.tau;
    lastLeader = info.leader;
  }
  const frac = Math.min(1, loc.tau / H.race);
  if (banner) hud(banner, right, true, frac);
  else if (loc.phase === 'hold') hud(heats > 1 ? `${loc.h + 1}번째 판 당첨 확정` : '당첨 확정', right, false, 1);
  else if (info.leader >= 0 && loc.tau >= swapAt && loc.tau - swapAt < 1000) hud(`선두 교체! #${info.leader + 1} ${r.pool[info.leader]}`, right, false, frac);
  else hud(info.leader >= 0 ? `선두 · #${info.leader + 1} ${r.pool[info.leader]}` : '달리는 중', right, false, frac);
  // 가운데 실시간 순위판 (번호 배지 = 불 색)
  const myKey = myKeyIn(r.pool), mine = i => !!myKey && keyOf(r.pool[i]) === myKey;
  const mkRow = (i, q) => {
    const win = info.crossed(i) && H.rank[i] < H.k;
    return [i + 1, r.pool[i], win ? '당첨' : info.crossed(i) ? '도착' : `${Math.min(99, Math.round(info.xs[i] * 100))}%`, win, info.pal[i], `${q + 1}위`, mine(i)];
  };
  const rows = info.order.slice(0, 6).map(mkRow);
  // 내 불이 6위 밖이면 맨 아래에 내 줄을 하나 더 (폰에서도 보임)
  const mq = myKey ? info.order.findIndex(mine) : -1;
  if (mq >= 6) rows.push(mkRow(info.order[mq], mq));
  board('실시간 순위', heats > 1 ? `${loc.h + 1}번째 판 · 1등이 당첨` : `먼저 들어온 ${H.k}명 당첨`, rows, []);
}

const STATUS = { idle: '대기 중', count: '곧 출발', live: '달리는 중', paused: '일시정지', done: '끝', aborted: '중단됨' };
function currentState() {
  const r = state.round;
  if (!r || state.ready) return 'idle';
  if (r.status === 'live' && elapsed(r) < COUNT_MS) return 'count';
  return r.status;
}
let lastKey = '';
function renderLive() {
  renderStage();
  const r = state.round, st = currentState();
  $('pill').dataset.state = st;
  $('pillText').textContent = STATUS[st];
  const rev = r ? r.revealed : 0;
  $('btnStart').disabled = st === 'count' || st === 'live' || st === 'paused';
  $('btnPause').disabled = !(st === 'count' || st === 'live');
  $('btnResume').disabled = st !== 'paused';
  $('btnStop').disabled = !(st === 'count' || st === 'live' || st === 'paused');

  const key = `${r ? r.id || 'ex' : '-'}|${rev}|${r ? r.status : ''}`;
  if (key === lastKey) return;
  lastKey = key;
  $('resTag').textContent = !r ? '' : { live: '달리는 중', paused: '일시정지', done: '완료', aborted: '중단됨' }[r.status];
  const list = $('results');
  if (!r || !rev) {
    const p = document.createElement('p'); p.className = 'empty'; p.textContent = '아직 들어온 사람이 없어요.';
    list.replaceChildren(p);
  } else {
    const pal = r.pool ? paletteOf(r.pool) : [];
    list.replaceChildren(...r.results.slice(0, rev).map((res, i) => {
      const li = document.createElement('li');
      if ((r.status === 'live' || r.status === 'paused') && i === rev - 1) li.className = 'new';
      if (r.pool && myKeyIn(r.pool) === keyOf(res.member)) li.classList.add('me');
      const no = document.createElement('span'); no.className = 'no'; no.textContent = `${i + 1}번째`;
      const mb = document.createElement('span'); mb.className = 'mb';
      if (res.no) { const b = document.createElement('span'); b.className = 'no-badge'; b.textContent = String(res.no); b.style.background = pal[res.no - 1]; mb.append(b, ' '); }
      mb.append(res.member);
      li.append(no, mb);
      return li;
    }));
  }
  $('copyBtn').disabled = !r || !rev || r.status === 'live' || r.status === 'paused';
}

// 장부: 줄마다 오른쪽 ✕로 그 줄만 지우기, 위의 '장부 비우기'로 전부 지우기 (문파장만, 2026-12-01 jay)
function renderHistory() {
  if (!state.history.length) {
    const p = document.createElement('p'); p.className = 'empty'; p.textContent = '아직 기록이 없어요.';
    $('ledger').replaceChildren(p);
  } else $('ledger').replaceChildren(...state.history.map(h => {
    const li = document.createElement('li');
    const t = document.createElement('span'); t.className = 'lt';
    const a = document.createElement('span'); a.textContent = `${h.label} · ${h.total}명 뽑기`;
    const b = document.createElement('span');
    b.className = 'st' + (h.status === 'aborted' ? ' ab' : '');
    b.textContent = h.status === 'aborted' ? `중단됨 (${h.revealed}/${h.total} 들어온 뒤)` : '끝까지 달림';
    t.append(a, b);
    const x = document.createElement('button');
    x.type = 'button'; x.className = 'x leader-only'; x.textContent = '×';
    x.setAttribute('aria-label', `${h.label} 기록 지우기`);
    x.addEventListener('click', () => {
      if (!state.leader || !h.key) return;
      x.disabled = true;
      remove(ref(db, `history/${h.key}`)).then(() => toast('그 기록을 지웠어요'), e => { x.disabled = false; fail(e); });
    });
    li.append(t, x);
    return li;
  }));
  $('ledClear').disabled = !state.history.length;
}
(() => {
  const btn = $('ledClear');
  let timer = null;
  const reset = () => { clearTimeout(timer); timer = null; btn.textContent = '장부 비우기'; btn.classList.remove('armed'); };
  btn.addEventListener('click', () => {
    if (!state.leader) return;
    if (!timer) {
      btn.textContent = '한 번 더 누르면 다 지워져요'; btn.classList.add('armed');
      timer = setTimeout(reset, 3000);
      return;
    }
    reset();
    remove(ref(db, 'history')).then(() => toast('장부를 비웠어요'), fail);
  });
})();

/* ---------- 복사 · 반응 · 알림 ---------- */
let toastTimer = 0;
function toast(t) {
  const el = $('toast'); el.textContent = t; el.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { el.hidden = true; }, 2600);
}
$('copyBtn').addEventListener('click', () => {
  const r = state.round; if (!r) return;
  const head = `[문파런] ${r.endLabel || timeLabel()} 결과`;
  const note = r.status === 'aborted' ? `\n(중단됨: ${r.results.length}명 중 ${r.revealed}명 들어옴)` : '';
  const text = head + note + '\n' + r.results.slice(0, r.revealed).map((x, i) => `${i + 1}번째: ${x.member}`).join('\n');
  const fallback = () => { const ta = $('copyFallback'); ta.hidden = false; ta.value = text; ta.focus(); ta.select(); toast('자동 복사가 막혀 있어요. 선택된 글을 복사해 주세요.'); };
  try {
    navigator.clipboard.writeText(text).then(() => { $('copyFallback').hidden = true; toast('복사했어요. 카톡이나 디스코드에 붙여넣으세요.'); }, fallback);
  } catch (_) { fallback(); }
});
// 응원: 누르면 Firebase로 보내고, 떠오르는 건 구독(모두의 화면)에서. 한 번에 떠 있는 건 30개까지
function floatReact(e) {
  if ($('reacts').childElementCount > 30) return;
  const s = document.createElement('span');
  s.className = 'float'; s.textContent = e;
  s.style.left = (8 + Math.random() * 80) + '%';
  $('reacts').append(s);
  setTimeout(() => s.remove(), 2000);
}
let lastReact = 0;
document.querySelectorAll('[data-react]').forEach(b => b.addEventListener('click', () => {
  if (!state.uid || Date.now() - lastReact < 400) return;
  lastReact = Date.now();
  push(ref(db, 'reactions'), { e: b.dataset.react, t: serverTimestamp(), u: state.uid }).catch(() => floatReact(b.dataset.react));
}));

/* ---------- 최종 결과 '다 보기' ----------
   중복 없음 모드는 전원이 들어온 순서, 중복 허용 모드는 판마다 1등. 중단된 경주는 들어온 당첨자까지만 (나머지 순서는 공개하지 않음). */
function openAll() {
  const r = state.round;
  if (!r || (r.status !== 'done' && r.status !== 'aborted')) return;
  const pal = paletteOf(r.pool), items = [];
  if (r.status === 'done' && !r.dup) {
    const H = r.heats[0];
    H.order.forEach((i, q) => items.push({ q: `${q + 1}등`, no: i + 1, name: r.pool[i], st: q < H.k ? '당첨' : '', win: q < H.k }));
    $('allNote').textContent = `도깨비불 ${r.pool.length}개가 들어온 순서 · 앞의 ${H.k}명 당첨`;
  } else {
    r.results.slice(0, r.revealed).forEach((x, j) => items.push({ q: `${j + 1}번째`, no: x.no, name: x.member, st: r.dup ? `${j + 1}판 1등` : '당첨', win: true }));
    $('allNote').textContent = r.status === 'aborted' ? `중단돼서 들어온 당첨자 ${r.revealed}명까지만 있어요` : `${r.results.length}판 · 판마다 1등 당첨`;
  }
  $('allList').replaceChildren(...items.map(it => {
    const li = document.createElement('li');
    li.className = [it.win ? 'win' : '', myKeyIn(r.pool) === keyOf(it.name) ? 'me' : ''].join(' ').trim();
    const q = document.createElement('span'); q.className = 'q'; q.textContent = it.q;
    const b = document.createElement('span'); b.className = 'no-badge'; b.textContent = String(it.no); b.style.background = pal[it.no - 1];
    const nm = document.createElement('span'); nm.className = 'nm'; nm.textContent = it.name;
    const st = document.createElement('span'); st.className = 'st'; st.textContent = it.st;
    li.append(q, b, nm, st);
    return li;
  }));
  if (!items.length) { const p = document.createElement('p'); p.className = 'empty'; p.textContent = '아직 들어온 사람이 없어요.'; $('allList').replaceChildren(p); }
  const dlg = $('allDlg');
  if (dlg.showModal) dlg.showModal(); else dlg.setAttribute('open', '');
  $('allList').scrollTop = 0;
}
const closeAll = () => { const d = $('allDlg'); if (d.close) d.close(); else d.removeAttribute('open'); };
$('boardAll').addEventListener('click', openAll);
$('allClose').addEventListener('click', closeAll);
// 바깥(어두운 배경)을 눌러도 닫힌다
$('allDlg').addEventListener('click', e => {
  const b = e.currentTarget.getBoundingClientRect();
  if (e.clientX < b.left || e.clientX > b.right || e.clientY < b.top || e.clientY > b.bottom) closeAll();
});

/* ---------- 공평성 확인: 경주와 같은 drawOrder 로 여러 번 뽑아 사람별 확률을 보여준다 ---------- */
$('fairBtn').addEventListener('click', () => {
  const pool = state.members.slice(), n = pool.length;
  if (!n) { toast('닉네임을 먼저 넣어 주세요'); return; }
  if (isLocked()) { toast('경주가 끝난 뒤에 돌려 보세요'); return; }
  const prob = setupProblem();
  if (prob) { toast(prob); return; }
  const btn = $('fairBtn');
  btn.disabled = true; btn.textContent = '돌리는 중…';
  setTimeout(() => {
    const keys = pool.map(keyOf), N = state.drawCount, dupMode = state.allowDup;
    const people = [...new Set(keys)], name = new Map(), fires = new Map(), wins = new Map(people.map(k => [k, 0]));
    keys.forEach((k, i) => { if (!name.has(k)) name.set(k, pool[i]); fires.set(k, (fires.get(k) || 0) + 1); });
    const R = dupMode ? Math.max(100, Math.floor(100000 / N)) : 10000;
    for (let it = 0; it < R; it++) {
      if (dupMode) for (let h = 0; h < N; h++) { const o = drawOrder(n, 1, keys); wins.set(keys[o[0]], wins.get(keys[o[0]]) + 1); }
      else { const o = drawOrder(n, N, keys); for (let j = 0; j < N; j++) wins.set(keys[o[j]], wins.get(keys[o[j]]) + 1); }
    }
    const denom = dupMode ? R * N : R, pct = k => 100 * wins.get(k) / denom, max = Math.max(...people.map(pct));
    const expect = dupMode ? 100 / n : 100 * N / people.length;
    $('fairHead').textContent = `${R.toLocaleString()}번 돌린 결과 · ${dupMode ? '판마다 1등이 될 확률' : `${N}명 안에 뽑힐 확률`}`
      + (people.length === n ? ` · 공평하면 모두 ${expect.toFixed(1)}%` : ' · 여러 번 넣은 사람은 그만큼 높아요');
    $('fairRows').replaceChildren(...people.map(k => {
      const row = document.createElement('div'); row.className = 'fair-row';
      const nm = document.createElement('span'); nm.className = 'nm'; nm.textContent = name.get(k) + (fires.get(k) > 1 ? ` ×${fires.get(k)}` : '');
      const bar = document.createElement('span'); bar.className = 'bar';
      const fill = document.createElement('i'); fill.style.width = `${(pct(k) / max) * 100}%`; bar.append(fill);
      const pc = document.createElement('span'); pc.className = 'pc'; pc.textContent = `${pct(k).toFixed(1)}%`;
      row.append(nm, bar, pc);
      return row;
    }));
    $('fairOut').hidden = false;
    btn.disabled = false; btn.textContent = '한 번 더 돌려 보기';
  }, 30);
});

/* ---------- 문파장 로그인 · 접속 표시 · 실시간 구독 ---------- */
function setMode(m) {
  root.dataset.mode = m;
  renderSetup(); renderLive();
}
function fail(e) {
  console.error(e);
  toast(/permission/i.test((e && (e.code || e.message)) || '') ? '문파장 권한이 없어요. 다시 들어와 주세요.' : '저장하지 못했어요. 연결을 확인해 주세요.');
}
// 명단 · 인원 · 줄 자리를 모두에게 (문파장만 쓸 수 있음)
function saveRoster() {
  if (!state.leader) return;
  if (state.lineup && state.lineup.length !== state.members.length) state.lineup = null;
  set(ref(db, 'room/roster'), { members: state.members, drawCount: state.drawCount, allowDup: state.allowDup, lineup: state.lineup }).catch(fail);
}
function renderViewers() {
  $('viewers').textContent = !state.uid ? '연결 중…' : !state.connected ? '연결이 끊겼어요 · 다시 잇는 중' : `${state.viewers}명 보는 중`;
}
// DB의 /room/round → 화면용 판. 경주는 시드로 한 번만 만든다
let builtKey = '', built = null;
function adoptRound(v) {
  if (!v || !v.seed || !v.pool) { state.round = null; state.ready = false; renderSetup(); renderMyNo(); renderLive(); return; }
  const pool = arr(v.pool), key = `${v.id}:${v.seed}`;
  if (key !== builtKey) {
    built = makeHeats({ seed: v.seed, pool, drawCount: v.drawCount, allowDup: !!v.allowDup, lineup: v.lineup ? arr(v.lineup) : null });
    builtKey = key; boardKey = ''; lastLeader = -1; swapAt = -1e9; lastHeat = -1;
  }
  const r = state.round = {
    id: v.id, status: v.status, dup: !!v.allowDup, pool, heats: built.heats, results: built.results,
    startAt: v.startAt, pausedAt: v.pausedAt ?? null, pausedTotal: v.pausedTotal || 0,
    revealed: 0, loc: null, endLabel: v.endAt ? fmtTime(v.endAt) : null,
  };
  state.ready = !!v.ready;
  if (r.status === 'aborted') {
    const stop = v.pausedAt ?? v.stoppedAt ?? serverNow();
    r.frozenLoc = locate(r, stop - r.startAt - r.pausedTotal);
    r.revealed = revealedAt(r, r.frozenLoc);
  } else if (r.status === 'done') { r.frozenLoc = locate(r, Infinity); r.revealed = r.results.length; }
  lastKey = '';
  renderSetup(); renderMyNo();
  if (r.status === 'live') loop(); else renderLive();
}
let subscribed = false;
function subscribe() {
  if (subscribed) return;
  subscribed = true;
  onValue(ref(db, '.info/serverTimeOffset'), s => { offset = s.val() || 0; });
  onValue(ref(db, '.info/connected'), s => { state.connected = !!s.val(); renderViewers(); if (s.val()) markPresent(); });
  onValue(ref(db, 'presence'), s => { state.viewers = s.size; renderViewers(); });
  onValue(ref(db, 'room/roster'), s => {
    const v = s.val() || {}, before = JSON.stringify(state.lineup);
    state.members = arr(v.members);
    state.drawCount = v.drawCount || 3;
    state.allowDup = !!v.allowDup;
    state.lineup = v.lineup ? arr(v.lineup) : null;
    renderSetup(); renderMyNo();
    if (JSON.stringify(state.lineup) !== before) animateIdle();
  });
  onValue(roundRef(), s => adoptRound(s.val()));
  onValue(query(ref(db, 'history'), orderByChild('at'), limitToLast(20)), s => {
    const list = [];
    s.forEach(c => { list.push({ key: c.key, ...c.val() }); });
    state.history = list.reverse().map(h => ({ key: h.key, label: h.at ? fmtTime(h.at) : '', total: h.total, revealed: h.revealed, status: h.status }));
    renderHistory();
  });
  // 응원은 최근 10분 것부터 받되, 화면에는 5초 안에 보낸 것만 띄운다 (기기 시계가 틀려도 놓치지 않게)
  onChildAdded(query(ref(db, 'reactions'), orderByChild('t'), startAt(Date.now() - 600000)), c => {
    const v = c.val();
    if (v && v.e && v.t > serverNow() - 5000) floatReact(v.e);
  });
}
// 접속 표시: 연결되면 /presence/내아이디 = true, 끊기면 서버가 지운다
function markPresent() {
  if (!state.uid) return;
  const p = ref(db, `presence/${state.uid}`);
  onDisconnect(p).remove().then(() => set(p, true)).catch(() => {});
}
const leavePresence = () => (state.uid ? remove(ref(db, `presence/${state.uid}`)).catch(() => {}) : Promise.resolve());
// 문파원은 익명으로, 문파장은 코드로 로그인한다
onAuthStateChanged(auth, user => {
  if (!user) {
    state.uid = null; state.leader = false; renderViewers();
    signInAnonymously(auth).catch(e => { console.error(e); toast('연결하지 못했어요. 새로고침해 주세요.'); });
    return;
  }
  state.uid = user.uid;
  state.leader = user.uid === LEADER_UID;
  setMode(state.leader ? 'leader' : 'viewer');
  subscribe(); markPresent(); renderViewers();
});
const codeError = err => {
  const c = (err && err.code) || '';
  return /too-many-requests/.test(c) ? '여러 번 틀려서 잠깐 막혔어요. 조금 뒤에 다시 해 주세요.'
    : /network/.test(c) ? '연결이 불안정해요. 다시 해 주세요.' : '코드가 맞지 않아요.';
};
const showErr = (id, t) => { $(id).textContent = t; $(id).hidden = false; };
$('lockForm').addEventListener('submit', async e => {
  e.preventDefault();
  const code = $('code').value.trim(), btn = $('lockForm').querySelector('button');
  if (!code) { showErr('lockErr', '코드를 입력해 주세요.'); return; }
  btn.disabled = true; $('lockErr').hidden = true;
  try {
    await leavePresence();
    await signInWithEmailAndPassword(auth, LEADER_EMAIL, codeToPassword(code));
    $('code').value = '';
    toast('문파장으로 들어왔어요');
  } catch (err) {
    showErr('lockErr', codeError(err));
    markPresent();
  } finally { btn.disabled = false; }
});
$('logoutBtn').addEventListener('click', async () => {
  await leavePresence();
  await signOut(auth);
  toast('문파장 화면에서 나왔어요');
});
// 코드 바꾸기: 지금 코드로 한 번 더 확인한 뒤 새 코드로 (Firebase 비밀번호 = 'munparun-' + 코드)
$('pwForm').addEventListener('submit', async e => {
  e.preventDefault();
  const oldC = $('pwOld').value.trim(), newC = $('pwNew').value.trim(), btn = $('pwForm').querySelector('button');
  if (!oldC || !newC) { showErr('pwErr', '지금 코드와 새 코드를 둘 다 넣어 주세요.'); return; }
  if (newC.length < 4) { showErr('pwErr', '새 코드는 4자 이상으로 해 주세요.'); return; }
  btn.disabled = true; $('pwErr').hidden = true;
  try {
    await reauthenticateWithCredential(auth.currentUser, EmailAuthProvider.credential(LEADER_EMAIL, codeToPassword(oldC)));
    await updatePassword(auth.currentUser, codeToPassword(newC));
    $('pwOld').value = ''; $('pwNew').value = '';
    toast('코드를 바꿨어요. 다음부터 새 코드로 들어오세요.');
  } catch (err) {
    showErr('pwErr', codeError(err) === '코드가 맞지 않아요.' ? '지금 코드가 맞지 않아요.' : codeError(err));
  } finally { btn.disabled = false; }
});


// 내 번호: 입력하면 바로 하이라이트. 명단 번호(1부터)라서 경주 중에도 바뀌지 않는다
function renderMyNo() {
  const r = state.round, pool = r && !state.ready ? r.pool : state.members;
  const ok = state.myNo >= 1 && state.myNo <= pool.length;
  $('myName').textContent = !state.myNo ? '' : ok ? pool[state.myNo - 1] : '없는 번호';
  $('myName').classList.toggle('bad', !!state.myNo && !ok);
  renderEntrants();
}
$('myNo').addEventListener('input', e => {
  const v = String(e.target.value || '').replace(/[^0-9]/g, '');
  if (v !== e.target.value) e.target.value = v;
  state.myNo = parseInt(v, 10) || 0;
  try { localStorage.setItem('munparun-myno', v); } catch (_) {}
  renderMyNo(); boardKey = ''; lastKey = ''; renderLive();
});
try { state.myNo = parseInt(localStorage.getItem('munparun-myno'), 10) || 0; } catch (_) {}
$('myNo').value = state.myNo ? String(state.myNo) : '';
readColors();
if ('ResizeObserver' in window) new ResizeObserver(() => { if (!(state.round && state.round.status === 'live')) renderStage(); }).observe($('stage'));
if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => renderLive());
setMode('viewer');
renderSetup(); renderHistory(); renderMyNo(); renderViewers();
