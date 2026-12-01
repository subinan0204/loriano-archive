# LORIANO 프로젝트 인수인계

첫 문서: [NEXT_SESSION.md](NEXT_SESSION.md). 근거는 [DEPLOYMENT.md](DEPLOYMENT.md), 데이터 보호 규칙은 [DATA_PROTECTION.md](DATA_PROTECTION.md), 신규 설계 상태는 [DESIGN_ARCHIVE.md](DESIGN_ARCHIVE.md) 참조.

LORIANO는 찬양 피아노 영상의 달력, 영상 목록, 인기 영상, 키워드, 랜덤 미니 플레이어를 제공한다. [운영 사이트](https://subinan0204.github.io/loriano-archive/)와 [색상 아카이브](https://loriano-color-archive.subinan0204.workers.dev/)는 별도다.

- Pages: `index.html`, `archive-catalog-client.js`와 `archive-catalog-core.js`, `sw.js`. 공개 채널 목록은 Worker에서 읽고 실패 시 기존 사본을 표시한다. 운영에 표시되는 공개 595개는 개인 DB의 수량이 아니다.
- Worker: `playlist-sync-worker.mjs`, `archive-catalog-worker.mjs`, `wrangler.toml`. 공개 채널 목록과 공개 랜덤 큐는 별도 흐름 및 키. 공개 랜덤 목록의 2026-12-01 기준은 210개이나 고정 정원은 아니다.
- Design Archive: 별도 추가 예정. 데이터 저장, 권한, UI 경계는 기존 앱과 분리할 것.
- 운영 표시 변경, 개인 데이터 쓰기·복원, 외부 이미지 공개는 임의 진행 금지. 문서 변경은 운영 앱 파일 변경과 별도 커밋으로 남길 것.
