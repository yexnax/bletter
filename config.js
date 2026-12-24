/* 브레터 (Bletter) 사이트 설정
 * 배포 전에 아래 값만 바꾸면 됩니다. (index.html 상단 <title>도 함께 바꿔 주세요)
 */
window.SITE_CONFIG = {
  siteName: "브레터",
  siteNameEn: "Bletter",
  tagline: "체험단·협찬 캠페인 모아보기",
  headerTagline: "크리에이터 협업·콜라보 레터",
  description: "블로그·인스타그램 체험단과 협찬·원고료 캠페인을 한 번에 모아보는 무료 서비스. 리뷰노트·링블·디너의여왕 등 국내 체험단 사이트의 캠페인을 브랜드·키워드·카테고리·지역으로 찾고 원본 사이트에서 바로 신청하세요.",
  // ── 문의·광고 제휴 이메일 (단일 설정) ────────────────────────────
  //   이 값 1곳만 바꾸면 가이드(guide.html) ·
  //   개인정보처리방침(privacy.html) · 이용약관(terms.html) 의 모든 문의 주소가
  //   한 번에 교체됩니다. (app.js의 applyConfig와 아래 BletterContact.apply가 반영)
  //   ※ bletter.kr 도메인 메일 — 수신 포워딩 확인 후 교체 (2026-12-23).
  //     다른 주소로 바꿀 때도 MX·수신함을 먼저 확인한 뒤에 바꿔 주세요.
  contactEmail: "ad@bletter.kr",
  contactSubject: "[브레터] 협업·제휴 문의",   // mailto 제목 (모달·소개서·법적 페이지 공통)
  dataUrl: "./data/campaigns.json",

  // 검색창 아래 추천 키워드 — 비워 두면 .quick-row 영역 자체가 숨겨진다.
  // 나중에 실제 캠페인이 있는 키워드를 넣으면 검색창 아래에 바로 노출된다.
  popularKeywords: [],

  // ── Google AdSense ──────────────────────────────────────────────
  // 승인 후 client(예: "ca-pub-1234567890123456")와 슬롯 ID(data-ad-slot 숫자)를 넣고 enabled: true
  //   → app.js의 adsActive()가 true가 되어 html.ads-on이 붙고, ensureAdsense()가
  //     pagead2.googlesyndication.com 스크립트를 1회 주입한 뒤 각 슬롯(상단·목록 사이)에
  //     <ins class="adsbygoogle"> + (adsbygoogle.push) 를 채웁니다.
  //   → enabled:false 인 동안에는 .ad-slot 이 CSS로 display:none, 슬롯도 hidden 처리되어
  //     빈 광고 박스나 콘솔 에러가 나지 않습니다.
  //   → 승인 후 GitHub Pages 루트에 ads.txt 파일도 하나 만들어 두세요(권장, 없어도 광고는 게재됨):
  //     google.com, pub-1234567890123456, DIRECT, f08c47fec0942fa0
  //     (pub- 뒷부분은 client의 "ca-"를 뺀 숫자, 서명 f08c47fec0942fa0은 Google 고정값)
  adsense: {
    enabled: false, // 승인 전에는 반드시 false 유지 (빈 광고 박스 방지)
    client: "ca-pub-3791715328614742",
    slots: {
      top: "",        // 결과 상단 가로 배너 (728x90 / 반응형)
      infeed: "",     // 카드 목록 사이 (반응형)
      sidebar: ""     // 데스크톱 왼쪽 필터 아래 (300x250 / 160x600)
    }
  },

  // ── 직접 판매 스폰서 배너(선택) ─────────────────────────────────
  // enabled: true 로 두면 결과 상단에 스폰서 카드가 표시됩니다.
  sponsor: {
    enabled: false,
    label: "스폰서",
    title: "",
    text: "",
    link: "",
    image: ""
  },

  // ── 캠페인 목록 중간 '브랜드 광고·등록' 네이티브 하우스 카드 ────────
  //   · 팝업·전면·상단 고정 배너가 아니라, 캠페인 그리드 안에 일반 카드와
  //     같은 결로 딱 1장 들어갑니다. (첫 페이지에서 결과가 12건 이상일 때만 노출)
  //   · insertAfter 번째 캠페인 카드 뒤에 1회만 삽입됩니다.
  //     (모바일 2열 기준 6줄 아래 · 데스크톱 4열 기준 3줄 아래)
  //   · 나중에 실제 유료 스폰서가 들어오면 이 객체 값만 바꾸면 바로 광고 카드로
  //     교체됩니다. 외부 링크는 external: true · sponsored: true 로 두세요.
  houseCard: {
    enabled: true,
    badge: "PARTNER",
    eyebrow: "브랜드 광고·등록",
    title: "이 자리에 브랜드 캠페인을 올려 보세요",
    body: "협업을 찾는 크리에이터에게 상단 추천 슬롯·직접 등록으로 바로 도달하세요.",
    cta: "비즈니스 페이지 보기 →",
    href: "https://business.bletter.kr/",
    insertAfter: 12,
    external: true,    // true면 새 탭으로 열고 rel="noopener noreferrer" 적용 (외부 스폰서 링크용)
    sponsored: false,  // 유료 스폰서 교체 시 true → rel에 sponsored 추가
    image: ""          // (선택) 유료 스폰서 로고·이미지 URL — 비우면 브랜드 워터마크 카드
  },

  // ── Supabase 백엔드 (공개 설정) ─────────────────────────────────
  //   · url + publishableKey 는 브라우저에 넣어도 안전한 공개 키입니다.
  //     (service_role / sb_secret_… 비밀키는 절대 여기에 넣지 마세요)
  //   · oauth.google / oauth.kakao 는 Supabase Authentication → Providers 에서
  //     각 공급자를 켜고 Client ID·Secret 을 넣은 뒤에만 true 로 바꾸면,
  //     로그인 모달의 소셜 버튼이 즉시 실제 OAuth 로 동작합니다.
  //     (false 인 동안에는 "연결 준비 중" 배지 + 안내 문구만 보여 줍니다)
  supabase: {
    url: "https://jpszwbjqcrklxsxahniy.supabase.co",
    publishableKey: "sb_publishable_KlAGP1AVgdeSbjRz1yze-g_z57UUX7T",
    oauth: { google: false, kakao: false }
  }
};

