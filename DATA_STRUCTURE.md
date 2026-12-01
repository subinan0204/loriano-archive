# 디자인 아카이브 데이터 구조

## 유일한 영상 원본

- YouTube 재생목록 `PLw0Eei7VXrvLJuQGHTo56dq0bGX9cKhy-`의 [공개 GET 스냅샷](https://loriano-playlist-sync.subinan0204.workers.dev/api/playlist)만 사용한다. 개인 595개, 다른 목록, 공개 채널 카탈로그 및 고정 재생 큐를 사용하지 않는다.
- 응답 `{schema:1, playlistId, updatedAt, count, tracks}`. `tracks`의 원래 순서를 보존한다. 유효 ID의 중복·누락, 불일치하는 수량이나 재생목록 ID, 응답 오류는 거부한다. `Subin's CCM Piano Cover` 설명 첫 줄의 명시 번호만 검색에 쓰며 순번으로 대체하지 않는다.
- 검증한 공개 메타데이터만 LocalStorage `loriano-design-playlist-v1:PLw0Eei7VXrvLJuQGHTo56dq0bGX9cKhy-`에 보관한다. 오래된 응답은 최신 정상 목록을 덮지 않는다. 첫 접속에 오류가 나고 캐시가 없으면 빈 상태로 남는다.
- 브라우저는 진입, 보이는 탭에서 5분마다, 일정 시간 경과 후 돌아올 때, 네트워크 복구 또는 버튼 요청 때 서버의 최신 스냅샷을 확인한다. 서버의 갱신 주기는 [DEPLOYMENT.md](DEPLOYMENT.md) 참조.

## 로컬 이미지

- `loriano-design-archive-v1` **버전 1 유지**. `assets`: ID, kind(`thumb`, `cover`), 파일명, Blob, 등록 시각. `links`: `videoId:kind`, 영상 ID, 종류, 이미지 ID(고유 인덱스). 재생목록에서 빠진 영상은 숨기되 기존 복사본과 관계는 건드리지 않는다. 같은 ID가 돌아오거나 제목이 바뀌어도 복사본을 다시 연결할 필요가 없다.
- 현재 관리 대상: 썸네일 211장과 개별 커버 46장. 원본은 사용자가 지정한 D 드라이브의 `찬양 피아노 커버 썸네일`과 `찬양 커버아트` 폴더에 있으며 정확한 경로는 비공개 통합 지시서 참조. 앞선 작업에서 원본 Edge에 복사 등록을 확인했다. `앨범 재킷`의 공통 2장은 범위 밖이다. 혹시 DB에 있는 구버전 `kind: common` 레코드는 건드리지 않고 UI·새 등록·새 백업·복구 대상에서 제외한다.
- 백업은 기존 `LORIANO1` 로컬 파일 형식을 사용한다. 비암호화 파일이므로 비공개 위치에 보관한다. 이미 관리 중인 데이터를 덮어쓰지 않는다. 이전 형식 백업의 공통 파일은 가져오지 않는다.
- 제목·번호·파일명은 후보만 생성한다. 사용자 확인 없이 관계를 추가하지 않는다. 썸네일 기본값은 해당 영상 ID의 YouTube 이미지이며, 로컬 복사본은 전환해 확인한다.
