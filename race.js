// 문파런 경주 엔진. 화면 · Firebase와 상관없는 순수 계산만 있다.
// 문파장이 시작할 때 만든 시드 하나로 모든 화면이 같은 경주(결과 · 곡선 · 스킬 · 연출)를 만든다.
// 경주 계산에는 사칙연산 · min/max · 정렬만 쓴다 (기기마다 끝자리가 다를 수 있는 삼각함수 등은 쓰지 않음).

export const COUNT_MS = 3000, TAIL_MS = 900, INTRO_MS = 1800, DT = 100;

// 같은 닉네임 판별 (앞뒤 공백 · 대소문자 무시)
export const keyOf = m => String(m).trim().toLowerCase();
// 닉네임 입력 나누기: 쉼표(, ， 、) · 줄바꿈. 앞뒤 공백 빼고 빈 값 버리고 24자까지
export const SEP = /[,，、\n]+/;
export const splitNames = text => String(text).split(SEP).map(s => s.trim()).filter(Boolean).map(s => s.slice(0, 24));

/* ---------- 난수 ----------
   시드 난수기: sfc32 (32비트 4개 = 128비트 시드). 시드는 문파장 브라우저의 보안 난수로 만든다.
   경주를 만드는 동안만 시드 난수기를 쓰고, 그 밖(자리 섞기, 공평성 확인 버튼)은 보안 난수를 바로 쓴다. */
export function newSeed() {
  const a = new Uint32Array(4);
  crypto.getRandomValues(a);
  return [...a].map(x => x.toString(16).padStart(8, '0')).join('');
}
export function makeRng(seedHex) {
  const w = i => parseInt(String(seedHex).slice(i * 8, i * 8 + 8), 16) >>> 0;
  let a = w(0), b = w(1), c = w(2), d = w(3);
  const next = () => {
    a |= 0; b |= 0; c |= 0; d |= 0;
    const t = (((a + b) | 0) + d) | 0;
    d = (d + 1) | 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) | 0;
    c = (c << 21) | (c >>> 11);
    c = (c + t) | 0;
    return t >>> 0;
  };
  for (let i = 0; i < 15; i++) next();
  return next;
}
export const cryptoRng = () => { const a = new Uint32Array(1); crypto.getRandomValues(a); return a[0]; };
let cur = cryptoRng;
export function withRng(rng, fn) {
  const prev = cur;
  cur = rng;
  try { return fn(); } finally { cur = prev; }
}
// 0 ~ n-1 균등 (편향 없게 넘치는 값은 버리고 다시 뽑음)
function randInt(n) {
  const lim = Math.floor(0x100000000 / n) * n;
  let x;
  do { x = cur(); } while (x >= lim);
  return x % n;
}
const rnd = () => randInt(1000000) / 1000000;
export function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = randInt(i + 1); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

/* ---------- 경주 만들기 ----------
   들어오는 순서를 먼저 정하고, 각 도깨비불이 정해진 시각에 정확히 결승선에 닿도록 움직임을 만든다.
   중간 순위는 출렁여서 막판 역전이 나온다. 화면 = f(결과, 경과 시간) 이라 실제 버전에서는 모든 폰이 같은 장면을 그린다. */