/* 문의 이메일 일괄 반영 헬퍼
 * - `[data-contact-email]` : 표시 텍스트를 contactEmail로 바꾸고, <a>면 mailto 링크도 건다
 * - `[data-contact-link]`  : mailto 링크(href)만 건다 (버튼 등)
 * - `[data-copy-email]`    : 복사 버튼의 data 값
 * - `[data-mailto-subject]`: 공통 contactEmail로 mailto 링크를 만들되 제목만 이 값으로 덮어쓴다
 *                            (예: 상단 추천 슬롯 문의 → "[브레터] 상단 추천 슬롯 문의")
 * 정적 페이지(about·guide·privacy·terms)는 이 파일 뒤에 BletterContact.apply() 한 줄만 실행하면 된다. */
window.BletterContact = (function () {
  function mailto(subject) {
    var cfg = window.SITE_CONFIG || {};
    var email = cfg.contactEmail || "";
    var s = subject || cfg.contactSubject || "[브레터] 협업·제휴 문의";
    return "mailto:" + email + (s ? "?subject=" + encodeURIComponent(s) : "");
  }
  function apply() {
    var cfg = window.SITE_CONFIG || {};
    var email = cfg.contactEmail || "";
    if (!email) return;
    var href = mailto();
    document.querySelectorAll("[data-contact-email]").forEach(function (el) {
      el.textContent = email;
      if (el.tagName === "A") el.setAttribute("href", href);
    });
    document.querySelectorAll("[data-contact-link]").forEach(function (el) {
      el.setAttribute("href", href);
    });
    document.querySelectorAll("[data-copy-email]").forEach(function (el) {
      el.setAttribute("data-copy-email", email);
    });
    document.querySelectorAll("[data-mailto-subject]").forEach(function (el) {
      el.setAttribute("href", mailto(el.getAttribute("data-mailto-subject")));
    });
  }
  return { mailto: mailto, apply: apply };
})();

