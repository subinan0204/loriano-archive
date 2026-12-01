# 변경 이력

## 2026-12-01 KST

- `caf4f37`, `05d40a2`: 공개 공유 목록과 실제 화면비 근거를 사용하는 분류 도입. 기존 분류 요구와의 차이는 [DESIGN_ARCHIVE.md](DESIGN_ARCHIVE.md) 참조.
- `72ac3a8`: 최신목록 Worker 핫픽스. `archive-catalog-worker.mjs`의 HTTP 요청 옵션 4곳을 `manual`로 변경하여 이전 Workers 호환 날짜 지원. 성공 상태 검사로 전달 응답을 계속 차단. `playlist-sync-worker.mjs`에는 자동 빌드 트리거용 주석만 추가. 브라우저 UI, Cron, KV, Secrets, 개인 데이터 변경 없음. Worker `cbd94617`, Pages 배포 확인.
- 격리 검증: 기존 런타임 모형의 발신 실패, 정상 가상 응답에서 595개 ID 보존, 302 응답에서 기존 목록 및 별도 랜덤 키 보존. 운영 점검: 12:39:19 KST 읽기 요청의 YouTube 연결 성공, PC·390px 검색 및 색상 아카이브 열림. 실제 예약 저장과 수동 화면 정상 복귀는 후속 검증 전까지 미완료.
- 12:45 KST 운영 조회: 공개 채널 595개(고유 595), `stale`, 마지막 시각 10:26:42 KST. 별도 공개 랜덤 210개. 최신 사용자 지시로 205는 과거 기록으로 분류.
- 문서 전용: PROJECT_HANDOFF.md, CHANGELOG.md, DATA_PROTECTION.md, DESIGN_ARCHIVE.md, DEPLOYMENT.md, NEXT_SESSION.md 생성. 기존 구현과 설정은 변경하지 않는다.