// 도깨비의 세계 스타일 12종 · 특별 도술 17 · 신식 궁극기 12 (각 목록의 마지막이 신식 궁극기, 2026-12-01 jay)
const STYLES = {
  절명: ['은신', '암습'], 연타: ['집중 연타', '난타', '폭주'], 강타: ['대검 강타', '돌풍 강격', '천벌'], 척살: ['묵영점정', '용사비등', '일필휘지'],
  저격: ['꿰뚫는 저격', '정조준'], 주술: ['황천의 부름', '신내림'], 파멸: ['하늘의 심판', '요기 폭발', '대폭발'],
  강인: ['전투의 함성', '방패 낙하'], 기동: ['일섬', '월식', '연속 쇄도'], 기만: ['환상술', '회전하는 칼날'], 헌신: ['용맹의 기운', '개전의 가호'], 제압: ['얼어붙은 대지', '사슬 묶기'],
};
// self: 내 효과 (mult 속도 배수, jumps 순간이동 거리, stealth 은신, shield 방해 막기)
// hit: 방해 (to 대상: ahead 바로 앞 / leader 선두 / near 주변, dk: stun 멈춤 · slow 느려짐 · freeze 얼어붙음, n 최대 인원)
const STUN = 0.05;
const SK = {
  '은신': { icon: '👤', self: { mult: 1.7, dur: 1600, stealth: true } },
  '암습': { icon: '🗡️', self: { jumps: [1300], dur: 500 }, hit: { to: 'ahead', dk: 'stun', mult: STUN, dur: 1100 } },
  '집중 연타': { icon: '👊', self: { mult: 1.9, dur: 900 } },
  '난타': { icon: '👊', self: { mult: 1.6, dur: 1300 } },
  '폭주': { icon: '🔥', self: { mult: 2.5, dur: 1600 } },
  '대검 강타': { icon: '⚔️', hit: { to: 'ahead', dk: 'stun', mult: STUN, dur: 900 } },
  '돌풍 강격': { icon: '🌪️', hit: { to: 'ahead', dk: 'slow', mult: 0.4, dur: 1300 } },
  '천벌': { icon: '⚡', hit: { to: 'leader', dk: 'stun', mult: STUN, dur: 1400 } },
  '묵영점정': { icon: '🖌️', self: { jumps: [900], dur: 450 } },
  '용사비등': { icon: '🐉', self: { jumps: [1100], dur: 500 } },
  '일필휘지': { icon: '🖌️', self: { jumps: [2600], dur: 700 } },
  '꿰뚫는 저격': { icon: '🏹', hit: { to: 'ahead', dk: 'slow', mult: 0.35, dur: 1200 } },
  '정조준': { icon: '🎯', hit: { to: 'leader', dk: 'stun', mult: STUN, dur: 1500 } },
  '황천의 부름': { icon: '👻', hit: { to: 'ahead', dk: 'slow', mult: 0.35, dur: 1500 } },
  '신내림': { icon: '✨', self: { mult: 2.2, dur: 2000 } },
  '하늘의 심판': { icon: '⚡', hit: { to: 'leader', dk: 'slow', mult: 0.3, dur: 1300 } },
  '요기 폭발': { icon: '💥', hit: { to: 'near', n: 3, dk: 'slow', mult: 0.45, dur: 1100 } },
  '대폭발': { icon: '💥', hit: { to: 'near', n: 5, dk: 'stun', mult: STUN, dur: 1100 } },
  '전투의 함성': { icon: '📣', self: { mult: 1.4, dur: 1600, shield: true } },
  '방패 낙하': { icon: '🛡️', self: { mult: 1, dur: 1800, shield: true }, hit: { to: 'near', n: 3, dk: 'stun', mult: STUN, dur: 900 } },
  '일섬': { icon: '💨', self: { jumps: [1000], dur: 450 } },
  '월식': { icon: '🌑', self: { jumps: [1200], dur: 1200, stealth: true, mult: 1.3 } },
  '연속 쇄도': { icon: '💨', self: { jumps: [800, 800, 800], dur: 1000 } },
  '환상술': { icon: '🎭', hit: { to: 'ahead', dk: 'slow', mult: 0.5, dur: 1400 } },
  '회전하는 칼날': { icon: '🌀', self: { mult: 1.3, dur: 1300 }, hit: { to: 'near', n: 4, dk: 'slow', mult: 0.4, dur: 1300 } },
  '용맹의 기운': { icon: '🔆', self: { mult: 1.6, dur: 1500 } },
  '개전의 가호': { icon: '🙏', self: { mult: 1.8, dur: 2200, shield: true } },
  '얼어붙은 대지': { icon: '❄️', hit: { to: 'near', n: 3, dk: 'freeze', mult: 0.25, dur: 1500 } },
  '사슬 묶기': { icon: '⛓️', hit: { to: 'leader', dk: 'stun', mult: STUN, dur: 1600 } },
  '용맹 각성': { icon: '🏅', self: { mult: 2.1, dur: 1500 } },
};
Object.entries(STYLES).forEach(([st, list]) => list.forEach((nm, j) => { SK[nm].style = st; SK[nm].ult = j === list.length - 1; }));
SK['용맹 각성'].ult = false;
const STYLE_KEYS = Object.keys(STYLES);
const pick = a => a[randInt(a.length)];
// 달리기 곡선: 속도 = 출렁이는 기본 속도 × 걸려 있는 효과들, 순간이동은 그 순간 거리 점프.
// 끝까지 더한 거리를 T 시점 값으로 나눠서, 정확히 T에 결승선(1.0)에 닿게 한다. 속도는 늘 양수라 뒤로 가지 않는다.
// go: 이 불이 출발하는 시각. 그 전에는 출발선 뒤 자기 자리에서 기다린다.
// 기본 속도 마디 간격 0.5초 (막판 2.5초짜리 연출도 정확히 맞추도록)
const KN = 500;
function curve(T, ev, knots, go = 0) {
  const steps = Math.ceil((T - go) / DT), R = new Float32Array(steps + 1);
  let d = 0;
  for (let s = 0; s < steps; s++) {
    const u = s * DT, t = go + u, kf = u / KN, k0 = Math.floor(kf), fr = kf - k0;
    let v = (knots[k0] * (1 - fr) + knots[k0 + 1] * fr) * Math.min(1, 0.35 + u / 900);
    for (const e of ev) {
      if (e.mult != null && t >= e.t0 && t < e.t1) v *= e.mult;
      if (e.jumps) e.jumps.forEach((jmp, j) => { const tj = e.t0 + j * 300; if (tj >= t && tj < t + DT) d += jmp; });
    }
    d += v * DT;
    R[s + 1] = d;
  }
  const fT = (T - go) / DT, iT = Math.floor(fT), frT = fT - iT;
  return { R, total: R[iT] * (1 - frT) + R[Math.min(iT + 1, steps)] * frT, ev, go };
}
// 결과를 정하는 유일한 곳: 도깨비불 순서를 보안용 난수로 섞고, 서로 다른 사람 k명을 앞으로 뷸다.
// 같은 사람의 도깨비불이 여러 개여도 당첨은 한 번만, 나머지는 비당첨으로 뒤에. 맨 아래 공평성 확인 버튼도 이 함수를 그대로 쓴다.
function drawOrder(n, k, keys) {
  const order = shuffle([...Array(n).keys()]);
  if (!keys) return order;
  const seen = new Set(), win = [], rest = [];
  for (const i of order) { if (win.length < k && !seen.has(keys[i])) { seen.add(keys[i]); win.push(i); } else rest.push(i); }
  return win.concat(rest);
}
// 출발: 출발선 하나. 그 뒤에 3줄로 줄을 서고 다 같이 출발한다 (2026-12-01 jay: "출발선은 있어야지", 한 줄씩 차례로 말고 "동시에 그냥 출발").
// 줄 서는 자리(seq)는 명단 순서, 문파장이 출발 전에 '자리 섞기'로 섞을 수 있다. 어디 서든 들어오는 순서는 위 drawOrder 로 이미 정해져 있다.
// back: 출발선 뒤로 떨어진 거리(한 바퀴 비율, 화면 크기와 무관해서 모든 폰이 같음), go: 출발 시각(지금은 모두 0)
const GRID_LANES = 4; // 출발 줄은 어느 화면이든 4명씩 (화면마다 다르면 장면이 달라져서). 그리는 줄 수는 화면 폭에 따라 4~5개
function gridOf(seq) {
  const n = seq.length, rows = Math.max(1, Math.ceil(n / GRID_LANES));
  // 줄 간격 한 바퀴의 3% (최대 30%까지). 넓을수록 처음에 덜 몰린다
  const rowGap = Math.min(0.03, 0.3 / rows);
  const go = new Array(n).fill(0), back = new Array(n), lane0 = new Array(n);
  seq.forEach((i, q) => { back[i] = Math.floor(q / GRID_LANES) * rowGap; lane0[i] = q % GRID_LANES; });
  return { go, back, lane0 };
}
// 지금 줄 서는 자리 (명단이 바뀌어 길이가 안 맞으면 명단 순서로)
// 트랙 위 자리 (0 = 출발·결승선, 1 = 한 바퀴): 출발선 뒤 자기 자리에서 출발해 결승선까지
const trackAt = (g, i, p) => -g.back[i] + p * (1 + g.back[i]);
function buildHeat(n, k, tBase, gap, keys, lineup) {
  const order = drawOrder(n, k, keys);
  const grid = gridOf(lineup || [...Array(n).keys()]), go = grid.go;
  // 비당첨자는 마지막 당첨자 0.7초 뒤부터 0.3초 간격으로 (꼬리는 최대 기본 판 9초 · 중복 허용 판 5초). 도착이 벌어질수록 무리가 덜 뭉친다
  const nwGap = Math.min(300, tBase * 0.5 / Math.max(1, n - k));
  // 엎치락뒤치락 (2026-12-01 jay: "앞서가는 애가 그냥 등수가 높은 것 같다, 좀 더 섞어"):
  // 경주 중간 세 지점(첫 당첨 시각의 30% · 55% · 80%)의 순위를 결과와 상관없이 무작위로 정하고, 각 불이 그 자리를 지나
  // 정해진 시각에 결승선에 닿도록 기본 속도를 짠다. 지점끼리는 순위가 조금 이어지게(55%) 해서 갑자기 다 뒤바뀌지 않게.
  // 중간 순위는 결과를 알려 주지 않는다 (시뮬레이션: 75% 지점 순위와 최종 순위 상관 0.8 → 0.0).
  const CP = [0.3, 0.55, 0.8].map(f => f * tBase), SPREAD = 1.8;
  const mids = CP.map(() => new Array(n));
  {
    let sc = Array.from({ length: n }, () => rnd());
    CP.forEach((_, c) => {
      if (c) sc = sc.map(s => 0.55 * s + 0.45 * rnd());
      [...Array(n).keys()].sort((a, b) => sc[b] - sc[a]).forEach((i, q) => { mids[c][i] = n > 1 ? q / (n - 1) : 0.5; });
    });
  }
  // 지점마다 목표 자리 = 평균 자리 ± 90% (앞 순위일수록 앞). 넓게 퍼질수록 덜 겹친다 (시뮬레이션으로 고른 값). 뒤에서부터 구간 속도가 평균의 0.35배에서 2.1배 사이가 되도록 맞춘다.
  // 막판 역전 (2026-12-01 jay: "막판에 역전이 좀 많이 나오게, 아직 재미가 없어"): 판의 75%에서 1등(과 마지막 당첨자)을
  // 결승 2.8초 전에 앞서가는 비당첨자(미끼) 뒤에 눈에 띄게 두고 막판에 치고 나오게 한다. 미끼는 결승 1초 전에 방해를 맞고,
  // 당첨자는 결승 2초 전에 가속 스킬을 쓴다. 미끼 · 누가 연출되는지는 결과가 정해진 뒤 고르는 연출일 뿐 확률과 무관하다.
  const Tof = r => r < k ? tBase + r * gap : tBase + (k - 1) * gap + 700 + (r - k) * nwGap;
  const extra = Array.from({ length: n }, () => []), finales = [];
  {
    const winKeys = new Set(order.slice(0, k).map(i => keys ? keys[i] : i));
    const decoys = shuffle(order.slice(k, k + 5).filter(i => !winKeys.has(keys ? keys[i] : i))); // 미끼 = 아깝게 놓친 사람 (당첨 바로 다음 5명 중)
    // 연출 종류: 추격 45% (당첨자 2~4위에서 미끼를 쫓음) · 꼴찌의 반란 30% (당첨자가 무리 뒤쪽에서 스킬로 여럿을 한꺼번에 제침,
    // 2026-12-01 jay: "늦으면 그냥 늦게 도착해... 문제야") · 연출 없음 25%
    [...new Set([0, k - 1])].forEach(r => {
      const roll = rnd();
      if (r >= n || !decoys.length || roll > 0.75) return;
      const rocket = roll < 0.3;
      const w = order[r], Tw = Tof(r), d = decoys.pop(), Td = Tof(order.indexOf(d)), tf = Tw - 2800;
      const xw = 1 - (rocket ? 2.4 + rnd() * 0.5 : 1.5 + rnd() * 0.4) * 2800 / Tw;
      const xd = Math.min(rocket ? 0.84 + rnd() * 0.06 : xw + 0.07 + rnd() * 0.04, 1 - 0.4 * (Td - tf) / Td);
      if (tf <= CP[CP.length - 1] || xd <= xw + 0.015) return;
      extra[w].push({ t: tf, x: xw, fast: rocket }); extra[d].push({ t: tf, x: xd });
      finales.push({ w, d, Tw, tf, xw, xd, rocket });
    });
    // 결승 2.8초 전 장면 정리: 미끼가 선두, 당첨자는 2~4위에서 추격. 당첨자보다 늦게 들어올 나머지 불은
    // 0~2명만 미끼와 당첨자 사이에 두고 나머지는 당첨자 뒤로 (한꺼번에 여럿을 제치는 순간이동처럼 보이지 않게)
    const planAt = (i, t) => {
      const Ti = Tof(order.indexOf(i));
      const m = [{ t: 0, x: -grid.back[i] }, ...CP.map((c, j) => ({ t: c, x: c * (0.75 / tBase) * (1 + SPREAD * (0.5 - mids[j][i])) })), ...extra[i], { t: Ti, x: 1 }].sort((a, b) => a.t - b.t);
      for (let j = 1; j < m.length; j++) if (t <= m[j].t) return m[j - 1].x + (m[j].x - m[j - 1].x) * (t - m[j - 1].t) / (m[j].t - m[j - 1].t);
      return 1;
    };
    // 다른 장면에서 이미 역할(당첨자 · 미끼 · 사이에 낀 불)을 받은 불은 건드리지 않는다 (서로 끌어내리지 않게)
    const staged = new Set(finales.flatMap(F => [F.w, F.d]));
    for (const F of finales) {
      const later = order.filter(i => !staged.has(i) && Tof(order.indexOf(i)) > F.Tw);
      const between = new Set(F.rocket ? [] : shuffle(later).slice(0, F.xd - F.xw > 0.05 ? randInt(3) : 0));
      for (const i of later) {
        const now = planAt(i, F.tf);
        if (between.has(i)) { extra[i].push({ t: F.tf, x: F.xw + 0.012 + rnd() * (F.xd - F.xw - 0.024) }); staged.add(i); }
        // 추격: 당첨자 뒤로 넓게. 꼴찌의 반란: 미끼 뒤로만 (당첨자가 이 불들을 뚫고 올라온다)
        else if (F.rocket ? now > F.xd - 0.012 : now > F.xw - 0.012) extra[i].push({ t: F.tf, x: (F.rocket ? F.xd : F.xw) - 0.02 - rnd() * (F.rocket ? 0.3 : 0.2) });
      }
    }
  }
  const paceKnots = (i, Ti) => {
    const vmin = 0.35 / Ti, vmax = (extra[i].some(e => e.fast) ? 3.2 : 2.1) / Ti, base = 0.75 / tBase;
    const marks = CP.map((t, c) => ({ t, x: t * base * (1 + SPREAD * (0.5 - mids[c][i])) })).concat(extra[i]).filter(m => m.t < Ti).sort((a, b) => a.t - b.t);
    // 목표는 트랙 위 자리(출발선 = 0)로 정하고, 출발선 뒤 줄 자리(back)를 빼서 이 불의 진행률로 바꾼다
    const toP = x => (x + grid.back[i]) / (1 + grid.back[i]);
    const ts = [0, ...marks.map(m => m.t), Ti], X = [0, ...marks.map(m => toP(m.x)), 1];
    for (let c = X.length - 2; c >= 1; c--) {
      const dt = ts[c + 1] - ts[c];
      X[c] = Math.max(Math.min(X[c], X[c + 1] - vmin * dt), X[c + 1] - vmax * dt);
    }
    // 출렁임은 1.5초마다 정하고 그 사이를 부드럽게 이어서, 0.5초 마디가 떨리지 않게
    const wob = Array.from({ length: Math.ceil(Ti / 1500) + 2 }, () => 0.9 + rnd() * 0.2);
    const kn = Array.from({ length: Math.ceil(Ti / KN) + 2 }, (_, k) => {
      const t = Math.min(Ti, k * KN), wf = t / 1500, w0 = Math.floor(wf);
      let c = 0;
      while (c < ts.length - 2 && t >= ts[c + 1]) c++;
      return Math.max(0.2, (X[c + 1] - X[c]) / (ts[c + 1] - ts[c]) * Ti) * (wob[w0] + (wob[w0 + 1] - wob[w0]) * (wf - w0));
    });
    return { kn, ts, X };
  };
  const T = new Array(n), rank = new Array(n), P = new Array(n), knots = new Array(n);
  const style = Array.from({ length: n }, () => pick(STYLE_KEYS));
  const ev = Array.from({ length: n }, () => []), log = [], plan = [];
  order.forEach((mi, r) => {
    rank[mi] = r;
    const Ti = T[mi] = r < k ? tBase + r * gap : tBase + (k - 1) * gap + 700 + (r - k) * nwGap;
    const list = STYLES[style[mi]], sp = list.slice(0, -1), ult = list[list.length - 1];
    const span = (a, b) => go[mi] + (Ti - go[mi]) * (a + rnd() * (b - a));
    for (let j = 1 + randInt(2); j > 0; j--) plan.push({ by: mi, name: pick(sp), t0: span(0.08, 0.85) });
    if (rnd() < 0.75) {
      const late = r < k ? rnd() < 0.6 : rnd() < 0.25;
      plan.push({ by: mi, name: ult, t0: late ? span(0.62, 0.88) : span(0.1, 0.6) });
    }
    knots[mi] = paceKnots(mi, Ti);
  });
  // 곡선 만들기: 스킬 효과까지 넣은 뒤, 구간마다 목표 자리에 맞도록 기본 속도를 두 번 보정한다.
  // (스킬은 그 자리에서 빨라지고 멈추는 모습으로 그대로 보이고, 중간 · 막판 연출 자리는 지켜진다)
  const build = i => {
    const pl = knots[i];
    let kn = pl.kn.slice();
    for (let pass = 0; pass < 3; pass++) {
      P[i] = curve(T[i], ev[i], kn, go[i]);
      if (pass === 2) break;
      const a = pl.ts.map(t => t >= T[i] ? 1 : pos(t, T[i], P[i]));
      const fac = pl.ts.slice(0, -1).map((_, j) => { const da = a[j + 1] - a[j], dx = pl.X[j + 1] - pl.X[j]; return da > 1e-6 ? Math.max(0.3, Math.min(3, dx / da)) : 1; });
      kn = kn.map((v, k) => { const t = k * KN; let j = 0; while (j < pl.ts.length - 2 && t >= pl.ts[j + 1]) j++; return v * fac[j]; });
    }
  };
  const selfPart = p => {
    const s = SK[p.name].self;
    if (s) ev[p.by].push({ kind: 'self', name: p.name, t0: p.t0, t1: p.t0 + s.dur, mult: s.mult ?? null, jumps: s.jumps, stealth: s.stealth, shield: s.shield });
    if (!SK[p.name].hit) log.push({ t0: p.t0, by: p.by, name: p.name, hit: false, targets: [], blocked: [] });
  };
  plan.forEach(selfPart);
  for (let i = 0; i < n; i++) build(i);
  const at = t => [...Array(n).keys()].map(i => trackAt(grid, i, pos(t, T[i], P[i])));
  const running = (i, t) => go[i] <= t && T[i] > t;
  const shielded = (v, t) => ev[v].some(e => e.shield && t >= e.t0 && t < e.t1);
  // 방해 스킬: 쏘는 순간의 트랙 위 자리로 대상을 고르고, 맞은 쪽 곡선에 효과를 넣는다. 막기가 켜져 있으면 막힌다. 아직 출발 전인 불은 대상이 아니다.
  function castHit(p, forced) {
    const s = SK[p.name].hit, t = p.t0;
    if (!running(p.by, t)) return;
    const xs = at(t), me = xs[p.by], alive = [...Array(n).keys()].filter(i => i !== p.by && running(i, t));
    let targets = [];
    if (forced != null) targets = [forced];
    else if (s.to === 'leader') targets = alive.length ? [alive.reduce((a, b) => xs[b] > xs[a] ? b : a)] : [];
    else if (s.to === 'ahead') {
      const ahead = alive.filter(i => xs[i] > me).sort((a, b) => xs[a] - xs[b]);
      const behind = alive.filter(i => xs[i] <= me).sort((a, b) => xs[b] - xs[a]);
      targets = (ahead.length ? ahead : behind).slice(0, 1);
    } else targets = alive.filter(i => Math.abs(xs[i] - me) < 0.07).sort((a, b) => Math.abs(xs[a] - me) - Math.abs(xs[b] - me)).slice(0, s.n);
    const hit = [], blocked = [];
    for (const v of targets) {
      if (shielded(v, t)) { blocked.push(v); continue; }
      ev[v].push({ kind: 'debuff', name: p.name, by: p.by, dk: s.dk, t0: t, t1: t + s.dur, mult: s.mult });
      build(v); hit.push(v);
    }
    log.push({ t0: t, by: p.by, name: p.name, hit: true, aoe: s.to === 'near', targets: hit, blocked });
  }
  plan.filter(p => SK[p.name].hit).sort((a, b) => a.t0 - b.t0).forEach(p => castHit(p));
  // 연출 다듬기: 중반에 앞서던 비당첨자는 막판에 누군가에게 맞고, 1등은 처음부터 끝까지 선두로만 달리지 않게
  const tFirst = T[order[0]];
  const ranking = t => { const xs = at(t); return [...Array(n).keys()].sort((a, b) => xs[b] - xs[a]); };
  const attacker = (v, t) => {
    const c = [...Array(n).keys()].filter(i => i !== v && running(i, t) && STYLES[style[i]].some(nm => SK[nm].hit));
    if (!c.length) return null;
    const by = pick(c);
    return { by, name: pick(STYLES[style[by]].filter(nm => SK[nm].hit)), t0: t };
  };
  ranking(tFirst * 0.7).slice(0, 3).forEach(mi => {
    if (rank[mi] >= k && !ev[mi].some(e => e.kind === 'debuff' && e.t0 > T[mi] * 0.6)) {
      const a = attacker(mi, T[mi] * (0.74 + rnd() * 0.12));
      if (a) castHit(a, mi);
    }
  });
  const champ = order[0];
  if (n > 2 && ranking(tFirst * 0.35)[0] === champ && ranking(tFirst * 0.65)[0] === champ) {
    const a = attacker(champ, T[champ] * (0.4 + rnd() * 0.15));
    if (a) castHit(a, champ);
    const own = STYLES[style[champ]].filter(nm => SK[nm].self && !SK[nm].hit);
    selfPart({ by: champ, name: own.length ? pick(own) : '용맹 각성', t0: T[champ] * (0.78 + rnd() * 0.1) });
    build(champ);
  }
  // 막판 역전 연출: 당첨자 막판 가속, 미끼는 방해를 맞고 처진다 (당첨자 스타일에 방해 스킬이 있으면 당첨자가 직접)
  for (const F of finales) {
    // 꼴찌의 반란은 순간이동 스킬을 먼저 찾는다 (없으면 가속)
    const selfs = STYLES[style[F.w]].filter(nm => SK[nm].self && !SK[nm].hit && (SK[nm].self.mult > 1 || SK[nm].self.jumps));
    const jumps = selfs.filter(nm => SK[nm].self.jumps);
    const boost = F.rocket && jumps.length ? jumps : selfs;
    selfPart({ by: F.w, name: boost.length ? pick(boost) : '용맹 각성', t0: F.Tw - (F.rocket ? 2500 : 2000) });
    build(F.w);
    const own = STYLES[style[F.w]].filter(nm => SK[nm].hit && SK[nm].hit.dk !== 'freeze');
    const a = own.length ? { by: F.w, name: pick(own), t0: F.Tw - 1000 } : attacker(F.d, F.Tw - 1000);
    if (a) castHit(a, F.d);
  }
  log.sort((a, b) => a.t0 - b.t0);
  // 경주장 가운데 궁극기 컷인은 뺐다 (2026-12-01 jay: 달릴 때 불 옆 이름표로 다 보여서 필요 없음)
  const race = tBase + (k - 1) * gap + 300;
  return { order, rank, k, T, P, style, log, go, back: grid.back, lane0: grid.lane0, intro: 0, race, end: Math.max(race, Math.max(...T)) + TAIL_MS };
}
// 한 판(또는 중복 허용이면 여러 판)을 시드 하나로 만든다. 같은 시드 = 모든 화면에서 같은 경주.
function makeHeats({ seed, pool, drawCount, allowDup, lineup }) {
  const n = pool.length, N = drawCount, keys = pool.map(keyOf);
  const lu = lineup && lineup.length === n ? lineup : [...Array(n).keys()];
  return withRng(makeRng(seed), () => {
    const heats = allowDup
      ? Array.from({ length: N }, (_, h) => Object.assign(buildHeat(n, 1, 10000, 0, keys, lu), { intro: h ? INTRO_MS : 0 }))
      : [buildHeat(n, N, 18000, Math.min(900, Math.max(300, 18000 / N)), keys, lu)]; // 당첨자 간격 0.9초 (많이 뽑으면 줄여서 최대 18초)
    const results = [];
    heats.forEach(H => H.order.slice(0, H.k).forEach(mi => results.push({ member: pool[mi], no: mi + 1 })));
    return { heats, results };
  });
}
// 진행률 (0 = 출발 전, 1 = 결승선). 출발 시각 go 부터 잰다.
function pos(t, T, p) {
  const go = p.go || 0, u = t - go;
  if (u <= 0) return 0;
  if (t >= T) return Math.min(1.04, 1 + (t - T) / (T - go) * 0.5);
  const f = u / DT, i = Math.floor(f), fr = f - i;
  return (p.R[i] * (1 - fr) + p.R[Math.min(i + 1, p.R.length - 1)] * fr) / p.total;
}
const activeOf = (ev, t, kind) => { let best = null; for (const e of ev) if (e.kind === kind && t >= e.t0 && t < e.t1 && (!best || e.t0 > best.t0)) best = e; return best; };
function locate(r, e) {
  if (e < COUNT_MS) return { phase: 'count', h: 0, tau: 0 };
  let t = e - COUNT_MS;
  for (let h = 0; h < r.heats.length; h++) {
    const H = r.heats[h];
    if (t < H.intro) return { phase: 'intro', h, tau: 0 };
    t -= H.intro;
    if (t < H.end) return { phase: t < H.race ? 'race' : 'hold', h, tau: t };
    t -= H.end;
  }
  const h = r.heats.length - 1;
  return { phase: 'end', h, tau: r.heats[h].end };
}
const prevWinners = (r, h) => r.heats.slice(0, h).reduce((s, H) => s + H.k, 0);
function revealedAt(r, loc) {
  if (loc.phase === 'end') return r.results.length;
  let n = prevWinners(r, loc.h);
  if (loc.phase === 'race' || loc.phase === 'hold') {
    const H = r.heats[loc.h];
    for (let j = 0; j < H.k; j++) if (H.T[H.order[j]] <= loc.tau) n++;
  }
  return n;
}


export { STYLES, SK, drawOrder, GRID_LANES, gridOf, trackAt, buildHeat, makeHeats, pos, activeOf, locate, prevWinners, revealedAt };