/* ✈️ 해외 캠페인 판별 헬퍼 — app.js(✈️ 해외 필터) · guide.html(실시간 숫자) 공용
 *  1) 서울·경기 등 국내 지역이 붙은 오프라인 매장 캠페인은 해외가 아님
 *  2) '해외' 문구 · 여행 eSIM/USIM · 구매대행(해외 쇼핑)은 해외
 *  3) 해외 도시·국가명은 '단어' 단위로만 매칭 → 하와이조개·홍콩다방·아로마·일본어 같은 오탐 차단
 *     + 여행 문맥(투어·입장권·호텔·숙박·현지 등) 또는 숙박·여행 카테고리일 때만 해외
 *  4) 음식·제품·어학 캠페인은 제외어로 걸러 냄 (일본식 돈까스·태국 음식점·호주 프로폴리스 등)
 *  ※ data/campaigns.json 실제 행으로 검수한 규칙 — 고칠 때는 매칭 행을 다시 출력해 확인할 것. */
window.BletterOverseas = (function () {
  var PROVINCES = ["서울", "경기", "인천", "부산", "대구", "대전", "광주", "울산", "세종", "강원", "충북", "충남", "전북", "전남", "경북", "경남", "제주"];
  var DEST = [
    "도쿄", "오사카", "후쿠오카", "교토", "삿포로", "오키나와", "나고야",
    "다낭", "하노이", "호치민", "나트랑", "푸꾸옥", "방콕", "치앙마이", "푸켓", "파타야",
    "발리", "자카르타", "싱가포르", "쿠알라룸푸르", "코타키나발루", "세부", "보라카이", "마닐라",
    "타이베이", "가오슝", "홍콩", "마카오", "상하이", "베이징", "칭다오", "괌", "사이판", "하와이",
    "파리", "런던", "로마", "바르셀로나", "프라하", "뉴욕", "라스베가스", "시드니", "멜버른",
    "일본", "베트남", "태국", "인도네시아", "말레이시아", "필리핀", "대만", "중국", "유럽",
    "이탈리아", "스페인", "스위스", "독일", "체코", "미국", "캐나다", "호주", "뉴질랜드"
  ];
  // 앞뒤가 한글이 아닌 '단어'일 때만 (하와이조개·홍콩다방·아로마·일본어·기대만족 같은 부분 일치 차단)
  var DEST_RE = new RegExp("(^|[^가-힣])(?:" + DEST.join("|") + ")(?![가-힣])");
  var LA_RE = /(^|[^A-Za-z])LA(?![A-Za-z])/; // LA갈비·LALA 같은 영문 부분 일치 차단
  var TRAVEL_RE = /(여행|투어|패키지|입장권|항공권|항공|호텔|숙소|리조트|숙박|현지|예약|유람선|크루즈|관광|명소|랜드마크|자유여행)/;
  var EXCLUDE_RE = /(일본어|중국어|스페인어|영어|회화|면접|hsk|인강|수강권|어학|학습|공부|필사|100일|180일|영양제|보조제|프로폴리스|기버터|마누카|리포좀|글루타치온|유산균|비타민|도서|교재|제품|구매평|페이백|맛집|식당|레스토랑|카페|디저트|베이글|버거|피자|치킨|고기|국수|라멘|우동|초밥|스시|돈까스|덮밥|돈부리|오마카세|분식|빵|제과|파스타|뷔페|훠궈|마라|딤섬|베이징덕|주점|포차|호프|술집|바비큐|바베큐|아로마|마사지|테라피|스파|왁싱|헤어|미용|사진관|파티룸)/;

  function textOf(c) {
    return [c.title || "", c.titleOriginal || "", c.offer || "", c.district || ""].join(" ");
  }
  function isOverseas(c) {
    if (!c) return false;
    var regs = c.regions || [];
    for (var i = 0; i < regs.length; i++) { if (PROVINCES.indexOf(regs[i]) !== -1) return false; }
    var t = textOf(c);
    if (!t) return false;
    var low = t.toLowerCase();
    if (t.indexOf("해외") !== -1) return true;
    if (/esim|e-sim|usim/.test(low) || t.indexOf("유심사") !== -1 || t.indexOf("이심닷컴") !== -1) return true;
    if (t.indexOf("구매대행") !== -1 || t.indexOf("해외배송") !== -1) return true;
    if (EXCLUDE_RE.test(low)) return false;
    if (t.indexOf("항공권") !== -1) return true;
    if (DEST_RE.test(t) || LA_RE.test(t)) {
      if (TRAVEL_RE.test(t) || c.category === "숙박·여행") return true;
    }
    return false;
  }
  return { isOverseas: isOverseas };
})();
