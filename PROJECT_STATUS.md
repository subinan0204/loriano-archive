# 디자인 아카이브 현황 | 2026-12-01

- 기준 커밋 `46368af365ef0963765dfcfc576c8b2fab535fc3`, 이전 구현 `8db4998aa007877369480ba67c6110e88064fd86`. 현재 변경의 배포 확인 및 SHA는 [NEXT_SESSION.md](NEXT_SESSION.md)의 최신 절 참조.
- 구현: [메인](https://subinan0204.github.io/loriano-archive/) 푸터에 진입 링크만 추가. [디자인 페이지](https://subinan0204.github.io/loriano-archive/design-archive.html)는 지정 재생목록 `PLw0Eei7VXrvLJuQGHTo56dq0bGX9cKhy-`의 공개 스냅샷만 이용. 기존 이미지 등록·교체·삭제·확대·연결 해제·검색·필터는 재사용하고 자동 확인·실패 보존 추가. 개인 DB를 영상 목록에 전혀 사용하지 않음.
- 확인된 공개 스냅샷: 210개, 고유 ID 210개, 2026-12-01 09:17:07.485 KST. 수량은 고정값이 아니다. 현재 서버는 일일 갱신이며 실시간 YouTube 동기화는 아니다.
- 이전 원본 Edge의 로컬 등록 실측: 썸네일 211 / 개별 커버 46 / 공통 2. 공통 2장은 새 화면과 관리 범위에서 제외하며 기존 Blob은 보존한다. 직전 작업 확인 기준 곡 연결은 썸네일 0 / 커버 0. 이 세션에서 사용자 승인 없이 연결하지 않음.
- 실제 변경을 위한 확인 대상: 파일과 영상 ID를 사용자에게 보여주고 동의를 받은 건만 연결. 후보 #5 `기대(주 안에 우린 하나)` 일반 영상. 재실행 검증 결과는 [TEST_CHECKLIST.md](TEST_CHECKLIST.md) 참조. 실제 모바일 기기, 기존 Edge 전체 종료, 클라우드 저장은 격리 뷰포트와 구분한다.
- 기존 개인 DB, 색상 아카이브, 플레이어, Worker/KV, 파일 원본은 수정하지 않는다. 외부 이미지 업로드·유료 클라우드·보안/접근 정책은 승인 필요.

## 운영 검증 결과

소스 커밋 [8106ff7](https://github.com/subinan0204/loriano-archive/commit/8106ff713597de85e497e306610b84d167153000), [Pages #55 성공](https://github.com/subinan0204/loriano-archive/actions/runs/46585441025). 14:47 KST 기준 YouTube 공개 원본과 210개의 ID·순서·제목 일치. 실배포 PC/390px와 원본 Edge의 로컬 257장 보존 및 공통 비표시 확인. 썸네일 0·커버 0 확정, 사용자 검토용 비공개 257행을 작성했다. 사용자 확인 전에는 실제 연결하지 않는다.
