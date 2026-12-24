# 브레터 (Bletter) — 크리에이터를 위한 돈 되는 협업·체험단 레터 (정적 웹사이트 + PWA + 자동 수집기)

리뷰티풀(Reviewtiful)과 같은 **협업·협찬 캠페인 통합검색 허브**입니다.
국내 체험단·협업 사이트 15곳의 **모집 중 캠페인 2,696건**(2026-12-22 17:51 KST 기준)을 모아
키워드·채널·유형·지역·사이트로 검색하고 **원본 사이트로 바로 이동**할 수 있습니다.

- 브랜드: **브레터 (Bletter)** — *크리에이터를 위한 돈 되는 협업·체험단 레터*. 버터 옐로(`#FFE875`/`#F7C948`)·크림(`#FFFDF2`)·에스프레소 차콜(`#221D1A`)의 모던 에디토리얼 테마 (`Pretendard Variable` + `Space Grotesk`). 로고는 **버터 옐로 투톤 봉투 + 딥 에스프레소 브라운(`#3B2417`) 아웃라인·`B` 문자**(v4 에스프레소) — 헤더 `icons/bletter-mark.png`(투명 크롭)·`icons/bletter-mark.svg`·`icons/bletter-icon.svg`, 파비콘·PWA 아이콘 `icons/favicon-16/32/48.png`·`favicon.png`·`icon-192/512.png`·`icon-maskable-512.png`·`apple-touch-icon.png`, 공유 이미지 `icons/og-bletter.png`(1200×630).
- **PWA 세팅**: `manifest.json`(standalone, 테마 `#FFE875`) + `icons/icon-192.png`·`icon-512.png`·`icon-maskable-512.png`·`apple-touch-icon.png` + 홈 화면 추가 메타태그. 휴대폰에서 사이트를 열고 **홈 화면에 추가**하면 스토어 앱 비용 0원으로 앱처럼 실행됩니다.
- 사이트 이름·태그라인은 `config.js`의 `siteName` / `tagline`(및 `index.html`의 `<title>`·OG 메타)에서 바꿉니다.

- 프론트엔드: 빌드 없는 순수 정적 파일 (`index.html`, `style.css`, `app.js`, `config.js`, `data/campaigns.json`)
- 수집기: Python (`scripts/crawl.py`) → **하루 4회(6시간마다)** GitHub Actions가 실행해 `data/campaigns.json` 갱신·커밋
- 배포: **Netlify**(또는 GitHub Pages)에 이 폴더를 그대로 올리면 끝. 서버비 0원.

---

## 1. 지금 바로 보기 (로컬)

```bash
cd work/review-aggregator
python3 -m http.server 8765
# 브라우저에서 http://localhost:8765 열기
```

> `file://`로 직접 열면 브라우저가 `fetch('./data/campaigns.json')`을 막으므로 반드시 위처럼 로컬 서버로 확인하세요.
> (Netlify/GitHub Pages에 올라간 뒤에는 그냥 열면 됩니다.)

---

## 2. 배포 방법 (무료)

### A. Netlify (권장 — 저장소 연결 시 자동 재배포)

1. GitHub에 **새 저장소(Public 권장)** 를 만들고 이 폴더 내용을 그대로 push:
   ```bash
   cd work/review-aggregator
   git init && git add -A && git commit -m "init review-aggregator"
   git branch -M main
   git remote add origin https://github.com/<계정>/<저장소>.git
   git push -u origin main
   ```
