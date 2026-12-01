# 배포와 검증

## 격리 동기화 구현 체크포인트 | 2026-12-01

격리 브랜치는 운영 배포 대상이 아니다. 기존 운영 Pages #62 / main 27f4be4와 Worker/KV 변경 없음. 새 스테이징은 보안 경계·비용·권한 승인 후 별도 준비한다. 현재 합성 루프백 실행 명령은 [구현 인수인계](SYNC_IMPLEMENTATION_STATUS.md).

---

## 최신 UI 및 동기화 인수인계 | 2026-12-01

[UI 12b2283](https://github.com/subinan0204/loriano-archive/commit/12b2283977a5e20c0012afe3fa30c564b5f8ee8f) · [Pages #61 성공](https://github.com/subinan0204/loriano-archive/actions/runs/46593857116). 변경 소스는 디자인 HTML, JS, 보강 CSS 3개. 기존 두 Worker 소스, 설정, 서비스워커, 메인 및 디자인 저장·재생목록 모듈 동일. 공개 GET 지정 210개, UI 운영 응답 검증. 별도 동기화 서비스나 보안 설정은 배포하지 않았다.

---

## 운영 구성
- 앱: https://subinan0204.github.io/loriano-archive/ . 현재 동작 코드 커밋 [72ac3a8](https://github.com/subinan0204/loriano-archive/commit/72ac3a833fc1e37e3e4c53ea26a14b195a7b3777), GitHub Pages 배포 8185504104 [실행](https://github.com/subinan0204/loriano-archive/actions/runs/46569976160/job/142378582988), 12:38:59 KST 확인. 이후 문서 전용 커밋은 앱 코드와 구분.
- Worker `loriano-playlist-sync`, 현 핫픽스 버전 `cbd94617`, KV `loriano-playlist-catalog` (바인딩 `PLAYLIST_KV`). Secret 이름은 `YOUTUBE_API_KEY`와 `ADMIN_TOKEN`; 값은 문서나 클라이언트에 금지. 기존 호환 날짜 2026-11-15 및 플래그는 수정하지 않음.
- 예약: 공개 채널 `*/30 * * * *`, 랜덤 `17 0 * * *` UTC. Worker 빌드 감시 경로는 `playlist-sync-worker.mjs`, `wrangler.toml`. 문서 커밋에서 Worker 재배포를 강제하지 않는다.

## 운영 판정
1. [공개 채널 API](https://loriano-playlist-sync.subinan0204.workers.dev/archive-catalog.json): HTTP 200, `X-Loriano-Catalog-State: current`, 예약 시각 이후 `updatedAt`, 기존 공개 영상 ID의 누락 없음. 12:45 KST에는 이전 595개 / `stale`였다. 13:00 KST 후속 예약 및 운영 검증은 아래 실측 참고.
2. 운영 사이트에서 ‘지금 동기화’를 누르고 정상 문구를 PC·모바일에서 확인한다. 이 버튼은 공개 서버의 목록을 읽는 동작이며 관리자 강제 실행과 구분한다.
3. [별도 공개 랜덤 API](https://loriano-playlist-sync.subinan0204.workers.dev/api/playlist): 현재 210개, 09:17:07 KST 사본. 증가는 허용하되 기존 오류 응답에서 좋은 스냅샷을 교체하지 말 것.
4. Worker의 YouTube 연결 점검은 성공했지만 정상 목록 저장을 증명하지는 않는다. 재실패 시 실제 응답과 오류 기록을 조사하고 KV 삭제, 초기화, 과거 목록 강제 복원, 즉흥 재배포 금지.

## 운영 복구 실측 | 2026-12-01 13:00~13:02 KST

- Cloudflare 실시간 Cron 로그에서 `*/30 * * * *`가 13:00:32에 실행되어 `Ok` 완료. 관리자 강제 실행 없음. KV에서 새 `loriano-archive:catalog:v1`의 시각 `2026-12-01T04:00:32.678Z` 확인.
- 예약 직후 약 1분 동안 이전 스냅샷과 새 스냅샷이 조회 시점별로 섞였다. 13:01:28 이후 서버 직접 GET과 운영 브라우저에서 `current`, 595개/고유 595, 이전 ID 누락 0. 모든 영상의 제목과 화면비 근거 존재. 초기 재시도 중 이전 목록은 잘 유지됨.
- 운영 PC와 모바일 폭 390에서 ‘지금 동기화’ 성공 문구 `공용 목록을 확인했어요.` 및 `공용 최신 목록` 확인. 현재 브라우저 LocalStorage와 IndexedDB 지문 비교 동일. 다만 실제 개인 원본 프로필의 데이터 확인은 여전히 남아 있다.
- 별도 공개 랜덤 210개, 09:17:07.485 KST, 배포 전후 내용 동일. 13:30 KST 정기 실행 재발 확인은 13:32:30 KST에 읽기 전용 예약.

## 디자인 아카이브 / 지정 재생목록

- 배포는 기존 메인과 동일한 GitHub Pages main 루트. 메인 푸터에서 [디자인 아카이브](https://subinan0204.github.io/loriano-archive/design-archive.html)로 이동한다. 변경 소스는 `index.html`, `design-archive.html`, `design-archive.js`, `design-archive-store.js`와 새 `design-archive-playlist.js`(합계 5개). 디자인 CSS와 기존 플레이어 및 SW는 변경하지 않는다.
- 기존 Worker의 공개 [GET /api/playlist](https://loriano-playlist-sync.subinan0204.workers.dev/api/playlist)와 기존 `playlist:snapshot:v1` KV 데이터를 읽기 전용으로 재사용한다. 지정 목록은 매일 09:17 KST에 갱신한다. 30분 Cron은 채널 카탈로그용으로 별개이며 디자인 페이지가 쓰지 않는다. 서버 스냅샷은 0개 또는 이전 대비 20% 초과 감소, 중복·비공개/삭제 자리 표시·유실 등의 이상 응답을 거절하고 이전 정상 데이터를 유지한다. 이런 경우 운영 확인이 필요하며 강제 반영하지 않는다.
- Pages가 성공한 소스 SHA를 기록하고 운영 코드 바이트 일치, Worker 수량/시각, UI 수량과 순서, PC 및 390px 푸터 이동, 공개 카탈로그 및 기존 컬러 페이지 회귀를 검증한다. 실제 실행은 [NEXT_SESSION.md](NEXT_SESSION.md) 최신 절 참조.

## UI·검토 배포

기존 main 루트 GitHub Pages에 디자인 독립 파일만 반영한다. 파일: `design-archive.html`, `design-archive.js`, `design-archive-store.js`, 추가 `design-archive-polish.css`, `design-archive-review.js`, `design-archive-brand.js`. 기존 CSS와 지정 재생목록 모듈·메인·Worker·KV·기존 메뉴/플레이어는 그대로. 브랜드는 이미 공개된 메인 HTML의 기존 이미지만 점진적으로 표시하며 새 이미지를 업로드하지 않는다. 배포 후 원본 Edge에서 이전 버전이 보일 경우 Ctrl+F5. 운영 SHA/검증은 NEXT_SESSION 참조.

## 운영 메뉴 인수인계 | 2026-12-01

- [운영 코드 커밋 `6fe86f0`](https://github.com/subinan0204/loriano-archive/commit/6fe86f0531fb25e6da0e81c5bfa8cf6c467670af) / [Pages #59 성공](https://github.com/subinan0204/loriano-archive/actions/runs/46589223008). 주요 운영 응답 9개(`index.html`, 디자인 HTML 및 관련 JS/CSS 7개)를 해당 커밋과 본문 대조했다. [메인](https://subinan0204.github.io/loriano-archive/)의 기존 색상 링크와 새 디자인 메뉴 목적지 이동을 확인했다. [디자인 운영](https://subinan0204.github.io/loriano-archive/design-archive.html) 제목 `Design Archive` 및 한국어 조작 문구 확인.
- 이번 세션은 문서 6개만 갱신한다. Worker/KV 재배포, 설정, 색상 아카이브, 서비스워커·플레이어는 변경하지 않았다. 운영 공개 GET은 지정 재생목록 210개/정상 응답. 스냅샷 시각 2026-12-01 09:17:07.485 KST는 마지막 표시 데이터 시각이며 이번 테스트 시각과 다르다. 격리 211개/오류 시험은 실제 YouTube 목록을 바꾸지 않았다.
