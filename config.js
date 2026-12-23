/* 브레터 (Bletter) 사이트 설정
 * 배포 전에 아래 값만 바꾸면 됩니다. (index.html 상단 <title>도 함께 바꿔 주세요)
 */
window.SITE_CONFIG = {
  siteName: "브레터",
  siteNameEn: "Bletter",
  tagline: "크리에이터를 위한 협업·콜라보 레터",
  headerTagline: "크리에이터 협업·콜라보 레터",
  description: "리뷰노트·링블·디너의여왕·아싸뷰·브랜더진·인포크딜 등 국내 크리에이터·인플루언서 협업·협찬 캠페인과 샤오홍슈·글로벌 협업 캠페인을 한 번에 검색하는 무료 레터",
  // ── 문의·광고 제휴 이메일 (단일 설정) ────────────────────────────
  //   이 값 1곳만 바꾸면 브레터 소개서(about.html) · 가이드(guide.html) ·
  //   개인정보처리방침(privacy.html) · 이용약관(terms.html) 의 모든 문의 주소가
  //   한 번에 교체됩니다. (app.js의 applyConfig와 아래 BletterContact.apply가 반영)
  //   ※ 도메인 메일(예: ad@bletter.kr)은 MX 레코드와 수신함을 먼저 만든 뒤에
  //     바꿔 주세요. 받을 수 없는 주소를 라이브에 걸면 메일이 반송됩니다.
  //   ※ 지금은 실제로 작동 중인 ye@yexna.kr 유지 (bletter.kr MX 미설정).
  contactEmail: "ye@yexna.kr",
  contactSubject: "[브레터] 협업·제휴 문의",   // mailto 제목 (모달·소개서·법적 페이지 공통)
  dataUrl: "./data/campaigns.json",

  // 검색창 아래 추천 키워드 — 비워 두면 .quick-row 영역 자체가 숨겨진다.
  // 나중에 실제 캠페인이 있는 키워드를 넣으면 검색창 아래에 바로 노출된다.
  popularKeywords: [],

  // ── 글로벌 협업 탭: 로그인·가입 후 확인하는 협업 플랫폼 바로가기 카드 ──
  //   자동 수집 대상이 아니라 '로그인 필요 · 바로가기' 안내용입니다.
  //   rewardKind: "원고료 확정" | "원고료 제안 가능" | "제공형"
  globalShortcuts: [
    {
      name: "샤오홍슈 蒲公英 (PGY) 공식",
      channel: "샤오홍슈",
      rewardKind: "원고료 확정",
      note: "중국 위안화(CNY) 원고료 · 플랫폼 공식 협업",
      eligibility: "전문호 · 실명인증 · 샤오홍슈 팔로워 1,000+",
      url: "https://pgy.xiaohongshu.com/"
    },
    {
      name: "브랜드넥서스 BRANDNEXUS",
      channel: "샤오홍슈",
      rewardKind: "원고료 제안 가능",
      note: "제품·서비스 제공 + 콘텐츠 제작비를 직접 제안",
      eligibility: "국적·거주지 무관 · 샤오홍슈 크리에이터 · 가입 승인 후 캠페인 열람",
      url: "https://brandnexus.co.kr/creator"
    },
    {
      name: "엔라이브 N-LIVE",
      channel: "샤오홍슈",
      rewardKind: "원고료 제안 가능",
      note: "K-뷰티·패션·푸드 무상 제공 + 콘텐츠 제작비 개별 책정",
      eligibility: "한국 거주 · 국내 배송 가능 · 팔로워 규모 무관",
      url: "https://www.n-live.co.kr/campaign/"
    },
    {
      name: "비라운드 BROUND (BEAUS)",
      channel: "샤오홍슈 · 더우인",
      rewardKind: "원고료 제안 가능",
      note: "원고료·협찬·수수료 조건을 사전 서면 안내",
      eligibility: "중화권 뷰티 크리에이터 · 위챗 ID 또는 메일로 신청",
      url: "https://bround.co.kr/apply/"
    },
    {
      name: "마크원더스 Mark Wonders",
      channel: "샤오홍슈",
      rewardKind: "원고료 제안 가능",
      note: "샤오홍슈 전문 매니지먼트 · 광고 계약 대행·정산",
      eligibility: "한국 크리에이터 모집 · 문의·섭외",
      url: "https://markwonders.io/"
    },
    {
      name: "MICROWAVE",
      channel: "샤오홍슈 · 인스타 · 틱톡 · 유튜브 · X",
      rewardKind: "제공형",
      note: "승인 후 브랜드명·조건 공개",
      eligibility: "한국어 크리에이터 · 1개 채널 1,000+ · 최근 3개월 3게시물",
      url: "https://microwave.ai.kr/creators/ko/"
    }
  ],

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