2. [Netlify](https://app.netlify.com/) → **Add new site → Import an existing project → GitHub** → 저장소 선택
   - **Build command**: 비움
   - **Publish directory**: `.`
   - `netlify.toml`이 이미 있으므로 그대로 배포됩니다.
3. 무료 주소 `https://<name>.netlify.app` 발급. 원하면 도메인(`yexna.kr` 서브도메인 등) 연결.

### B. GitHub Pages — **현재 배포 방식 (2026-12-22 오픈)**

- 저장소: **https://github.com/yexnax/bletter** (public, `main`)
- 공개 주소: **https://bletter.kr/** — 저장소 루트의 `CNAME`(`bletter.kr`)으로 커스텀 도메인을 연결했습니다(아이티이지 웹 DNS: 루트 A 4개 GitHub Pages IP + `www` CNAME `yexnax.github.io`). 이전 주소 `https://han.yexna.kr/bletter/`·`https://yexnax.github.io/bletter/` 는 `https://bletter.kr/` 로 이동합니다.
- 설정: 저장소 **Settings → Pages → Source: `GitHub Actions`** (워크플로 `deploy-pages`로 배포). `data/campaigns.json` 등 모든 경로가 상대경로(`./...`)라 `/bletter/` 하위 경로에서도 동작합니다.
- 워크플로 `.github/workflows/bletter.yml`: `crawl` job(하루 4회 크롤→검증→`data/campaigns.json` 커밋) 후 `deploy` job이 **`ref: main`으로 최신 커밋을 체크아웃**해 Pages에 배포합니다. (`deploy` job이 이벤트 SHA로 체크아웃하면 크롤이 방금 커밋한 데이터가 아닌 직전 데이터를 배포하게 되므로 반드시 `ref: main` 유지.)

### C. GitHub Actions가 데이터를 커밋할 수 있게 설정

- 워크플로 파일에 `permissions: contents: write`가 선언되어 있어 `github-actions[bot]`이 `data/campaigns.json`을 커밋·push합니다(기본 워크플로 권한이 read여도 YAML 권한으로 요청됨).
- 워크플로: `.github/workflows/bletter.yml` — **하루 4회 · 6시간마다**(KST 00:30 / 06:30 / 12:30 / 18:30 = UTC `30 15,21,3,9 * * *`) + 수동 실행(`workflow_dispatch`) + `main` push 시 배포
  1. `pip install -r requirements.txt`
  2. `python scripts/crawl.py --out data/campaigns.json --workers 5`
  3. `python scripts/validate_data.py data/campaigns.json` (실패 시 커밋 안 함)
  4. `data/campaigns.json` 변경 시 `chore: update campaigns YYYY-MM-DD HH:MM KST`로 커밋·push → 이어서 `deploy` job이 최신 `main`을 Pages에 배포
- 참고: 초기에 만든 `.github/workflows/crawl.yml`은 `deploy` job이 이벤트 SHA로 체크아웃해 **직전 사이클 데이터를 배포하는 버그**가 있습니다. `bletter.yml`(체크아웃 `ref: main`)이 추가되면 `crawl.yml`은 비활성화(disabled)합니다. 그 전까지는 임시로 `crawl.yml`을 켜 두어 하루 4회 갱신(배포는 한 사이클 지연)이 돌아가게 합니다.

### D. 계정 연결 상태 (2026-12-22 기준)

| 서비스 | 현재 상태 | 비고 |
| --- | --- | --- |
| GitHub | **연결됨 (@yexnax)** · 저장소 `yexnax/bletter` public · Pages 배포 완료 | Pickle GitHub 앱 권한은 `contents/actions/issues/pull_requests: write` — 저장소 생성·Pages 설정·`.github/workflows` 파일 쓰기는 앱 토큰으로 불가해 🐻님이 웹에서 1회씩 처리 |
| Netlify | 미연결 (선택 사항 — GitHub Pages로 이미 무료 배포 중) | 나중에 `bletter.yexna.kr` 등 별도 도메인을 쓰려면 Netlify Import 또는 Pages 커스텀 도메인 사용 |
| Google AdSense | 미신청 | 도메인·방문자 확보 후 신청 → 승인되면 `config.js`에 `client`/`slots` 입력하고 `enabled: true` |

---

## 3. 폴더 구조

```
review-aggregator/
├── index.html                 # 메인 페이지 (검색·필터·카드, PWA 메타·파비콘)
├── about.html                 # 브레터 소개서(미디어킷) — 실시간 현황·왜 브레터인가·협업/제휴 안내·이메일 문의
├── privacy.html · terms.html  # 개인정보처리방침 · 이용약관 (문의 이메일은 config.js contactEmail)
├── manifest.json              # PWA 매니페스트 (홈 화면 추가용)
├── icons/                     # 브레터 v4 로고(마크 PNG·SVG 래퍼) + 파비콘(16/32/48/64) + PWA PNG 아이콘(192·512·maskable·apple-touch 180) + OG 1200×630
├── style.css                  # 반응형 스타일 (PC·태블릿 4열 / 모바일 3열)
├── app.js                     # 검색·필터·정렬·URL 동기화·광고 슬롯 (vanilla JS)
├── config.js                  # 사이트명·추천키워드·AdSense·스폰서 설정
├── data/campaigns.json        # ← 크롤러가 하루 4회(6시간마다) 갱신하는 통합 캠페인 데이터
├── sites.json                 # 블로그 공지 171개 + 보강 11개(위뷰 포함) 사이트 목록 & 수집 가능 메모
├── netlify.toml               # Netlify 배포(글꼴/캐시 헤더)
├── robots.txt
├── requirements.txt           # requests, lxml
├── .github/workflows/crawl.yml
├── scripts/
│   ├── crawl.py               # 사이트별 수집기 + 정규화 + firstSeen 병합
│   ├── validate_data.py       # 데이터 스키마·품질 검증
│   ├── build_sites.py         # sites.json 생성 (블로그 파싱 결과 + 보강 목록)
│   ├── probe_sites.py         # (개발용) 사이트 HTTP 상태 일괄 점검
│   └── dev_preview.py         # (개발용) 원격 브라우저 미리보기용 페이로드
├── docs/
│   └── reviewtiful-analysis.md  # 리뷰티풀 UI·기능 분석
├── raw/                       # build_sites.py 입력(블로그 파싱 JSON, HTTP 점검 JSON)만 포함
└── screenshots/               # PC/모바일 화면 확인 스크린샷 (bletter-*.png, 2026-12-22)
```

---

## 4. 수집 현황 (2026-12-23 01:03 실행 결과 · 8,430건)

| 사이트 | key | 수집 방식 | 수집 건수 | 포인트/원고료 | 비고 |
| --- | --- | --- | ---: | --- | --- |
| 포포몬 | `popomon` | 공개 JSON API `/api_p/campaign/fetch_getcampaignlist` (방문·배송·기자단·구매평 4종, 12건씩) | 4,406 | 원고료 최대 180,000P | robots: `/campaign` 페이지 금지·`/api_p` 허용. 원고료 230건 + 제공가치 |
| 스타일씨 | `stylec` | 공개 API `api2.stylec.co.kr:6439/v1/trial?count=50` | 1,199 | 최대 279,000P (추가지급 +110,000C) | 비표준 포트(6439) — GitHub Actions 러너에서 수집 |
| 디너의여왕 | `dinnerqueen` | SSR 목록 + `/taste/taste_list` (JSON 안 HTML) | 720 | ~50,000P | 지역·릴스/클립·신청/모집 포함 |
| 아싸뷰 | `assaview` | 공개 JSON `campaign_list.php?json=list` | 427 | ~153,800P | `cp_is_open=true`만 |
| 태그바이 | `tagby` | 공개 JSON API 목록(`tagby.io/api/tagby/campaign/list/biz`, `X-Api-Version: v2`) + 상세(`/api/sync/campaign/info/public/`) | 386 | 현금 리워드 ~450,000P | 로그인 없음. 자체 캠페인만(외부 연동 `is_external` 제외), 상시 포함 |
| 리뷰노트 | `reviewnote` | 공개 JSON API `/api/v2/campaigns?page=N&channel=…` | 372 | 0~130,000P | 채널 8종 순회, `status=SELECT`만 |
| 링블 | `ringble` | Next.js SSR 카테고리 5종(`832/829/1048/834/1015`) | 263 | ~200,000P | 2026-12-23 인스타 카테고리(1015) 추가 |
| 위뷰 (WE:U) | `weu` | SSR 카드 파싱(`weu.kr/ko-kr/campaignlist?page=N`, 누적 렌더링) | 130 | 0P (일부 +10,000P) | 방문형 추첨 위주, 원고료 기자단 2건 |
| 브랜더진 | `brandazine` | SSR 목록 + 상세 | 96 | ~500,000원 | 협업비·채널·마감일 |
| 블로그랩 | `bloglab` | 공개 JSON `campaign_list.php?json=list` | 56 | ~50,000P | 상시모집 포함 |
| 똑똑리워드 | `ddok` | 공개 JSON API `/api/campaigns` (커서 페이지네이션) | 88 | 최대 70,000원 | 똑똑체험단(ddok.co.kr)=똑똑리워드(ddok.it). 모집중만, 원고료 18건 |
| 위리뷰 | `wereview` | 공개 검색 API `POST wereview.fun/api/campaign/search` (`campaignStatus=APPLY`) | 37 | ~149,000원 | 릴스·숏폼 원고료 캠페인, 매장 주소 포함 |
| 레뷰 | `revu` | 공개 기획전 API 5종(`api.weble.net/v1/campaigns/{deadline,high-selection,premier,trending,upcoming}`) | 21 | 레뷰 포인트 ~70,000P | 전체 목록 `/v1/campaigns`는 401(로그인) — 공개 5종만 |
| 모두모여체험단 | `modootogether` | 공개 JSON `campaign_list.php?json=list` | 29 | ~18,650P | 모집중만 추림 |
| 미블 | `mrblog` | 홈 카드만(목록·상세는 로그인 필요) | 27 | 미표기 | **부분 수집** |
| 인포크딜(릴스타) | `inpock` | Next.js `__NEXT_DATA__` | 17 | 20~30만원 | 릴스 유료 캠페인 |
| 리뷰어스 | `reviewus` | 공개 JSON `review_campaign_list.php?json=list&page=N` | 11 | 0P | 스크롤 AJAX와 동일 엔드포인트 |
| 인링크 | `inlink` | `/campaigns` Next.js SSR 첫 페이지(30건) | 30 | 최대 44,800P | robots가 `/api/` 금지 — 페이지네이션 미사용(부분 수집) |
| 리뷰웨이브 | `reviewwave` | 공개 JSON `campaign_list.php?json=list` | 48 | 0P | 응답 0건(사이트 목록 변화, 오류 아님) |
| **온다코리아 (ONDA)** | `ondakr` | SSR 목록(`/c/visit`) + 상세(`/c/campaign/{id}`) | 14 | 제공형 (방문 체험) | pmark가 `샤오홍슈`인 카드만. robots: `/c/visit`·`/c/campaign/` Allow, `/api/` Disallow |
| **피클리 (Pickly)** | `pickly` | 홈 HTML 카드 집합 − `/naverblog` 링크 집합 | 47 | 제공형 (최대 N원 상당) | robots가 `/api/` Disallow → API 호출 없음. 홈−블로그 = 샤오홍슈 캠페인 |
| **Infly Korea** | `infly` | SSR 목록 + 상세 (영문) | 5 | 제공형 · 1건 원고료 제안 가능 | Xiaohongshu 채널 포함 캠페인만. 영문 → 한국어 규칙 라벨 |
| **Soo House** | `soohouse` | 공개 랜딩 + 캠페인 상세 (영문) | 1 | 원고료 확정 (포인트) | Xiaohongshu 허용 캠페인만 |
| **합계** | | | **8,430** | | 23개 사이트 수집 |

- 마감 지난 캠페인은 크롤러·프론트 양쪽에서 자동 제외합니다.
- 채널 분포: 블로그 4,800 · 릴스 1,042 · 인스타그램 1,000 · 구매평 717 · 클립 633 · 유튜브 188 · 샤오홍슈 105 · 틱톡 67 (화면 표기: 인스타 릴스 · 블로그 · 인스타 피드 · 네이버 클립 · 유튜브 · 틱톡 · 샤오홍슈)
- 카테고리 분포: 맛집·카페 3,733 · 기타 1,785 · 헤어·뷰티샵 676 · 뷰티 643 · 라이프·가전 612 · 패션 338 · 숙박·여행 322 · 건강·운동 321
- 수익 배지(`rewardKind`): 제공형 6,402 · 원고료 확정 2,027 · 원고료 제안 가능 1
- 샤오홍슈 라이브 105건 (온다코리아 14 + 피클리 47 + Infly 5 + Soo House 1 + 포포몬 38)

### 수집하지 않은/못한 곳 (정직하게)

- **오늘룩(`oneulook.com`)**: Next.js(앱 라우터) 웹은 브랜드 소개·지원 안내만 있고 크리에이터 캠페인 목록은 앱 전용 — 공개 목록 API 없음(HTML·JS 청크 확인, `api20.nmodelin.com`은 광고주 문의 `/business/contact`만 사용). 로그인 없이 수집 불가
- **포포몬(`popomon.com`)**: robots.txt가 `/campaign`·`/campaignDetail` 페이지를 막고 있어 페이지가 아니라 공개 목록 API(`/api_p/campaign/fetch_getcampaignlist`, 허용 경로)만 사용
- **인링크(`inlink.to`)**: robots.txt가 `/api/`를 막고 있어 `/campaigns` SSR 첫 페이지(30건)만 수집 — 페이지네이션 API 미사용(부분 수집)
- **인품사(`inpumsa.co.kr`)**: 공개 JSON(`/campaign/search_list.json`, HTTP 201, 전체 663건) 조회는 되지만 2026-12-23 기준 모집 중 0건(최신 마감 12-14)이고 원고료 필드 없음(pumPoint 0)이라 미추가
- **레뷰 전체 목록**: `/v1/campaigns`는 401(로그인 필요) — 공개 기획전 API 5종만 수집
- **태그바이 외부 연동 캠페인(`is_external=true`)**: 아싸뷰·포블로그 등 원 사이트와 중복이라 제외(태그바이 자체 캠페인만 수집)
- **robots.txt 존중으로 제외**: 서울오빠(`Disallow: /`), 리뷰플레이스(`/pr` 금지), 체험뷰(`/campaign/` 금지)
- **차단**: 무신사·포블로그(Cloudflare 403), 올리브영(403), 글로우픽(202 빈 응답), 슈퍼투데이(403), 시원뷰(Access blocked)
- **해외 IP 타임아웃**: 강남맛집, 놀러와체험단, 오마이블로그, 리뷰의민족, 잠자리체험단 등
- **SPA/API 조사 필요(차기 후보)**: 티블(Nuxt — 공개 API 미확인), 캐스틱, 리뷰메이커, 인플리, 시딩메이트 등
- **로그인/앱 전용**: 네이버 브랜드커넥트, 슈퍼멤버스(블로거 앱), 레뷰 셀렉트, 화해, 오늘룩 등
- **통합검색 메타 사이트(참고용, 크롤 대상 아님)**: 리뷰티풀(해외 IP 차단), 인플렉서, 모아뷰, 브리터

자세한 182개 사이트별 상태·메모는 **`sites.json`** 참고 (`crawl.supported`, `crawl.method`, `crawl.note`).

---

## 5. 데이터 스키마 (`data/campaigns.json`)

```json
{
  "generatedAt": "2026-12-22T16:29:49+09:00",
  "today": "2026-12-22",
  "total": 2032,
  "sources": [{ "id": "reviewnote", "name": "리뷰노트", "count": 1330, "ok": true, "error": null }],
  "campaigns": [
    {
      "id": "reviewnote-1610844",
      "source": "reviewnote",
      "site": "리뷰노트",
      "title": "주꼬로 율전동본점",
      "url": "https://www.reviewnote.co.kr/campaigns/1610844",
      "image": "https://img.reviewnote.cloud/...",
      "channels": ["릴스"],
      "types": ["방문형"],
      "regions": ["경기"],
      "district": "수원시",
      "reward": 130000,
      "rewardText": "130,000P",
      "offer": "3만원 식사권",
      "applicants": 14,
      "recruit": 1,
      "deadline": "2026-12-31",
      "alwaysOpen": false,
      "firstSeen": "2026-12-21T18:33:25+09:00"
    }
  ]
}
```

- `channels`: 데이터 원본 값은 `블로그` · `인스타그램` · `릴스` · `유튜브` · `틱톡` · `클립` · `샤오홍슈`. 화면 표기는 `app.js`의 `CHANNEL_LABEL`에서 매핑: `인스타그램` → **인스타 피드**, `릴스` → **인스타 릴스**, `클립` → **네이버 클립** (틱톡·블로그·유튜브·샤오홍슈는 그대로)
- `types`: 방문형 · 배송형 · 기자단 · 구매평 · 기타
- `regions`: 17개 시·도 + `재택` + `전국`
- `category`: `뷰티` · `패션` · `맛집·카페` · `헤어·뷰티샵` · `숙박·여행` · `건강·운동` · `라이프·가전` · `기타` — 제목·제공내역·원본 카테고리 힌트의 키워드로 `crawl.py`의 `classify_category()`가 1개 부여 (외부 API·AI 호출 없음)
- `rewardKind`: `원고료 확정`(포인트·현금 리워드 있음) · `원고료 제안 가능` · `제공형`(제품·체험 제공만)
- `lang`: `ko` | `en` — 영문 캠페인(Infly·Soo House)은 `title`을 규칙 기반으로 한국어 요약 라벨로 바꾸고 `titleOriginal`에 원문 제목을 둔다
- `reward`: 숫자(포인트·현금 원·제공 가치). `rewardText`는 표시용 문자열(예: `50,000P`, `200,000원`, `협업비 제안`)
- `rewardUnit`: `reward` 숫자의 의미 — `원`(현금 원고료) · `P`(포인트) · `가치`(제공형의 제품·서비스 금액) · `""`(없음). `crawl.py`의 `reward_unit()`이 `rewardKind`·`rewardText`로 결정한다
- `firstSeen`: 크롤러가 처음 본 시각(이전 데이터와 병합해 유지) → `최신순` 정렬에 사용
- `deadline`: KST 기준 `YYYY-MM-DD`, 미상/상시면 `null` + `alwaysOpen: true`

### 프론트엔드 검색 규칙

- 키워드: 공백으로 나눈 **모든 토큰 AND** (제목·제공내역·사이트·지역·채널·유형·포인트 문자열 대상). 채널은 원본 값과 화면 표기를 함께 색인하므로 `인스타 피드`·`인스타 릴스`·`네이버 클립` 검색어도 통하고, `인스타`로 검색하면 인스타 피드 + 인스타 릴스가 함께 잡힙니다.
- 채널 필터 바: **`전체` · `인스타 피드` · `인스타 릴스` · `네이버 클립` · `틱톡` · `샤오홍슈` · `블로그` · `유튜브`** — 복수 선택 가능(같은 그룹 안 OR), `전체`를 누르면 채널 선택 해제. 카드 태그와 적용 필터 칩에도 같은 표기가 표시됩니다.
- 카테고리 필터(드롭다운): **`뷰티` · `패션` · `맛집·카페` · `헤어·뷰티샵` · `숙박·여행` · `건강·운동` · `라이프·가전` · `기타`**
- 상단 탭: **`협업` · `라운지`** 2개 — `협업` 화면은 진행 중인 모든 캠페인(국내 사이트 15곳 + 온다코리아·피클리 등 샤오홍슈 채널 + 해외)을 한 번에 보여 주고, **채널 필터 `샤오홍슈`**·**지역 필터 `해외`**로 좁힙니다. `가이드`(`guide.html`)는 상단 메뉴에서 빼고 모든 페이지 푸터의 링크로만 둡니다(애드센스 심사용 페이지는 그대로 유지). 옛 `?view=global` 링크는 `협업` 화면에 `샤오홍슈` 채널 필터가 자동 선택된 상태로 열립니다.
- URL 공유: `?q=파우치&ch=샤오홍슈&cat=뷰티&type=방문형&region=서울&site=pickly&sort=popular`
- 정렬: `deadline`(마감임박순, 기본) · `popular`(인기순=신청수+경쟁률 보정) · `latest`(최신순) · `ratio`(경쟁률 낮은순, 신청·모집 없는 건 맨 뒤) · `cash`(**수익 높은순** — 원고료(`원`)와 포인트(`P`)를 1:1 같은 돈으로 합쳐 큰 순, 제공내역 가치(`가치`)·제공형은 맨 뒤. 예전 `sort=reward` 링크도 같은 정렬로 normalize)
- 필터 칩 숫자는 **facet counts**: 자기 그룹의 선택만 빼고 검색어·뷰·다른 필터를 모두 적용한 실제 결과 건수(클릭 결과와 일치, 0건 칩은 흐리게). `원고료 확정만` 빠른 토글(`paid=1`) · 카드 경쟁률 `신청÷모집`(둘 다 양수일 때, `≤3:1` 그린 강조)
- 페이지당 24개, 12개마다 광고 슬롯, 스크롤/버튼으로 더 보기

---

## 6. 광고(수익) 붙이기

`config.js`만 수정하면 됩니다.

```js
adsense: {
  enabled: true,
  client: "ca-pub-1234567890123456",   // AdSense 승인 후 발급
  slots: {
    top: "1111111111",      // 결과 상단 가로 배너
    infeed: "2222222222",   // 카드 12개마다
    sidebar: "3333333333"   // 왼쪽 필터 아래(PC)
  }
}
```

- `enabled: false`(기본)일 때는 `html:not(.ads-on) .ad-slot { display:none }` 으로 광고 슬롯이 완전히 숨겨지고 외부 스크립트를 전혀 불러오지 않습니다(빈 박스·콘솔 에러 없음).
- 승인 후 `client`를 넣으면 `app.js`의 `ensureAdsense()`가 `pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=...` 를 1회 주입하고, 각 슬롯(`top`·`infeed`)에 `<ins class="adsbygoogle">` + `adsbygoogle.push({})` 를 채웁니다.
- 승인 후 저장소 루트에 `ads.txt`도 하나 추가해 두세요(권장, 없어도 광고는 게재됨): `google.com, pub-1234567890123456, DIRECT, f08c47fec0942fa0` — `pub-` 숫자는 `client`의 `ca-`를 뺀 값.
- `sponsor.enabled = true` + `title/text/link` 를 넣으면 상단 슬롯에 **직접 판매한 스폰서 배너**가 표시됩니다(애드센스보다 단가 높음).
- 애드센스는 **도메인 연결 + 방문자/콘텐츠 심사**가 필요합니다. `robots.txt`/개인정보 처리방침 문구는 승인 전에 보완하세요(2026-12-23 AdSense 쿠키·opt-out 문구와 `guide.html` 6편 반영 완료).

---

## 7. 크롤러 실행·확장

```bash
pip install -r requirements.txt
python3 scripts/crawl.py                          # 전체(23곳) → data/campaigns.json (약 4분)
python3 scripts/crawl.py --only reviewnote,ringble
python3 scripts/crawl.py --out data/campaigns.json --workers 5 --verbose
python3 scripts/validate_data.py data/campaigns.json
```

- 요청 매너: 사이트별 순차 요청 + 짧은 sleep(0.05~0.2s), `429`/`5xx` 백오프 재시도(최대 3회), UA·Accept-Language 지정.
- 새 사이트 추가: `scripts/crawl.py`에 `crawl_xxx()` 함수 작성 → `CRAWLERS`/`SITE_META`에 등록 → `sites.json`의 해당 항목 `crawl.supported=true`로 갱신 → `validate_data.py` 통과 확인.
- `build_sites.py`는 `raw/sites_from_blog.json`(블로그 공지 파싱 결과) + `raw/probe_results.json`(HTTP 점검) + 내장 보강/메모로 `sites.json`을 만듭니다. 블로그 공지가 바뀌면 `raw/` 입력을 갱신 후 재실행.

---

## 8. 저작권·운영 원칙

- 원본 글 **전문을 복제하지 않습니다**. 제목, 한 줄 제공내역 요약, 태그(채널/유형/지역), 마감일·인원 같은 사실 정보와 **원본 링크**만 표시합니다(리뷰티풀과 동일한 방식).
- 썸네일은 각 사이트 CDN의 공개 이미지 URL을 그대로 참조합니다(`referrerpolicy="no-referrer"`). 이미지 삭제·변경 시 자동으로 대체 이미지로 표시됩니다.
- 각 사이트 **robots.txt를 확인**했고, 수집을 금지한 경로·사이트는 제외했습니다(`sites.json`에 기록).
- 삭제·수정 요청이 오면 `sites.json`의 `crawl.supported=false`로 바꾸고 해당 사이트 수집을 끄면 다음 크롤링부터 빠집니다.
- 정보는 변동될 수 있으므로 사이트 하단에 "최종 기준은 원본 사이트" 안내를 표시합니다.

---

## 9. 1단계 검증 기록 (2026-12-21)

| 항목 | 결과 |
| --- | --- |
| 블로그 공지 파싱 | `[공지] 블로그 인스타 체험단·협찬 리스트 171개` (postNo `221986096185`, 2020-06-01) → **171개 전량 파싱** (7개 섹션: 유료/앱전용/패션뷰티/일반/글로벌/휴면/접속불가) |
| 보강 사이트 | 10곳 (레뷰 셀렉트, 인포크딜, 캐스틱, 슈퍼멤버스, 08L, 부산톡톡, 인플렉서, 모아뷰, 브리터, 리뷰티풀) → `sites.json` 총 **181개** |
| HTTP 점검 | 활성+휴면 138개 일괄 점검(200/403/timeout 등) → `raw/probe_results.json` |
| 크롤러 1회 실행 | **3,060건 / 10개 소스 / 1.91MB / 30.4초** → `data/campaigns.json` |
| 스키마 검증 | `scripts/validate_data.py` → **VALID** (중복 id 0, 만료 0, 필수필드 누락 0) |
| UI 동작 확인 | 원격 브라우저에 주입해 확인: 초기 80건 표본 → 카드 24개/2열 모바일, 검색 `파우치`(0건·빈 상태), 채널 `릴스`(14건), 정렬 `포인트 높은순`, URL 동기화, 필터 초기화 — JS 오류 0 |
| 스크린샷 | `screenshots/hub-desktop.png`, `screenshots/hub-mobile-top.png`, `screenshots/hub-mobile-cards.png` |

> 참고: 원격 브라우저는 로컬 파일/`localhost`에 접근할 수 없어, 검증은 앱 로직·CSS·표본 데이터를 그대로 넣은 미리보기로 수행했습니다. 실제 배포 후 `https://…/index.html`에서 동일하게 열립니다.

### 2026-12-22 브레터(Bletter) 개편

| 항목 | 결과 |
| --- | --- |
| 사이트명 | `브랜허브 (BranHub)` → **`브레터 (Bletter) — 크리에이터를 위한 돈 되는 협업·체험단 레터`** (`index.html`, `config.js`, `app.js`, `style.css`, `README.md`, `scripts/dev_preview.py`, `manifest.json`) |
| 태그라인 | 헤더 `돈 되는 협업·체험단 레터` · 타이틀/OG `크리에이터를 위한 돈 되는 협업·체험단 레터` · 히어로 배지 `매일 새벽 도착하는 협업·체험단 레터` |
| 로고·파비콘 | 기존 버터 `B` 마크 제거 → **토스트 빵 + 편지 봉투 + 버터 + 하트 봉인** 커스텀 SVG. 헤더 34px(모바일 30px) 인라인 SVG, 파비콘 `icons/bletter-icon.svg`·`icon-192.png` |
| PWA | `manifest.json`(name `브레터 (Bletter) — …`, short_name `브레터`, standalone, `#FFFDF2`/`#FFD84D`) + `icons/icon-192/512/maskable-512/apple-touch-icon.png` + `theme-color`·`apple-mobile-web-app-*`·`application-name` 메타 + manifest/apple-touch-icon 링크 |
| 데이터 갱신 | `scripts/crawl.py` 재실행 → **2,032건 / 2026-12-22 16:29 KST** → `scripts/validate_data.py` **VALID** (중복 id 0, 만료 0, 필수필드 누락 0). 이전 데이터 백업: `work/campaigns-backup-2026-12-21.json` |
| 검증 | 원격 브라우저(미리보기 페이로드 주입)에서 JS 오류 **0건**. 검색·채널 필터(릴스 17건/54건)·정렬(포인트 높은순)·URL 동기화·전체 초기화 정상. PC 1920×945 / 모바일 392×945(2열 그리드) → `screenshots/bletter-desktop.png`, `bletter-mobile-top.png`, `bletter-mobile-cards.png` |
| 유지 사항 | 크림 배경·둥근 카드(`24px`)·pill 버튼·검색/필터/정렬/AdSense 슬롯 구조·URL 공유 동일 |

### 2026-12-22 (2) 브레터 디자인 리뉴얼 — 세련·힙한 에디토리얼 (레퍼런스: 레뷰 + 브랜더진 + 리뷰티풀)

| 항목 | 결과 |
| --- | --- |
| 새 로고 | 토스트+봉투+하트 클립아트 제거 → **버터 타일(`#FFE875→#F5BE3B`) + 지오메트릭 편지 봉투 + 왁스 씰 도트 + 4점 스파크** 심볼. 헤더 38px, `icons/bletter-mark.svg`·`bletter-icon.svg`·`icon-maskable.svg`, PNG 4종 재생성(192/512/maskable-512/apple-touch-180) |
| 타이포 | `Jua` 제거 → **Pretendard Variable**(한글) + **Space Grotesk**(`Bletter` 워드마크·숫자). 헤더 `Bletter` + `브레터` 태그 |
| 컬러 | `#FFFDF2`·`#FFE875`·`#F7C948`·`#221D1A` 중심, 코랄 `#FF5B35`(오늘 마감) 포인트. 다크 에스프레소 푸터·상단 스트립 |
| 상단 검색·필터 | 리뷰티풀식 **큼직한 통합 검색창**(인기 키워드 칩) + 스티키 **필터 바**: 채널 원클릭 칩 + `유형`·`지역`·`사이트` 드롭다운 패널 + `초기화` + 정렬. 모바일은 드롭다운이 전체 폭 패널로 펼쳐짐 |
| 캠페인 카드 | 브랜더진식 **썸네일 중심 에디토리얼 카드**: 1:1(데스크톱)·4:5(모바일) 이미지, 좌상단 `D-day` + 사이트 칩, 하단 절제된 브랜드명 · 제목 2줄 · 제공내역 1줄 · **보상금 하이라이트** · 채널·유형 태그 · 지역 |
| 검증 | 원격 브라우저 미리보기 **JS 오류 0건**. 채널/유형 필터·검색(`릴스` 17건)·URL 동기화·초기화·드롭다운 동작 확인 → `screenshots/bletter-desktop.png`(1920×945), `screenshots/bletter-mobile-top.png`(392×945) |

### 2026-12-22 (3) 자동 갱신 하루 4회 + 채널 필터 세분화

| 항목 | 결과 |
| --- | --- |
| 갱신 주기 | `.github/workflows/crawl.yml` cron `"30 18 * * *"`(매일 03:30 KST) → **`"30 15,21,3,9 * * *"`** = KST **00:30 · 06:30 · 12:30 · 18:30**(6시간마다). 커밋 메시지에 KST 시각 포함 |
| 채널 칩 | `전체` · `인스타 피드` · `인스타 릴스` · `네이버 클립` · `틱톡` · `블로그` · `유튜브` (값은 기존 원본 `인스타그램`·`릴스`·`클립`, 화면만 직관적 이름으로 매핑 — 재크롤링 없이 2,032건 그대로) |
| 복수 선택 | 같은 그룹 안 OR(예: 인스타 피드 + 인스타 릴스 = 인스타 전부), `전체` 누르면 해제 |
| 검색 연동 | `인스타 피드`·`인스타 릴스`·`네이버 클립` 검색어 지원, `인스타` 검색 시 피드+릴스 전체 |
| 데이터 보정 | `crawl.py`의 `cp_media_threads → 클립` 오매핑 제거(LP 스레드 캠페인이 네이버 클립으로 분류되던 문제, 기존 데이터 1건 `bloglab-1794988123`의 `클립` 값 제거 → 클립 124→123) |
| 검증 | `validate_data.py` **VALID** · 미리보기 페이로드(36건 표본, 채널별 3건 이상 보장) 원격 브라우저에서 실제 클릭 검증: 인스타 피드 5 · 인스타 릴스 8 · 인스타 피드+릴스 13 · 네이버 클립 4 · 틱톡 3 · 블로그 11 · 유튜브 4 · 전체 36, 검색 `인스타 릴스` 8건, URL 별칭(`?ch=인스타 릴스`) 정규화 확인, JS 오류 0 |
| 스크린샷 | `screenshots/bletter-desktop.png` 최신화(1920×945) |

### 2026-12-22 (4) GitHub Pages 공개 배포(오픈)

| 항목 | 결과 |
| --- | --- |
| 저장소 | **https://github.com/yexnax/bletter** (public, `main`) — 🐻님이 GitHub 연결 후 저장소 생성 |
| 공개 URL | **https://han.yexna.kr/bletter/** (실접속 200) · `https://yexnax.github.io/bletter/` → 301 리다이렉트(`yexnax.github.io`의 커스텀 도메인 `han.yexna.kr` 적용) |
| 배포 방식 | Settings → Pages → Source `GitHub Actions` · `.github/workflows/bletter.yml` (crawl → commit → deploy, `deploy`는 `ref: main` 체크아웃) |
| 라이브 검증 | 브레터 화면·**2,032건**(16:29 데이터) 로드 · JS 오류 0건 · `인스타 릴스` 910 / `+틱톡` 914 / `전체` 2,032 / 검색 `파우치` 4건 · 스크린샷 `screenshots/live-desktop-2026-12-22.png` |
| 자동 크롤 1회 검증 | `workflow_dispatch` 실행 성공: 크롤→검증→`github-actions[bot]` 커밋 `chore: update campaigns 2026-12-22 17:23 KST` → **2,103건**(리뷰웨이브 63 복구·브랜더진 99·아싸뷰 447) |
| 후속 반영 | README·스크린샷 커밋 push(crawl.yml push 배포)로 **17:23 크롤 데이터 2,103건**이 라이브에 반영됨(2026-12-22 17:46 확인, JS 오류 0건, 스크린샷 `screenshots/live-desktop-2103-2026-12-22.png`) |
| 참고 | Pickle GitHub 앱 토큰엔 `workflows`·`pages`·관리 권한이 없어 저장소 생성·Pages 설정·워크플로 파일 작성은 🐻님이 웹에서 1회씩 수행 |

### 2026-12-22 (5) 3~4열 그리드 + 태그바이·위뷰·위리뷰·리뷰어스·레뷰 추가 + 지역 추출 강화

| 항목 | 결과 |
| --- | --- |
| 그리드 | PC·태블릿 **4열** 유지(1180px·980px 3열 브레이크포인트 제거) · 모바일(≤720px, 360~430px 포함) **3열** `repeat(3, minmax(0, 1fr))` — 380px 이하 1열 전환 제거. 모바일 카드는 썸네일 1:1·패딩 7px·제목 11.5px·배지 8.5px 등 컴팩트하게 다듬어 넘침 없음 |
| 신규 수집기 | 태그바이(`tagby`, 422건) · 위뷰(`weu`, 139건) · 위리뷰(`wereview`, 40건) · 레뷰(`revu`, 36건) · 리뷰어스(`reviewus`, 12건) → 15개 소스 **2,696건** (`validate_data.py` VALID) |
| 오늘룩 | 웹은 브랜드 소개·지원 안내만, 크리에이터 캠페인 목록은 앱 전용(공개 목록 API 없음) — 불가 사유로 기록 |
| 추가 점검 | 스타일씨 — 공개 API(`api2.stylec.co.kr:6439/v1/trial`)가 비표준 포트(6439)라 환경에서 연결 거부 · 인품사 — 공개 JSON 663건 조회되나 모집 중 0건 |
| 지역 추출 | `extract_regions()` — 괄호 안 시·도/시·군 표기 + 문장 전체에서 시·도·시군구·권역(강남·홍대·성수·해운대·송도 등) 추출. 단어 경계·오탐 가드 적용, 배송형은 제목 위주·없으면 `재택`. 방문형+인스타/릴스 캠페인 지역 보유율 **1,047/1,060건** |
| 지역 표시 | `지역▾` 필터(서울 623·경기 399·부산 121·인천 95…)와 카드 하단 지역 태그(`서울 · 강남` 등 `district` 포함)에 반영 |
| 스크린샷·검증 | 라이브(`han.yexna.kr/bletter`) 실측 — PC 1920px 4열 · 모바일 392px 3열(360·375·390·412·430·720px 모두 3열, 721px부터 4열), 카드 내부 넘침 0·가로 스크롤 0·JS 오류 0 → `screenshots/bletter-desktop.png`(1920×945), `bletter-mobile-top.png`·`bletter-mobile-cards.png`(392×945) |

### 2026-12-22 (6) 커스텀 도메인 `bletter.kr` 연결

| 항목 | 결과 |
| --- | --- |
| 도메인 | **bletter.kr** 1년 등록 (아이티이지, 아르스, 10,670원, 2026-12-22 22:41:44 입금완료) |
| DNS (아이티이지 웹 DNS, Serial 2026122211) | 루트 A `185.199.108.153`·`.109.153`·`.110.153`·`.111.153` (+ NS ns1/ns2.ksdom.kr 유지) · `www` CNAME `yexnax.github.io` · 기본 파킹 A `58.239.27.115` 2건 삭제 |
| 저장소 | `CNAME`(`bletter.kr`) 추가 · `index.html`에 `canonical`·`og:url` = `https://bletter.kr/` 추가 |
| 공개 URL | **https://bletter.kr/** |

### 2026-12-22 (7) 돈 의미 분리 · 경쟁률 · facet 필터 숫자 · 모바일 2열

| 항목 | 결과 |
| --- | --- |
| 돈 분리 | `rewardUnit`(`원`/`P`/`가치`) 도입 — 카드에 `원고료 50만 원`(그린) · `포인트 45만 P`(앰버) · `제공 28만 원 상당`(그레이) · `제공형`(중립) 배지로 구분. 정렬 `원고료 높은순`·`포인트 높은순`, 필터 바 `원고료 확정만` 토글 |
| 경쟁률 | `applicants>0 && recruit>0`일 때 `경쟁률 {n}:1` 배지(소수 1자리, 10 이상 정수, ≤3:1 은 그린). 정렬 `경쟁률 낮은순` |
| 필터 숫자 | facet counts 실시간 재계산 — 자기 그룹 선택만 빼고 현재 조건 반영(0건 칩 흐림) |
| 신뢰 정보 | 푸터 `광고·제휴·문의: ad@bletter.kr`, `데이터 기준: … · N시간 M분 전 · 하루 4회 자동 갱신`(30초마다 갱신) |
| 모바일 | ≤640px 카드 **2열**, 필터 바 채널 줄 가로 스크롤＋도구 줄 1줄로 슬림화 |

### 2026-12-22 (8) v4 에스프레소 브라운 로고 · 파비콘 · PWA 아이콘 · OG 이미지

| 항목 | 결과 |
| --- | --- |
| 로고 원본 | `downloads/bletter-v4-espresso.png` — 버터 옐로 투톤 봉투(`#FFE575`/`#FBF0D0`) + 딥 에스프레소 브라운(`#3B2417`) 아웃라인·`B` |
| 헤더 | `.brand-mark` 인라인 SVG → `icons/bletter-mark.png`(바깥 크림 배경 투명 제거·정사각 크롭, 360×249)로 교체. 데스크톱 46×32px·모바일 40×28px, `object-fit: contain` + 은은한 drop-shadow |
| 파비콘 | `icons/favicon-16.png`·`favicon-32.png`·`favicon-48.png`·`favicon.png`(64) 신규 + 루트 `favicon.ico`(16·32·48 멀티) — 배경 `#FFF8E1` 정사각, 봉투 86% 크기. `bletter-icon.svg`·`bletter-mark.svg`·`icon-maskable.svg`는 새 로고 PNG를 감싼 SVG 래퍼로 교체 |
| PWA 아이콘 | `icon-192.png`·`icon-512.png`(봉투 80%)·`icon-maskable-512.png`(안전영역 80% 원 안에 들어오도록 62%)·`apple-touch-icon.png`(180) 모두 새 로고로 재생성 |
| 공유 이미지 | `icons/og-bletter.png` 1200×630 신규(크림·버터 라디얼 배경, 왼쪽 로고 타일 + `Bletter`·`브레터`·태그라인·`bletter.kr` pill) → `og:image`·`og:image:width/height/alt`·`twitter:card` 연결 |
| 유지 | `CNAME`, `canonical`/`og:url`, `crawl.yml`, `contactEmail`, `rewardUnit`·경쟁률·필터 재계산·모바일 2열 변경 없음 |

### 2026-12-23 (9) 소개·안내 모달 초심플 리디자인 · 브레터 소개서(about.html) · contactEmail 단일 설정

| 항목 | 결과 |
| --- | --- |
| 설정 단일화 | `config.js`의 `contactEmail` 1곳만 바꾸면 모달·소개서·개인정보처리방침·이용약관의 문의 주소가 전부 교체(`contactSubject` + `window.BletterContact.apply()`). 현재 값은 `ad@bletter.kr` (2026-12-23 교체 — `xxyena@gmail.com` 포워딩 수신 확인) |
| 소개·안내 모달 | 긴 설명 제거 → 화이트 카드(`440px`): `BLETTER` 워드마크 + 1줄 소개 + 검정 `이메일로 문의하기` + 아웃라인 `브레터 소개서 보기 →`(about.html) + 이메일 주소·복사 버튼 + 얇은 푸터(`개인정보처리방침 · 이용약관`) |
| 브레터 소개서 (`about.html`) | 브랜더진 구조·연출만 차용(문구·이미지 복제 없음) → ① 굵은 Hero+검정 이메일 버튼 ② 넘버링 3단 메뉴 `01 캠페인 모아보기(Archive)`·`02 스폰서·상단 노출(Sponsor)`·`03 제휴·직접 협업(Direct)` ③ 실제 데이터 핵심 숫자 4칸(`8,423` 수집 캠페인 · `2,026` 원고료 확정 · `포포몬 4,406` · `스타일씨 1,199` (메인 국내 협업 기본 화면과 같은 기준), `campaigns.json` 실시간 집계, 실패 시 안전 기본값) + `23개 소스 자동 수집 · 하루 4회 자동 갱신` ④ FAQ 아코디언 4문항 ⑤ 차콜 Closing CTA(이메일 문의·복사) |
| 정직성 | 가짜 제휴·고객사·단가 없음 — 모든 금액은 `문의 후 맞춤 제안`, 수치는 `campaigns.json` 실제 집계만 사용 |
| 검증 | 로컬 1280·390px 가로 오버플로 0, 콘솔 오류 0, `contactEmail` 교체 테스트로 4개 페이지 일괄 반영 확인, `sitemap.xml`에 `about.html` 추가, `style.css`·`app.js`·`config.js` 캐시 쿼리 `v=20261223-mono4` |
| 유지 | 시안 2번 레이아웃(슬림 헤더·즉시 그리드·₩ 금액·배지)은 그대로 |

### 2026-12-23 (10) 라운지 실제 오픈 — Supabase Auth 회원가입·로그인 · 오늘의 레터 열기 · 게시판 · 브레터 포인트(P)

| 항목 | 결과 |
| --- | --- |
| 백엔드 | Supabase 무료 플랜 프로젝트 `bletter`(`jpszwbjqcrklxsxahniy`, 서울 리전) — 공개 `url` + `publishableKey`만 `config.js`의 `supabase`에 추가(비밀키 없음). `oauth: { google: false, kakao: false }`는 공급자 연결 후 `true`만 바꾸면 즉시 동작 |
| Confirm email | 무료 기본 SMTP가 **프로젝트 전체 시간당 2통**이라 가입 확인 메일이 `429 over_email_send_rate_limit`로 막힘(실측) → **Supabase → Authentication → Providers → Email → Confirm email OFF**로 전환(가입 즉시 로그인·1,000P 적립). 커스텀 SMTP(Resend·Brevo) 또는 OAuth 연결 시 다시 켜면 됨 |
| 전 페이지 인증 칩 | `auth.js`가 모든 페이지 `.header-nav` 끝에 `로그인` / `닉네임 · 1,000P` 칩 부착. 모바일(≤720px)은 닉네임 숨김(포인트만) + 헤더 간격 7px로 **360/390px 한 줄 유지** |
| 로그인·회원가입 모달 | 이메일 직접 가입/로그인(닉네임 2~20자 · 비밀번호 6자+ · 선택 초대 코드 `apply_referral`), 오류 한국어 안내. Google·카카오 버튼은 `oauth=false` 동안 `연결 준비 중` 배지 + 클릭 시 "곧 연결됩니다. 지금은 이메일로 10초 만에 가입해 주세요!" 안내(깨진 버튼 없음) |
| 내 계정 모달 | 닉네임 변경(`profiles.nickname` UPDATE) · 보유 포인트 · 연속 출석 · 내 초대 코드 · **포인트 내역(`point_ledger` 최근 20건)** · 로그아웃 · 오늘의 레터 바로가기 |
| 오늘의 레터 열기 | 모노크롬/버터옐로 미니멀 봉투(B 씰) — 클릭 → `daily_checkin()` RPC → 적립 P·보너스 표시, 7일 연속 출석 보드(오늘 열었으면 `오늘의 레터를 열었어요 ✓`), 하루 1회 중복 시 "이미 열었어요" 안내 |
| 라운지 게시판 | `lounge_posts` 실제 조회(비로그인 열람 가능, 글쓰기·신고는 로그인 유도) · 탭 `전체 / 동행·촬영 / 교환·쉐어 / 라운지 톡` · 카테고리별 안내(교환·쉐어 확인 필수, 라운지 톡 홍보 금지·차감) · 0건이면 가짜 예시 없이 "아직 등록된 글이 없어요. 첫 번째 글을 남겨 보세요!" |
| 글쓰기 모달 | 제목·본문·지역(선택)·연락 방법(본문에 `[연락 방법]` 줄로 저장) + `동행·촬영` 보상 포인트(에스크로) + `교환·쉐어` 필수 체크박스("계약상 재판매·양도 금지 제품이 아니며, 교환은 당사자 간 책임임을 확인합니다.") — 체크 전 등록 버튼 비활성 + 상태·유지 기간 종료일·확인 메모 + 실시간 수수료/에스크로/등록 후 잔액 표시(`point_rules`에서 로드) |
| 상세·신고·마감 | 내 글: `끌어올리기`(100P `bump_lounge_post`)·`마감하기`(open→closed, 남은 에스크로 자동 반환)·`삭제` (모두 두 번 누르기 확인). 다른 사람 글: `신고` → `report_lounge_post(id, reason)` → 누적 3건이면 자동 숨김 |
| 페이지 구성 | `곧 열립니다` 배너·예시 카드·오픈 알림 메일 신청 제거 → 01 오늘의 레터 열기 · 02 라운지 게시판 · 03 브레터 포인트(P) · 04 리워드샵(준비 중 · 브랜드 입점 문의) 4개 목차 |
| 금지 문구·보존 | `체험단`·`11만`·`소개·안내`·`10P = 1원`·`1원 기준` **0건**, AdSense 메타/스크립트·`ads.txt`·`adsense.enabled:false`·`houseCard` 그대로 |
| 캐시 | 전 페이지 `?v=20261223-auth2`, `sw.js` `bletter-v9`(precache에 `auth.js`·`lounge.js` 추가) |
| E2E 검증 | 라이브 `bletter.kr/lounge.html`에서 실계정 가입 → 즉시 로그인·1,000P → 오늘의 레터 열기(+200P, 연속 1일) → 교환·쉐어 글(-200P, 체크 전 비활성 확인) → 끌어올리기(-100P) → 동행·촬영 보상 400P 에스크로(-400P) → 마감(+400P 반환) → 라운지 톡 글(-300P) → 다른 계정 글 신고(누적 1건) → 내 글 삭제 → 닉네임 변경 → 로그아웃. `window.__APP_ERRORS__` **0건**. 테스트 계정·게시글·원장은 검증 후 DB에서 전부 삭제 |

### 2026-12-23 (11) 문의 이메일 `ad@bletter.kr` 전면 교체

| 항목 | 결과 |
| --- | --- |
| 이메일 교체 | 구 `ye@…` 주소 → `ad@bletter.kr` — `config.js`(`contactEmail`) · `auth.js`(로그인 모달 푸터) · `lounge.html`(리워드샵 입점 문의) · `privacy.html` · `terms.html` · `README.md`. 도메인/URL 참조(`han.yexna.kr`·`yexnax`)는 그대로 |
| 수신 | `ad@bletter.kr` → `xxyena@gmail.com` 포워딩 수신 확인 완료(2026-12-23) |
| 문구 | `guide.html` 소개의 `협업·체험단` → `협업·콜라보` (금지 문구 0건 유지) |
| 보존 | AdSense 메타·스크립트·`ads.txt`·`config.js`(`adsense.enabled:false`, `houseCard`, `supabase`) 그대로 |
| 캐시 | 전 페이지 `?v=20261223-mail1`, `sw.js` `bletter-v13` |

### 2026-12-23 (12) 라운지 개편 — 교환·쉐어 사진 첨부 · 면책 한 줄 · 1:1 채팅 골격 · PWA 푸시

| 항목 | 결과 |
| --- | --- |
| 교환·쉐어 사진 첨부 | 글쓰기 모달 교환·쉐어 탭에 `사진 첨부 (최대 4장)` UI — 파일 선택 즉시 미리보기 썸네일 + 삭제 `×` + 카운트(`0 / 4`) + 선택 시 canvas 리사이즈 **최대 1280px JPEG(품질 0.82)** 압축(`resizeImageToJpeg`). `supabase-config.js` `images:true`일 때만 Storage `lounge-images` 버킷 업로드 + `lounge_images` 테이블 저장, 상세 모달·카드 썸네일 표시 |
| 면책 문구 단순화 | 기존 `계약상 재판매·양도 금지…` 긴 문구 전부 삭제 → 체크박스 한 줄 **`교환은 당사자 간 책임임을 확인합니다.`** 로 통일 (쓰기 모달·탭 안내·상세 확인 박스·오류 메시지) |
| 1:1 채팅 골격 | `1:1 채팅` 진입 버튼: 히어로 · 게시판 헤더 · 플로팅 FAB · 글 상세 모달(다른 사람 글) + 알림(🔔) 버튼. `chat.js` 어댑터가 `chat_rooms`/`chat_messages` Realtime 구독·전송·안읽음·웹 푸시 구독까지 실제 Supabase 코드로 구현. `supabase-config.js`가 `enabled:false`인 동안에는 가짜 대화 없이 모든 버튼이 **`실시간 채팅 · 알림 오픈 준비 중이에요`** 토스트만 표시 |
| contactMethod 기준 | 글쓰기 `연락 방법` = `chat(브레터 1:1 채팅)` · `instagram` · `openchat` · `email` · `other` 선택 + 연락처 입력 → 본문 `[연락 방법] 라벨 · 값` 으로 저장(기존 DB와 호환). `chat`은 채팅 활성화 전까지 `(오픈 준비 중)` 비활성. 상세 모달은 선택한 방법을 뱃지로 표시하고 `1:1 채팅` 버튼을 함께 제공 |
| `supabase/schema.sql` | 무료 플랜 전체 스키마: `profiles` · `point_rules` · `point_ledger` · `lounge_posts`(+`contact_method`) · `lounge_images`(최대 4장 트리거) · `lounge_reports` · `chat_rooms` · `chat_messages` · `push_subscriptions` + 전 테이블 **RLS** + `storage.buckets` `lounge-images`(공개 읽기·인증 본인 폴더 쓰기) + `supabase_realtime` publication + RPC(`daily_checkin`·`apply_referral`·`bump_lounge_post`·`report_lounge_post`) |
| PWA 푸시 핸들러 | `sw.js`에 `push`(보낸 사람 제목 · 미리보기 본문 · `roomId`로 채팅방 열기) / `notificationclick`(열린 라운지 탭 포커스 + `OPEN_CHAT` 메시지, 없으면 `lounge.html?chat=<roomId>` 새 창) 추가. 캐시 `bletter-v14`(+1), precache에 `supabase-config.js`·`chat.js` 추가 |
| 보존 | 디자인 2번(화이트 + 버터옐로 5%) · 헤더 4메뉴 · AdSense 메타/스크립트 · `crawl.yml` · `contactEmail`(`ad@bletter.kr`) 그대로 |
| 캐시 | 라운지·전 페이지 `style.css` `?v=20261223-chat1`, `sw.js` `bletter-v14` |

### 2026-12-23 (13) 라운지 3개 메뉴 이름 개편 — A안(`동행·촬영` · `교환·쉐어` · `라운지 톡`)

| 항목 | 결과 |
| --- | --- |
| 메뉴명 확정 | 예나 최종 확정 3개 — ① `협찬 동행·촬영 품앗이` → **`동행·촬영`** ② `협찬템 물물교환` → **`교환·쉐어`** (협찬 제품이 아니어도 자유롭게 교환·나눔하는 톤) ③ `일상 동행·자유 토크` → **`라운지 톡`** |
| 반영 범위 | `lounge.html`(title·description·OG·twitter·히어로·목차·게시판 탭·포인트 안내) · `lounge.js`(카테고리 라벨 `CAT`·게시판 안내·상세 확인 박스·글쓰기 분류 탭·오류 메시지) · `auth.js`(포인트 내역 `동행·촬영 보상`) · `README.md` |
| 보존 | DB enum/key(`lounge_posts.category`: `together`·`swap`·`daily`·`talk`, `daily_talk` 탭 필터) 그대로 · 면책 문구 **`교환은 당사자 간 책임임을 확인합니다.`** 그대로 · 헤더 4메뉴(`국내 협업 · 글로벌 협업 · 라운지 · 가이드`) · AdSense · `crawl.yml` · `contactEmail`(`ad@bletter.kr`) · `supabase-config.js`(`enabled:false`) 그대로 |
| 라운지 톡 하위 구분 | 글쓰기 하위 선택 `일상` / `자유`, 카드 배지 `라운지 톡 · 일상` / `라운지 톡 · 자유` (기존 `daily`·`talk` 키 유지) |
| 캐시 | 전 페이지 `?v=20261223-names1`, `sw.js` `bletter-v15` |

### 2026-12-23 (14) 라운지 동행·촬영 구조화 폼 · 무료 품앗이/포인트 지급 · 지역·정렬·포인트 필터

| 항목 | 결과 |
| --- | --- |
| 보상 규칙 (변경) | `동행·촬영`은 **`무료 품앗이(0P)`** 또는 **`포인트 지급(최소 1,000P)`** 선택 — 글쓰기 모달에 라디오 2종, `포인트 지급` 선택 시에만 `지급 포인트` 입력(`min=1000` · `step=100` · 기본 `1000`) 노출. 빈값·0·음수·1~999P면 제출 차단 + **`동행·촬영은 최소 1,000P 이상 지급해야 등록할 수 있어요.`** / `무료 품앗이`는 0P로 정상 등록. `supabase/schema.sql`은 `lounge_posts_together_reward_rule` CHECK(`category <> 'together' or reward_points = 0 or reward_points >= 1000`, 기존 DB용 `NOT VALID` 마이그레이션) + `lounge_posts_before_insert` 트리거 `lounge_together_min_reward` |
| 구조화 입력 폼 | `지역` 드롭다운 9종(`서울·성수`·`서울·강남`·`서울·홍대·연남`·`서울·명동·을지로`·`서울·기타`·`인천·경기`·`부산·영남`·`대구·충청·호남·제주`·`기타·온라인`) · `상세 장소` · `날짜`(`type=date`) + `시간`(`type=time`) · `요청 내용 · 소요 시간` → 본문 첫 줄 **`[동행정보] 지역: ... | 장소: ... | 일시: YYYY-MM-DD HH:MM | 요청: ...`** 로 저장(새 DB 컬럼 없이 호환), `location` 컬럼에도 지역 저장. 카드·상세 모달은 헤더를 파싱해 구조화 박스로 렌더링(본문에는 헤더 미노출) |
| 포인트 배지 | `1,000P+` 지급 글은 버터옐로 **`💛 포인트 지급 · 1,000P`**(실제 입력값) 배지(카드·상세 모달), `0P` 글은 회색 **`무료 품앗이`** 라벨 |
| 게시판 상단 필터 | `지역` 드롭다운(`전체 지역` + 9개 지역) · `정렬`(`최신순` / `날짜 빠른순` / `포인트 높은순`) · **`포인트 지급만`** 토글 스위치(활성 시 버터옐로 트랙, `1,000P+` 글만 표시). 카드에 `지역 · 날짜 · 시간 · 장소 · 요청` 요약 표시 |
| 보존 | 메뉴명 `동행·촬영` / `교환·쉐어` / `라운지 톡` · `교환·쉐어` 사진 첨부 UI · **`교환은 당사자 간 책임임을 확인합니다.`** 한 줄 · 헤더 4메뉴 · AdSense · `crawl.yml` · `contactEmail`(`ad@bletter.kr`) · `supabase-config.js`(`enabled:false`) 그대로 |
| 캐시 | 전 페이지 `?v=20261223-together1`, `sw.js` `bletter-v16` |

### 2026-12-23 (15) 오늘의 레터 열기 보상 100~300P 조정 — 100P 중심 가중치 90/8/2%

| 항목 | 결과 |
| --- | --- |
| 보상 범위 | 기존 `100~500P` 균등 추첨 → **`100~300P`** 가중 추첨. `daily_min` 100 · `daily_max` 300 |
| 가중치 (`daily_checkin()`) | **`100P` 90% · `200P` 8% · `300P` 2%** — `point_rules`의 `daily_weight_100/200/300`(90/8/2)을 읽어 `random()` 롤로 추첨, 합이 0이면 `daily_min~daily_max` 균등 추첨으로 폴백, 결과는 `daily_min~daily_max`로 클램프. 7일 연속 보너스 `+1,000P`는 그대로 |
| `point_rules` 시드 | `daily_max` 500→300 · `daily_weight_100` 90 · `daily_weight_200` 8 · `daily_weight_300` 2 추가. 기존 DB용 `12-1-m` upsert 마이그레이션 포함(SQL Editor에서 12-1 블록 1회 실행, LIVE `note` 열 유무 자동 대응) |
| 화면 문구 | `lounge.html` 3곳(`about-sec-lead`·`letterDesc`·목차) · `lounge.js` 3곳(`refreshLetterUI`·`openDaily` 로그인 안내) `100~500P` → **`100~300P`**, `lounge.js` `rules.daily_max` 300. `100~500P` 잔존 0건 |
| 보존 | 7일 연속 보너스 `1,000P` · `동행·촬영` / `교환·쉐어` / `라운지 톡` 메뉴·기능·수수료(200/300/300/100P) · 헤더 4메뉴 · AdSense · `crawl.yml` · `contactEmail`(`ad@bletter.kr`) · `supabase-config.js`(`enabled:false`) 그대로 |
| 캐시 | 전 페이지 `?v=20261223-letter1`, `sw.js` `bletter-v17` |

### 2026-12-23 (16) 라운지 초반 활성화 — 글쓰기 수수료 전 카테고리 10P 통일 · 동행·촬영 보상 0P부터 자유 설정

| 항목 | 결과 |
| --- | --- |
| 글쓰기 수수료 10P 통일 | `동행·촬영` · `교환·쉐어` · `라운지 톡(일상/자유)` 글 작성 수수료를 전부 **`10P`**로 통일. `lounge.js` `rules.fee_post_*` 기본값 10 + `FEE_KEYS`는 `point_rules` 구값을 무시하고 10P 고정, `lounge.html` `data-rule` 4곳도 10P 표시. **`끌어올리기 100P` · 오늘의 레터 100~300P(90/8/2%) · 7일 연속 보너스 1,000P는 그대로** |
| 동행·촬영 보상 0P부터 자유 | 기존 `0P 또는 1,000P 이상` 제약 해제 → **`0P` 이상 자유 입력**. 글쓰기 모달 라디오 **`포인트 지급 (원하는 만큼 자유 설정)`** / **`무료 품앗이 (0P)`**, 지급 포인트 입력 `min="0"` · `max="100000"` · `step="100"`(권장) · 기본값 `0`. 안내 `빨리 구하고 싶으면 포인트를 올려 보세요! 0P면 무료 품앗이로 표시돼요.` · 오류 `지급 포인트는 0P부터 100,000P까지 숫자로 입력해 주세요.` |
| 배지·필터 유지 | **`0P` → 회색 `무료 품앗이` 라벨**, **`1P` 이상 → 버터옐로 `💛 포인트 지급 · {N}P` 배지**(카드·상세 모달) + 게시판 상단 **`포인트 지급만` 토글**에 노출(`reward_points >= 1`) |
| `supabase/schema.sql` | `point_rules` 시드 `fee_post_together/swap/daily/talk` = **10** · `lounge_posts_together_reward_rule` CHECK **`category <> 'together' or reward_points >= 0`** · 트리거 `lounge_posts_before_insert` 수수료 폴백 10P · `lounge_together_min_reward` 제거(음수만 `lounge_together_reward_negative`) · 기존 DB용 **`12-5` 마이그레이션 블록**(point_rules upsert + `DROP CONSTRAINT IF EXISTS` 후 `reward_points >= 0` 재생성 + 트리거 함수 재정의, SQL Editor 1회 실행) |
| 보존 | 메뉴명 `동행·촬영` / `교환·쉐어` / `라운지 톡` · `교환·쉐어` 사진 첨부 + `교환은 당사자 간 책임임을 확인합니다.` · `동행·촬영` 구조화 폼 + 지역·날짜·포인트 토글 필터 · 헤더 4메뉴 · AdSense · `crawl.yml` · `contactEmail`(`ad@bletter.kr`) · `supabase-config.js`(`enabled:false`) 그대로 |
| 캐시 | 전 페이지 `?v=20261223-fee10p1`, `sw.js` `bletter-v18` |
| ⚠ LIVE DB | `point_rules` 라이브 조회값이 아직 구값(`fee_post_together 0` · `swap 200` · `daily 300` · `talk 300`) — Supabase 로그인/토큰이 없어 SQL Editor 실행 불가. 예나가 `schema.sql` **`12-5` 블록**을 1회 실행하면 DB 트리거도 10P·0P 이상 자유로 바뀜 |

### 2026-12-24 (1) 1:1 채팅 탭 분리(`라운지` | `협업 제안`) · 브랜드 협업 제안 받기 ON/OFF 프로필

| 항목 | 결과 |
| --- | --- |
| 1:1 채팅 2탭 | 채팅 드로어 상단에 `라운지` | `협업 제안` 2개 탭(role=tab) + 탭별 안 읽은 메시지 빨간 점 배지(숫자). `chat_rooms.room_type`으로 목록·배지를 필터링(`brand_proposal` 외 값은 `라운지`로 표시) |
| 협업 제안 빈 상태 | `아직 받은 브랜드 협업 제안이 없어요` + `계정 설정에서 '브랜드 협업 제안 받기'를 켜 두면 제안이 여기로 따로 도착해요.` + `계정 설정에서 켜기` 버튼(계정 모달의 해당 섹션으로 바로 이동) |
| 계정 모달 프로필 | `브랜드 협업 제안 받기` 토글(ON/OFF · 누르는 즉시 저장) + ON일 때만 펼치는 선택 입력 — 주력 카테고리(뷰티/패션/푸드/라이프/테크/여행) · 활동 가능 지역(서울/경기/인천/전국/온라인) · 대표 포트폴리오 링크 최대 2개(`https://...`) · 희망 원고료 구간(협의/10만 원 이하/10~30만 원/30~50만 원/50만 원 이상) |
| 안심 문구 | `실명·전화번호·이메일은 절대 공개되지 않으며, 제안을 수락했을 때만 1:1 대화방이 열려요.` 항상 표시 |
| `supabase` | `chat_rooms.room_type` CHECK에 `brand_proposal` 추가(additive · 기존 값 유지) + `creator_brand_profiles`(RLS 본인만 SELECT/INSERT/UPDATE · anon 권한 전부 회수 · 실명·전화·이메일 컬럼 없음). `supabase/migrations/2026-12-24_chat_tabs_and_creator_brand_profiles.sql` · `schema.sql` 15번 섹션 |
| i18n | 4개국어(KO·EN·中文·日本語) 사전에 새 탭·계정 섹션 문구 추가 |
| 캐시 | 전 페이지 `?v=20261224-chattabs1`, `sw.js` `bletter-v34` |

### 2026-12-24 (2) 출석 10~30P · 7일 보너스 100P · 중복 1:1 채팅 버튼 정리 · 포인트 내역 오류 수정 · 비로그인 지원 3회 제한

| 항목 | 결과 |
| --- | --- |
| 오늘의 레터 보상 | 일일 출석 `100~300P` → **`10~30P`**(`10P` 90% · `20P` 8% · `30P` 2%), 7일 연속 출석 보너스 `1,000P` → **`100P`**. 가입·추천인 `1,000P`, 글쓰기 `10P`는 그대로 |
| DB (`Supabase`) | `point_rules`: `daily_min 10` · `daily_max 30` · `daily_weight_10/20/30`(90/8/2 신규 키, 구 `daily_weight_100/200/300` 삭제) · `streak_bonus 100`. `daily_checkin()` 재정의 → 100k회 시뮬레이션 `90.06 / 8.04 / 1.91%`. `supabase/migrations/2026-12-24_daily_checkin_10_30p_streak_100p.sql` + `schema.sql` 동기화 |
| 포인트 내역 오류 수정 | 7일 보너스 지급 시 `daily_checkin` 원장 행이 보너스를 함께 포함해 `point_ledger` 합이 실제 잔액보다 100P 크게 남던 문제 수정 — 출석 적립(`v_points`)과 보너스(`v_bonus`)를 각각 정확한 `balance_after`로 별도 기록. 계정 모달 내역을 `created_at` → `id` 내림차순 정렬, 원장 사유·메모 4개국어 라벨 + `· 잔액` 패턴 번역 추가, `daily_checkin·streak_bonus·post_fee·reward_escrow·reward_refund·post_bump·referral_bonus·signup_bonus` 라벨 누락 없음 |
| 중복 채팅 진입 버튼 정리 | 히어로 `#heroChatBtn` · 게시판 `#boardChatBtn` · 플로팅 `#chatFab` · 계정 모달 `#accountChatBtn` 제거(+ 관련 JS/CSS). 유지: 헤더 우측 말풍선 `.header-chat-btn`(+안 읽은 배지) 1개, 글 상세의 `💬 1:1 채팅하기`(`#detailChatBtn`, 작성자와 새 대화) |
| 비로그인 지원 3회 제한 | `localStorage` `bletter_guest_applied_ids`에 서로 다른 캠페인 ID를 3개까지 기록해 통과, 4번째 새 캠페인 클릭부터 `openAuthModal` 로그인/가입 모달(가입 1,000P · 친구 초대 코드 양쪽 1,000P 안내, 4개국어). 같은 캠페인 재클릭은 횟수 미증가, 로그인 회원은 무제한 |
| 캐시 | 전 페이지 `?v=20261224-checkin1`, `sw.js` `bletter-v35` |

### 2026-12-24 (3) 포인트 내역 — 관리자 계정에 다른 회원 원장이 섞여 보이던 문제 수정

| 항목 | 결과 |
| --- | --- |
| 원인 | 관리자 계정(`ad@bletter.kr`, `role='admin'`)에만 적용되는 RLS `point_ledger_select_own_or_admin`(`user_id = auth.uid() OR is_admin()`)이 전 회원 원장을 허용하는데, `auth.js loadLedger()`가 `user_id` 필터 없이 `point_ledger`를 조회 → `ad@bletter.kr`의 '포인트 내역'에 두 계정(`ad@bletter.kr`·`ye@yexna.kr`)의 원장 7행이 섞여 `가입 웰컴 포인트` 2회·`잔액 1,400P→1,000P`처럼 보였다. 두 `가입 웰컴 포인트`는 각 계정(15:44 가입 / 17:22 초대 코드로 가입)에 정상 지급된 1,000P이고, 실제 잔액·원장 합은 그대로다(브레터 2,500P = 1,000+400+1,000+100, 예나 2,100P = 1,000+1,000+100). |
| 수정 | `auth.js loadLedger()`에 `.eq("user_id", state.user.id)` 추가 — 어떤 role이든 '내 포인트 내역'은 항상 본인 원장만 |
| DB 제약 | `point_ledger_signup_bonus_once_idx` (가입 웰컴 보너스 계정당 1회 unique partial index) · `point_ledger_referral_bonus_once_idx` (같은 상대 초대 보상 계정당 1회) · `ref_type`/`ref_id` 컬럼 `add column if not exists` — `supabase/migrations/2026-12-24_point_ledger_once_indexes.sql` |
| 캐시 | 전 페이지 `?v=20261224-ledgerown1`, `sw.js` `bletter-v36` |

### 2026-12-24 (4) 관리자 전용 대시보드 `bletter.kr/admin.html` (0원 · 모바일 최적화 · 비공개)

| 항목 | 결과 |
| --- | --- |
| 페이지 | `admin.html` + `admin.js` — 폰(390px)에서 Supabase 대시보드 없이 가입자 명단·브랜드 신청서를 한눈에. 상단 요약 4개(`총 가입자` · `오늘 가입(KST)` · `협업 제안 ON` · `브랜드 신청서`) + 새로고침, 탭 2개(`가입자` · `브랜드 신청`) |
| 가입자 탭 | 검색(닉네임·이메일·초대코드) + 최신순 카드. 닉네임·이메일·가입일(KST)·포인트·초대코드·`협업 제안 ON` 배지, 누르면 펼침 — 카테고리·지역·포트폴리오 링크·희망 원고료·마지막 로그인 |
| 브랜드 신청 탭 | `brand_inquiries` 최신순 카드 — 브랜드명, 담당자·연락처·이메일, 제공 품목/원고료, 모집 인원·마감일, 희망 채널 칩, 캠페인 유형, 링크, 미션, 태그, 대표 썸네일 미리보기(있을 때), 접수일(KST) |
| 비공개·가드 | `<meta name="robots" content="noindex, nofollow">`, 공개 헤더/푸터/`sitemap.xml`/`robots.txt`에 링크 없음. JS에 개인 이메일·비밀키 하드코딩 없음 — 비로그인 → “관리자 로그인” 카드(`BletterAuth.openAuthModal('login')`), 일반 회원 → “관리자 전용 페이지입니다.” + 홈으로 (데이터 호출 없음). 판정은 프로필 `role === 'admin'` + DB `is_admin()` 뿐 |
| DB (`Supabase`) | `admin_list_members()` (SECURITY DEFINER · `set search_path = public, auth` · 첫 줄 `if not public.is_admin() then raise exception 'forbidden'; end if;` · auth.users+profiles+creator_brand_profiles LEFT JOIN 최신 가입순 14컬럼 · revoke public/anon → grant execute authenticated). `brand_inquiries`: 기존 anon INSERT 전용 정책 유지 + `brand_inquiries_select_admin`(for select to authenticated using is_admin()) + authenticated SELECT 권한. `creator_brand_profiles`: `creator_brand_profiles_select_admin` 추가 (기존 본인 정책 유지). `supabase/migrations/2026-12-24_admin_dashboard_rpc.sql` · `schema.sql` 16번 섹션 |
| RLS 검증 | anon 키 HTTP: `GET brand_inquiries` 401 · `POST rpc/admin_list_members` 401 · `GET creator_brand_profiles` 401 (anon INSERT는 그대로 400 not-null까지 도달 = 정책 유지). 일반 회원(authenticated + member sub): `admin_list_members()` → `forbidden`, `brand_inquiries` 0행, `creator_brand_profiles` 0행. 관리자: `admin_list_members()` 2행(이메일·포인트·프로필 포함), 테스트 행 admin=1 / member=0 (트랜잭션 롤백, 데이터 무변경) |
| 캐시 | 전 페이지 `?v=20261224-admin1`, `sw.js` `bletter-v37` — `admin.html`·`admin.js`는 서비스워커 캐시 제외(항상 네트워크 최신) |

### 2026-12-24 (5) 관리자 콘솔 전체 운영 기능 확장 + 페이지 맵 + 우사기 집 테마

| 항목 | 결과 |
| --- | --- |
| 페이지 | `admin.html` + `admin.js` — 우사기 집처럼 포근한 **크림·버터 파스텔 테마**(크림/아이보리 바탕 + 버터·피치 도트 그라데이션 · 18~22px 둥근 카드 · 파스텔 배지 · 이모지 아이콘 · 다크 브라운 텍스트). 요약 6칸(모바일 2×3: `총 가입자`·`오늘 가입(KST)`·`협업 제안 ON`·`미처리 신청서`·`신고 대기`·`라운지 글`) + 새로고침, 탭 5개(`가입자`·`브랜드 신청`·`라운지·신고`·`포인트 내역`·`페이지 맵`) |
| 가입자 탭 | 필터 칩(`전체`·`협업 제안 ON`·`관리자`) + 검색(닉네임·이메일·초대코드) + **CSV 내보내기**(현재 필터·검색 결과, UTF-8 BOM, 수식 인젝션 가드) + 펼침 상세에 **포인트 수동 지급/차감 `±P` + 사유** → `admin_adjust_points(target_user_id, delta, reason)` |
| 브랜드 신청 탭 | 상태별 필터 칩(`새 신청`·`답변함`·`진행 중`·`완료`·`보류`) + 상태 드롭다운·한 줄 메모 저장(`admin_update_brand_inquiry`) + 담당자 `tel:` / `mailto:` 바로가기 버튼 + 썸네일 클릭 확대 모달(ESC·배경 클릭 닫기) |
| 라운지·신고 탭 | **신고 접수**(대상 글 제목·카테고리·신고 사유·`대기`/`처리완료`·신고 시각 + `처리 완료`/`대기로 되돌리기` → `admin_resolve_report`, `대상 글 숨김`/`해제` → `admin_set_post_visibility`) + **최근 라운지 글**(카테고리 필터 `전체`·`동행·촬영`·`교환·쉐어`·`라운지 톡` + 숨김/복구 토글 · 실제 `lounge_posts.status` `open/closed/hidden/deleted` 기준) |
| 포인트 내역 탭 | 전 회원 최신 100건 `point_ledger` — 닉네임·이메일·사유 라벨·메모·금액(±색상)·잔액·시각(KST) (`admin_list_ledger(p_limit default 100)`). `auth.js loadLedger()` 본인 원장 필터는 무변경 |
| 페이지 맵 탭 | 실제 저장소 기준 **26개 페이지** 카드 그리드(각 카드: 이모지·이름·한 줄 설명·경로·`열기 ↗`·`주소 복사`). 그룹 4개 — 크리에이터 서비스 7(`/`·`lounge.html`·`guide.html`·`about.html`·`privacy.html`·`terms.html`·`admin.html`), 비즈니스·광고주 7(`business.bletter.kr/`·`#about`·`#pricing`·`#process`·`#policy`·`#register`·`robots.txt`), 정책·기술·데이터 6(`robots.txt`·`sitemap.xml`·`ads.txt`·`data/campaigns.json`·`manifest.json`·`sw.js`), 운영·관리 도구 6(관리자 콘솔·Supabase 대시보드·SQL Editor·GitHub bletter/business 저장소·Actions). 없는 주소 없음(`manifest.webmanifest` 대신 실제 `manifest.json`) |
| DB (`Supabase`) | `supabase/migrations/2026-12-24_admin_console_full.sql` 적용 완료 · `schema.sql` 6·17번 섹션 동기화. `brand_inquiries`: `status` CHECK(`new`/`replied`/`active`/`done`/`hold`)·`admin_memo`·`updated_at`(+trigger). `lounge_reports`: `status`(`pending`/`resolved`)·`resolved_at`·`resolved_by`·index. 신규 RPC 5종(`admin_adjust_points`·`admin_update_brand_inquiry`·`admin_list_ledger`·`admin_set_post_visibility`·`admin_resolve_report`) 모두 `SECURITY DEFINER` · 첫 줄 `if not public.is_admin() then raise exception 'forbidden'; end if;` · revoke public/anon → grant authenticated(service_role). 실서버에 남아 있던 미사용 구버전 `admin_adjust_points(p_user,p_amount,p_memo)→integer`는 drop 후 재정의 |
| RLS·로직 검증 | anon HTTP: 신규 RPC 5종 모두 **401 permission denied**, `brand_inquiries`·`lounge_reports` GET **401**. 일반 회원(authenticated + member sub): RPC 5종 모두 `forbidden`, `brand_inquiries` 0행·남의 `lounge_reports` 0행·남의 `point_ledger` 0행. 관리자(트랜잭션 롤백): `+10P`→잔액 2100·원장 1행, `-5000P`→`insufficient_points`, `0`→`delta_must_not_be_zero`, 상태 저장(active+memo)·잘못된 상태(`invalid_status`), `admin_list_ledger` 9행, 글 숨김→`hidden`→복구→`open`, 신고 처리→`resolved` 확인. 롤백 후 실데이터 무변경(가입자 2·신고 0·글 0·원장 7·포인트 2500/2100) |
| 캐시 | `admin.html`·`admin.js` `?v=20261224-admin2`, `sw.js` `bletter-v38` — `admin.html`·`admin.js`는 서비스워커 캐시 제외 유지 |

### 2026-12-24 (6) 지원 완료(목록 숨김 + 기록) · 내 지원 내역 한눈에 보기

| 항목 | 결과 |
| --- | --- |
| DB (`Supabase`) | `supabase/migrations/2026-12-24_user_campaign_states.sql` 적용 완료 · `supabase/schema.sql` 9-B 섹션 동기화 — `public.user_campaign_states` (PK `user_id, campaign_id` · `status` `applied`/`hidden` · `campaign_snapshot jsonb` 최대 8KB · `memo` 최대 200자 · `created_at/updated_at` · 인덱스 `(user_id, status, updated_at desc)` · `updated_at` 자동 갱신 트리거 · RLS 본인 행만 SELECT/INSERT/UPDATE/DELETE · anon 전면 차단) |
| 카드 버튼 | 각 캠페인 카드 우상단의 작은 `지원 완료` 칩(화이트 유리질 · 체크 아이콘). **로그인**: 누르면 낙관적으로 목록에서 즉시 숨기고 `user_campaign_states`에 upsert(`status:'applied'`, `campaign_snapshot`) → 실패 시 롤백 + 오류 토스트 · 4초 토스트 `지원 완료로 기록·숨김 처리했어요` + `실행 취소`(DELETE + 즉시 복구). **비로그인**: 버튼은 보이고 누르면 `로그인하면 폰·PC 어디서든 자동 저장돼요` 안내와 함께 로그인/회원가입 모달 |
| 필터 | 툴바 `지원 완료 포함` 토글(로그인 시 표시 · 기본 OFF = 숨김 · ON = 지원 완료 카드가 흑백 톤다운 + 하단 `지원 완료` 버튼으로 다시 보임 · 클릭하면 기록 취소 · `?applied=1` 링크 호환) · `내 지원 내역 N` 바로 열기 버튼. 숨김 건은 결과 수·필터 칩 숫자에서도 제외 |
| 내 지원 내역 | 마이페이지(계정 모달) 안 `내 지원 내역 (N건)` 섹션 — 플랫폼(사이트)별 요약 칩(`전체 N`, `리뷰노트 X`, `태그바이 Y` … 클릭 시 필터) · 항목별 제목·플랫폼·채널·금액/포인트·신청일·원본 보기 링크 · 한 줄 메모 저장(최대 200자) · `숨김 해제`/`다시 숨기기` · `기록 삭제`. `campaigns.json`에서 마감·삭제된 캠페인도 `campaign_snapshot`으로 계속 표시 |
| 상태 | `applied` = 지원 완료로 기록 + 협업 목록에서 숨김(기본) / `hidden` = 숨김 해제(기록은 남기고 목록에 다시 표시) |
| 캠페인 번호 | 카드 3줄 우측 구석과 `내 지원 내역` 메타 줄에 `#1611856` 같은 짧은 원본 번호를 아주 작고 연하게 표시(`reviewnote-1611856` → `#1611856` · `ddok-D-2612-0343` → `#D-2612-0343` · `brandazine-…슬러그-60ca7993` → `#60ca7993`) — 클릭하면 번호 복사 + 토스트. 마감 후에도 `campaign_id`로 계속 보임 |
| 선택 기억 | `지원 완료 포함` 토글 선택을 `localStorage`(`bletter_show_applied`)에 저장해 새로고침·재접속에도 유지(`?applied=1` URL이 있으면 URL 우선) |
| 지원 완료 카드 | `지원 완료 포함` ON으로 다시 보이는 지원 완료 카드(`.card[data-applied="1"]`)는 **흑백 톤다운 + 하단 `지원 완료` 전환**(2026-12-24 1번 시안): 우상단 배지·모서리 접힘 없음(사진 우상단 깨끗) · 썸네일 `grayscale(88%) brightness(1.06)` 에디토리얼 톤(opacity .96, hover 1) · D-day 칩 화이트+`#71717A`, 썸네일 금액·하단 `수익 확정` 배지 `#F4F4F5`+`#71717A`, 제목 `#71717A`, 메타·캠페인 번호 `#A1A1AA`(버터옐로 `#FFE875`는 미지원 카드 전용) · 하단 `지원하기` 자리가 테두리 없는 쿨그레이 `지원 완료` 버튼(`#F4F4F5`·`#71717A`, 4개국어 기존 `지원 완료` 키)으로 바뀌고 클릭/Enter·Space 시 외부 이동 대신 기록 취소(`title` `지원 완료 기록 취소`) |
| i18n·캐시 | 새 UI 문구 4개국어(KO·EN·中文·日本語) 등록 · 전 페이지 `?v=20261224-applied7` · `sw.js` `bletter-v48` |

---

## 10. 남은 일 / 다음 단계

1. ~~GitHub 연결·저장소 생성·push → 공개 배포~~ — **완료 (2026-12-22)**: https://han.yexna.kr/bletter/ (repo `yexnax/bletter`, GitHub Pages · Actions)
2. ~~커스텀 도메인 `bletter.kr` 연결~~ — **완료 (2026-12-22)**: https://bletter.kr/ (아이티이지 웹 DNS + 저장소 루트 `CNAME`) → AdSense 신청 · 상표는 반응 보고 제35류 셀프 출원 검토
3. v2 크롤러 확장 우선순위: **스타일씨**(비표준 포트 6439 확인 필요) → 티블 → 인품사(모집 재개 시) → 캐스틱 → 리뷰메이커 등 (모두 유료·인스타/릴스 캠페인 비중이 큼) — 태그바이·위뷰·위리뷰·리뷰어스·레뷰는 2026-12-22 추가 완료
4. 인기 검색어(실제 검색 로그 집계), NEW 배지(첫 수집 24시간), 관심 캠페인 찜(로컬스토리지) 등 UX 고도화
