# 디자인 아카이브 배포

- 사이트: <https://subinan0204.github.io/loriano-archive/design-archive.html>
- 저장소: <https://github.com/subinan0204/loriano-archive>. 기존 `main` 루트의 GitHub Pages를 사용한다. 새로운 서비스, 인증 정책, 결제, Worker/KV 또는 메뉴 변경은 필요하지 않다.
- 기준점: `3a4473534b5cf1f1236c34836087d5dba3b4dfdd`, [Pages #52](https://github.com/subinan0204/loriano-archive/actions/runs/46576684366) 성공. 신규 소스 커밋 ID 및 실제 검증 결과는 [NEXT_SESSION.md](NEXT_SESSION.md)의 배포 확인 절에 기록한다. 이 문서가 속한 커밋은 [파일 이력](https://github.com/subinan0204/loriano-archive/commits/main/design-archive.html)에서도 확인할 수 있다.
- 허용된 배포 파일: 새 `design-archive.html`, `design-archive.css`, `design-archive.js`, `design-archive-store.js`, 5종 `DESIGN_ARCHIVE_*.md`, 기존 내용에 이 기록을 추가한 `NEXT_SESSION.md`. 원본 이미지, 참고 첨부, 파일명 검토표, 백업, 테스트 픽스처, 자격 정보는 공개하지 않는다.
- 운영 확인: Pages 실행 성공 → GitHub의 소스와 운영 4개 파일의 바이트 비교 → PC·모바일 직접 페이지 및 공개 미리보기 → 기존 메인·색상 아카이브 비교. 원본 Edge 확인에는 별도 사람/프로필 접근이 필요하며 연결 브라우저의 결과와 구분한다.
- 롤백 시 신규 디자인 파일만 되돌리고 원래 앱·색상 사이트·기존 Worker/KV를 변경하지 않는다. 정적 파일 롤백은 브라우저의 디자인 DB를 삭제하지 않는다. 디자인 자료 백업 없이 사이트 데이터를 지우지 않는다.

R2·전용 D1과 별도 인증은 배포하지 않았다. 사용자가 기기 간 자동 동기화를 원할 때 비용, 접근 정책, 접근 거부 테스트 및 원본 업로드 범위를 먼저 승인받는다.

## 2026-12-12 통계 섹션 추가 (운영 배포 준비)

- 디자인 아카이브 상단에 통계 섹션 추가: 전체 곡, 조회수, 댓글, 구독자, 재생목록 갱신 시각. 조회수·댓글은 디자인 아카이브 재생목록 영상 합계, 구독자는 채널 전체 값이다. 공개 커버아트 수는 공개 데이터 소스가 없어 표시하지 않는다(로컬 IndexedDB 커버는 기존대로 기기 안에만 있음).
- 데이터 경로: 운영 동기화 Worker의 읽기 전용 YouTube 프록시(`loriano-playlist-sync.subinan0204.workers.dev/api/youtube/videos`, `/api/youtube/channels`)를 브라우저에서 직접 호출한다. 영상 ID 50개씩 배치, 실패 시 해당 칸만 `–` 표시, 천 단위 구분. CSP `connect-src`에 두 프록시 경로만 추가했고 나머지 정책은 그대로다.
- 스테이징 검증(2026-12-12): 재생목록 213곡, 조회수 9,893, 댓글 377, 구독자 362 확인. 운영 프록시 채널 응답도 구독자 362로 확인했다.
- 변경 파일: `design-archive.html`, `design-archive-polish.css`(v=design5), `design-archive-public.js`(v=design9), 신규 `design-archive-stats.js`(v=design1), `tests/design-archive-stats.mjs`. 메인·색상 아카이브, Worker/KV, 로컬 이미지 저장·매칭은 변경하지 않았다.
- 롤백: 이 변경 커밋을 revert하면 된다. 정적 파일만 되돌아가며 브라우저의 로컬 디자인 DB는 삭제되지 않는다.
