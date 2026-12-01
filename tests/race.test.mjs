// 문파런 엔진 테스트. 이 맥: jsc -m tests/race.test.mjs  ·  GitHub Actions: node tests/race.test.mjs
import * as R from '../race.js';

const log = globalThis.print || console.log;
let failed = 0;
function test(name, fn) {
  try { fn(); log(`ok   ${name}`); }
  catch (e) { failed++; log(`FAIL ${name}\n     ${e && e.message || e}`); }
}
const assert = (c, msg) => { if (!c) throw new Error(msg); };
// 테스트용 시드: 고정된 시드 난수기에서 뽑아서 매번 같은 결과
const seedGen = R.makeRng('6d756e706172756e2074657374730001');
const nextSeed = () => [0, 1, 2, 3].map(() => seedGen().toString(16).padStart(8, '0')).join('');
const names = n => Array.from({ length: n }, (_, i) => `문파원${i + 1}`);

test('닉네임 나누기: 쉼표 종류 · 줄바꿈 · 공백 · 빈 값 · 24자', () => {
  const got = R.splitNames(' 달빛여우,먹구름，호랑이꼬리、청사초롱\n\n메밀묵 , ,' + 'ㄱ'.repeat(30));
  assert(JSON.stringify(got) === JSON.stringify(['달빛여우', '먹구름', '호랑이꼬리', '청사초롱', '메밀묵', 'ㄱ'.repeat(24)]), JSON.stringify(got));
});
test('같은 닉네임 판별: 앞뒤 공백 · 대소문자 무시', () => {
  assert(R.keyOf(' Moon ') === R.keyOf('moon'), 'keyOf');
});
test('시드 난수기: 같은 시드 = 같은 수열, 다른 시드 = 다른 수열', () => {
  const a = R.makeRng('00000000000000000000000000000001'), b = R.makeRng('00000000000000000000000000000001'), c = R.makeRng('00000000000000000000000000000002');
  const A = [...Array(20)].map(a), B = [...Array(20)].map(b), C = [...Array(20)].map(c);
  assert(A.join() === B.join(), '같은 시드인데 다름');
  assert(A.join() !== C.join(), '다른 시드인데 같음');
});

// 공평성: 결과를 정하는 drawOrder 를 여러 번 돌려 사람별 당첨 횟수를 카이제곱으로 본다
function chi(counts, expect) { return counts.reduce((s, c) => s + (c - expect) ** 2 / expect, 0); }
test('공평성: 12명 중 3명, 2만 번 (카이제곱 < 24.7, 자유도 11의 99%)', () => {
  const n = 12, k = 3, runs = 20000, win = new Array(n).fill(0);
  R.withRng(R.makeRng(nextSeed()), () => { for (let r = 0; r < runs; r++) R.drawOrder(n, k, null).slice(0, k).forEach(i => win[i]++); });
  const x = chi(win, runs * k / n);
  assert(x < 24.7, `카이제곱 ${x.toFixed(1)}`);
});
test('공평성: 30명 중 3명, 2만 번 (카이제곱 < 49.6, 자유도 29의 99%)', () => {
  const n = 30, k = 3, runs = 20000, win = new Array(n).fill(0);
  R.withRng(R.makeRng(nextSeed()), () => { for (let r = 0; r < runs; r++) R.drawOrder(n, k, null).slice(0, k).forEach(i => win[i]++); });
  const x = chi(win, runs * k / n);
  assert(x < 49.6, `카이제곱 ${x.toFixed(1)}`);
});
test('두 번 넣은 사람: 확률은 약 두 배, 당첨은 한 번만', () => {
  const pool = names(11).concat(['문파원1']), keys = pool.map(R.keyOf), runs = 20000;
  let dupWin = 0, oneWin = 0, distinct = 0;
  R.withRng(R.makeRng(nextSeed()), () => {
    for (let r = 0; r < runs; r++) {
      const w = R.drawOrder(pool.length, 3, keys).slice(0, 3).map(i => keys[i]);
      if (new Set(w).size === 3) distinct++;
      if (w.includes('문파원1')) dupWin++;
      if (w.includes('문파원2')) oneWin++;
    }
  });
  assert(distinct === runs, `같은 사람이 두 번 당첨 ${runs - distinct}번`);
  const ratio = dupWin / oneWin;
  assert(ratio > 1.6 && ratio < 2.1, `두 번 넣은 사람 / 한 번 넣은 사람 = ${ratio.toFixed(2)}`);
});

