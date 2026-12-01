# 배포와 검증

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
