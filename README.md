# 문파런

'도깨비의 세계' 문파에서 용맹의 증표로 산 아이템을 나눌 때, 문파장이 돌리고 문파원 모두가 각자 폰 · PC에서 같은 경주를 같이 보는 달리기 뽑기.

**주소: https://jay-lol.github.io/munparun/**

- 문파원: 링크만 열면 돼요. 같은 경주를 같은 순간에 봐요. '내 번호'를 넣으면 내 도깨비불이 크게 보여요.
- 문파장: 화면 아래 '문파장이신가요?'에 코드를 넣으면 명단 입력 · 시작 · 일시정지 · 재시작 · 중단을 할 수 있어요. 코드는 저장소에 없어요.

## 구조
- `index.html` 화면 · `app.js` 화면 동작과 Firebase 연결 · `race.js` 경주 엔진 (결과 뽑기 · 곡선 · 스킬 · 연출)
- 화면은 GitHub Pages, 문파장 조작 전달과 저장은 Firebase Realtime Database (`database.rules.json` 이 보안 규칙 원본, 콘솔에 붙여 넣어 적용)
- 문파장이 시작하면 보안 난수로 시드를 만들고, 모든 화면이 같은 시드로 같은 경주를 만들어요. 당첨 확률은 모두 같아요.
- `og.png` 카톡 · 링크 미리보기 그림 (1200×630). 원본은 `design/og.html` — 고치면 크롬 헤드리스로 다시 찍고 `index.html` 의 `og.png?v=` 를 올려요.

## 테스트
- 이 맥 (Node 없음): `jsc -m tests/race.test.mjs` (`/System/Library/Frameworks/JavaScriptCore.framework/Versions/Current/Helpers/jsc`)
- GitHub Actions: 올릴 때마다 `node tests/race.test.mjs`

## 문서 (AI-native SDLC 플레이북 순서)
[intent/001-loot-show.md](intent/001-loot-show.md) → [spec.md](spec.md) → [plan.md](plan.md) → 테스트 → PR 리뷰 → 배포 → 피드백. 처음 시안은 [design/mockups.html](design/mockups.html).

게임 공식 이미지 · 로고는 쓰지 않아요.