// 같은 시드 = 모든 화면에서 같은 경주
function fingerprint(r) {
  return JSON.stringify(r.heats.map(H => ({
    order: H.order, T: H.T, style: H.style, back: H.back, lane0: H.lane0,
    log: H.log.map(c => [c.t0, c.by, c.name, c.targets, c.blocked]),
    pos: H.T.map((T, i) => [0.2, 0.5, 0.8, 0.95].map(f => Math.round(R.pos(f * T, T, H.P[i]) * 1e9))),
  })).concat(r.results));
}
test('같은 시드 → 결과 · 곡선 · 스킬 기록이 완전히 같다 (30명, 40명 중 10명, 중복 허용)', () => {
  for (const [n, N, dup] of [[30, 3, false], [40, 10, false], [12, 3, true]]) {
    const seed = nextSeed(), args = { seed, pool: names(n), drawCount: N, allowDup: dup, lineup: null };
    assert(fingerprint(R.makeHeats(args)) === fingerprint(R.makeHeats(args)), `${n}명 ${N}명 dup=${dup}`);
  }
});
test('다른 시드 → 결과가 다르다 (20쌍 중 19쌍 이상)', () => {
  let diff = 0;
  for (let i = 0; i < 20; i++) {
    const a = R.makeHeats({ seed: nextSeed(), pool: names(30), drawCount: 3, allowDup: false });
    const b = R.makeHeats({ seed: nextSeed(), pool: names(30), drawCount: 3, allowDup: false });
    if (JSON.stringify(a.results) !== JSON.stringify(b.results)) diff++;
  }
  assert(diff >= 19, `다른 결과 ${diff}/20`);
});
test('줄 서는 자리를 바꿔도 결과는 같다 (자리 섞기는 당첨과 무관)', () => {
  const seed = nextSeed(), pool = names(30);
  const a = R.makeHeats({ seed, pool, drawCount: 3, allowDup: false, lineup: null });
  const b = R.makeHeats({ seed, pool, drawCount: 3, allowDup: false, lineup: [...Array(30).keys()].reverse() });
  assert(JSON.stringify(a.results) === JSON.stringify(b.results), '결과가 바뀜');
});

// 경주 무결성
test('결승 통과 순서 = 정한 결과, 뒤로 가는 불 없음 (여러 인원 · 40판)', () => {
  for (let it = 0; it < 40; it++) {
    const n = [12, 30, 40][it % 3], N = [3, 3, 10][it % 3];
    const { heats } = R.makeHeats({ seed: nextSeed(), pool: names(n), drawCount: N, allowDup: false });
    const H = heats[0];
    const cross = [...Array(n).keys()].sort((a, b) => H.T[a] - H.T[b]);
    assert(cross.join() === H.order.join(), `판 ${it}: 통과 순서 다름`);
    const g = { back: H.back };
    for (let i = 0; i < n; i++) {
      let prev = -Infinity;
      for (let t = 0; t <= H.end; t += 50) {
        const f = R.trackAt(g, i, Math.min(1.04, R.pos(t, H.T[i], H.P[i])));
        assert(f >= prev - 1e-9, `판 ${it} 불 ${i}: ${t}ms 에 뒤로 감`);
        prev = f;
      }
      assert(Math.abs(R.pos(H.T[i], H.T[i], H.P[i]) - 1) < 1e-6, `판 ${it} 불 ${i}: 결승 시각에 결승선이 아님`);
    }
  }
});
test('중복 허용: 판마다 1등 1명, 판 수 = 뽑을 인원', () => {
  const r = R.makeHeats({ seed: nextSeed(), pool: names(12), drawCount: 5, allowDup: true });
  assert(r.heats.length === 5 && r.results.length === 5 && r.heats.every(H => H.k === 1), '판 수 또는 당첨 수가 다름');
});

if (failed) { log(`\n${failed}개 실패`); if (globalThis.process) process.exitCode = 1; else throw new Error(`${failed}개 실패`); }
else log('\n모두 통과');
