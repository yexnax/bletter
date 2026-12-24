/* =========================================================
   브레터 (Bletter) — 크리에이터를 위한 협업·콜라보 레터 프론트엔드 (vanilla JS)
   - data/campaigns.json 하나를 불러와 클라이언트에서 즉시 검색·필터·정렬
   - 검색 조건은 URL 쿼리로 공유 가능 (?q=파우치&ch=릴스&sort=deadline · 해외는 지역 필터의 '해외' 또는 ?region=해외)
   ========================================================= */
(function () {
  "use strict";

  window.__APP_ERRORS__ = window.__APP_ERRORS__ || [];
  window.addEventListener("error", function (e) {
    window.__APP_ERRORS__.push(String((e && e.message) || e));
  });

  var CFG = Object.assign({
    siteName: "브레터",
    siteNameEn: "Bletter",
    tagline: "크리에이터를 위한 협업·콜라보 레터",
    headerTagline: "크리에이터 협업·콜라보 레터",
    description: "",
    contactEmail: "",
    dataUrl: "./data/campaigns.json",
    popularKeywords: [],
    adsense: { enabled: false, client: "", slots: { top: "", infeed: "", sidebar: "" } },
    sponsor: { enabled: false, label: "스폰서", title: "", text: "", link: "", image: "" },
    houseCard: { enabled: false, badge: "PARTNER", eyebrow: "브랜드 광고·등록", title: "", body: "", cta: "", href: "https://business.bletter.kr/", insertAfter: 12, external: true, sponsored: false, image: "" }
  }, window.SITE_CONFIG || {});

  // 채널: data/campaigns.json의 원본 값(canonical)은 그대로 쓰고, 화면 표기만 직관적인 이름으로 매핑한다.
  //   인스타그램 → 인스타 피드 · 릴스 → 인스타 릴스 · 클립 → 네이버 클립 (틱톡·블로그·유튜브는 그대로)
  //   필터 바 순서: [전체] · 인스타 피드 · 인스타 릴스 · 네이버 클립 · 틱톡 · 블로그 · 유튜브
  var CHANNEL_ORDER = ["인스타그램", "릴스", "클립", "틱톡", "샤오홍슈", "블로그", "유튜브"];
  var CHANNEL_LABEL = {
    "인스타그램": "인스타 피드",
    "릴스": "인스타 릴스",
    "클립": "네이버 클립",
    "틱톡": "틱톡",
    "샤오홍슈": "샤오홍슈",
    "블로그": "블로그",
    "유튜브": "유튜브"
  };
  var CHANNEL_HINT = {
    "인스타그램": "인스타그램 피드(게시물) 업로드 캠페인",
    "릴스": "인스타그램 릴스 업로드 캠페인",
    "클립": "네이버 클립 업로드 캠페인",
    "틱톡": "틱톡 업로드 캠페인",
    "샤오홍슈": "샤오홍슈(小红书) 업로드 캠페인",
    "블로그": "네이버 블로그·티스토리 등 블로그 업로드 캠페인",
    "유튜브": "유튜브 영상·쇼츠 업로드 캠페인"
  };
  // URL(?ch=)은 원본 값을 저장하되, 기존 링크 호환을 위해 화면 표기·줄임말도 받아 준다.
  var CHANNEL_ALIAS = {
    "인스타그램": "인스타그램", "인스타": "인스타그램", "인스타 피드": "인스타그램", "인스타피드": "인스타그램", "instagram": "인스타그램",
    "릴스": "릴스", "인스타 릴스": "릴스", "인스타릴스": "릴스", "reels": "릴스",
    "클립": "클립", "네이버 클립": "클립", "네이버클립": "클립", "clip": "클립",
    "틱톡": "틱톡", "tiktok": "틱톡",
    "샤오홍슈": "샤오홍슈", "샤오홍슈(레드)": "샤오홍슈", "샤오홍": "샤오홍슈", "xhs": "샤오홍슈", "xiaohongshu": "샤오홍슈", "red": "샤오홍슈",
    "블로그": "블로그", "blog": "블로그",
    "유튜브": "유튜브", "youtube": "유튜브"
  };
  var CHANNEL_CLASS = { "블로그": "ch-bl", "인스타그램": "ch-in", "릴스": "ch-re", "유튜브": "ch-yu", "틱톡": "ch-ti", "클립": "ch-cl", "샤오홍슈": "ch-xhs" };

  function channelLabel(v) { return CHANNEL_LABEL[v] || v; }
  function normalizeChannel(v) {
    var raw = String(v == null ? "" : v).trim();
    if (!raw) return "";
    return CHANNEL_ALIAS[raw] || CHANNEL_ALIAS[raw.toLowerCase()] || "";
  }
  var TYPE_ORDER = ["방문형", "배송형", "기자단", "구매평", "기타"];
  var TYPE_CLASS = { "방문형": "t-visit", "배송형": "t-delivery", "기자단": "t-reporter", "구매평": "t-purchase", "기타": "t-etc" };
  var CATEGORY_ORDER = ["뷰티", "패션", "맛집·카페", "헤어·뷰티샵", "숙박·여행", "건강·운동", "라이프·가전", "기타"];
  var REWARD_KIND_CLASS = { "원고료 확정": "rk-paid", "원고료 제안 가능": "rk-offer", "제공형": "rk-gift" };
  var REGION_ORDER = ["서울", "경기", "인천", "부산", "대구", "대전", "광주", "울산", "세종", "강원", "충북", "충남", "전북", "전남", "경북", "경남", "제주", "재택", "전국", "해외"];
  var PAGE_SIZE = 24;
  var AD_EVERY = 12;

  var DATA = null;
  var ALL = [];           // 사용 가능한(마감 안 지난) 캠페인
  var FILTERED = [];
  var rendered = 0;
  var houseInserted = false; // 현재 그리드에 하우스 카드를 이미 넣었는지 (apply마다 리셋 · 1회만)
  var todayStr = "";
  var counts = { channel: {}, type: {}, region: {}, source: {}, category: {} };
  var sourceNames = {};

  var state = {
    q: "",
    channels: new Set(),
    types: new Set(),
    regions: new Set(),
    sources: new Set(),
    categories: new Set(),
    sort: "cash",        // 기본: 수익 높은순 (URL ?sort=... 로 바꿀 수 있음)
    showApplied: false   // 지원 완료로 숨긴 캠페인까지 보기 (기본 OFF = 숨김)
  };

  var generatedAtDate = null;

  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var $$ = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };
  var fmt = function (n) { return (n == null || isNaN(n)) ? "" : Number(n).toLocaleString("ko-KR"); };

  /* ---------------------------------------------------------- money --- */
  // reward 숫자의 의미 분리: 현금 원고료("원") · 포인트("P") · 제공내역 가치("가치") · 없음("")
  function rewardUnitOf(item) {
    if (item.rewardUnit != null) return item.rewardUnit;
    var r = item.reward || 0;
    if (r <= 0) return "";
    if (item.rewardKind === "제공형") return "가치";
    if (item.rewardKind === "원고료 제안 가능") return "";
    var rt = String(item.rewardText || "");
    if (/P|포인트/.test(rt)) return "P";
    if (/원/.test(rt)) return "원";
    return "P";
  }
  // 정렬용 보상액 — 원고료("원")와 포인트("P")는 같은 돈(1P=1원 상당)으로 보고 합쳐 비교한다.
  // 제공내역 가치("가치")·제공형·빈 값은 원고료가 아니므로 0(맨 뒤로).
  function moneyReward(item) {
    var unit = rewardUnitOf(item);
    var r = Number(item.reward) || 0;
    if (r <= 0) return 0;
    if (unit === "원" || unit === "P") return r;
    return 0;
  }
  // 50000 → "5만 원" / 55000 → "5만 5,000원" / 8000 → "8,000원"
  function fmtWon(n) {
    n = Math.round(Number(n) || 0);
    if (n >= 10000) {
      var man = Math.floor(n / 10000), rest = n % 10000;
      return rest ? man + "만 " + fmt(rest) + "원" : man + "만 원";
    }
    return fmt(n) + "원";
  }
  // 450000 → "45만 P" / 19800 → "1만 9,800P" / 1000 → "1,000P"
  function fmtPoint(n) {
    n = Math.round(Number(n) || 0);
    if (n >= 10000) {
      var man = Math.floor(n / 10000), rest = n % 10000;
      return rest ? man + "만 " + fmt(rest) + "P" : man + "만 P";
    }
    return fmt(n) + "P";
  }
  // 경쟁률 = 신청자 ÷ 모집인원 (둘 다 양수일 때만)
  function ratioOf(item) {
    var ap = item.applicants, rc = item.recruit;
    if (ap == null || rc == null) return null;
    if (!(ap > 0) || !(rc > 0)) return null;
    return ap / rc;
  }
  function fmtRatio(r) {
    if (r < 0.1) return "<0.1";
    return r < 10 ? r.toFixed(1) : String(Math.round(r));
  }
  function relativeTime(date) {
    if (!date || isNaN(date.getTime())) return "";
    var diff = Date.now() - date.getTime();
    if (diff < 0) diff = 0;
    var min = Math.floor(diff / 60000);
    if (min < 1) return "방금 전";
    if (min < 60) return min + "분 전";
    var hr = Math.floor(min / 60), m = min % 60;
    if (hr < 24) return m ? hr + "시간 " + m + "분 전" : hr + "시간 전";
    var d = Math.floor(hr / 24), h = hr % 24;
    return h ? d + "일 " + h + "시간 전" : d + "일 전";
  }

  /* ---------------------------------------------------------- date --- */
  function kstTodayStr() {
    // Asia/Seoul 기준 YYYY-MM-DD
    try {
      var parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
      return parts; // en-CA → YYYY-MM-DD
    } catch (e) {
      var d = new Date(Date.now() + 9 * 3600 * 1000);
      return d.toISOString().slice(0, 10);
    }
  }
  function dateToUTC(str) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(str || "");
    if (!m) return null;
    return Date.UTC(+m[1], +m[2] - 1, +m[3]);
  }
  function daysLeft(deadline) {
    var a = dateToUTC(deadline), b = dateToUTC(todayStr);
    if (a == null || b == null) return null;
    return Math.round((a - b) / 86400000);
  }
  function ddayInfo(item) {
    if (item.alwaysOpen || !item.deadline) return { text: "상시", cls: "always" };
    var d = daysLeft(item.deadline);
    if (d == null) return { text: "상시", cls: "always" };
    if (d < 0) return null; // 마감
    if (d === 0) return { text: "오늘 마감", cls: "hot" };
    if (d <= 3) return { text: "D-" + d, cls: "hot" };
    return { text: "D-" + d, cls: "" };
  }

  /* -------------------------------------------------------- config --- */
  function applyConfig() {
    document.title = CFG.siteName + (CFG.siteNameEn ? " (" + CFG.siteNameEn + ")" : "") + " — " + CFG.tagline;
    var brandNameEl = $("#brandName");
    if (brandNameEl) brandNameEl.textContent = CFG.siteNameEn || CFG.siteName;
    var brandKoEl = $("#brandNameKo");
    if (brandKoEl) brandKoEl.textContent = CFG.siteName;
    var brandTaglineEl = $("#brandTagline");
    if (brandTaglineEl) brandTaglineEl.textContent = CFG.headerTagline || CFG.tagline;
    var footerSiteEl = $("#footerSiteName");
    if (footerSiteEl) footerSiteEl.textContent = CFG.siteName;
    var footerYearEl = $("#footerYear");
    if (footerYearEl) footerYearEl.textContent = String(new Date().getFullYear());
    if (CFG.contactEmail) {
      var el = $("#footerContact");
      if (el) el.innerHTML = '광고·제휴·문의: <a href="mailto:' + escapeAttr(CFG.contactEmail) + '" style="color:#FFE875;font-weight:700;text-decoration:underline">' + escapeHtml(CFG.contactEmail) + "</a>";
    }
    // config.js contactEmail 한 곳만 바꾸면 모달의 문의 버튼·이메일 주소·복사 버튼도 함께 교체된다.
    if (window.BletterContact && window.BletterContact.apply) window.BletterContact.apply();
    // 인기 키워드: popularKeywords가 비어 있으면 .quick-row 자체를 숨기고, 값이 있으면 바로 보여 준다.
    var kw = $("#quickKeywords");
    if (kw) {
      var quickRow = $("#quickRow") || kw.closest(".quick-row");
      var keywords = CFG.popularKeywords || [];
      kw.innerHTML = "";
      keywords.forEach(function (k) {
        var b = document.createElement("button");
        b.type = "button";
        b.textContent = k;
        b.dataset.keyword = k;
        kw.appendChild(b);
      });
      if (quickRow) quickRow.hidden = keywords.length === 0;
    }
  }

  function escapeHtml(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function escapeAttr(s) { return escapeHtml(s); }

  // ✈️ 해외 판별은 config.js의 window.BletterOverseas 한 곳에서 관리 (guide.html 실시간 숫자와 공용)
  function isOverseasCampaign(c) {
    if (window.BletterOverseas && window.BletterOverseas.isOverseas) return !!window.BletterOverseas.isOverseas(c);
    return false;
  }

  // 페이백·구매형·구매평 판별 — 캠페인을 숨기지 않고 카드에 '페이백' 배지로만 표시한다.
  //   · type에 '구매평'이 있으면 해당 (스타일씨·태그바이·링블·아싸뷰·리뷰웨이브 등의 구매평 유형)
  //   · 제목·제공내역·유형에 페이백/구매형/구매 후기/환급/영수증 리뷰 등이 있을 때 해당
  //   · '주문 후 자유 주문', '차액은 환급되지 않음', '현장 추가 결제 후 이용' 같은 오탐은 제외
  function isPaybackCampaign(c) {
    if (!c) return false;
    var types = c.types || [];
    if (types.indexOf("구매평") !== -1) return true;
    var text = [c.title || "", c.offer || "", types.join(" ")].join(" ");
    if (/페이백|구매평|구매형|구매\s*후기|구매후기|구매\s*후|구입\s*후|내돈내산|캐시백|payback|실구매|영수증\s*리뷰/i.test(text)) return true;
    if (/환급/.test(text) && !/(환급\s*(?:되지|불가|안\s*됨|없)|세금\s*환급)/.test(text)) return true;
    if (/결제\s*후[^.\n]{0,15}(?:리뷰|후기|인증|페이백|환급|캐시백)/.test(text)) return true;
    if (/주문\s*후[^.\n]{0,12}(?:리뷰|후기|인증|구매평)/.test(text)) return true;
    return false;
  }

  /* ----------------------------------------- 지원 완료 (목록 숨김 + 기록) ---
     - 로그인 사용자: 카드의 [지원 완료] → 낙관적으로 목록에서 숨기고 user_campaign_states 에 저장
       ('내 지원 내역'과 '지원 완료 포함' 보기는 auth.js 의 BletterAuth.applied 가 담당)
     - 비로그인: 버튼은 보이되, 누르면 로그인 안내와 함께 로그인/회원가입 모달 */
  var lastAppliedSig = "";
  var appliedToastEl = null;
  var appliedToastTimer = null;

  /* ── '지원 완료 포함' 선택 기억(localStorage) · 외부 복귀 확인 바(sessionStorage) ── */
  var SHOW_APPLIED_KEY = "bletter_show_applied";
  var RETURN_PENDING_KEY = "bletter_return_pending";
  var RETURN_PENDING_TTL = 30 * 60 * 1000; // 30분
  var RETURN_AWAY_MIN_MS = 2000;            // 2초 이상 밖에 있다 돌아왔을 때만
  var urlAppliedExplicit = false;
  var lastAwayAt = 0;
  var returnPromptEl = null;
  var returnPromptId = "";
  var returnPromptAfterAuth = null;         // 비로그인 '네' → 로그인 성공 시 이어서 기록
  var authWatchTimer = null;
  var RETURN_DEBUG = /[?&]returndebug=1/.test(location.search);
  function rdbg(msg) {
    if (!RETURN_DEBUG) return;
    try { (window.__RETURN_DEBUG__ = window.__RETURN_DEBUG__ || []).push(msg + "@" + Date.now()); } catch (e) { /* noop */ }
  }
  function readShowAppliedPref() {
    try { return localStorage.getItem(SHOW_APPLIED_KEY) === "1"; } catch (e) { return false; }
  }
  function writeShowAppliedPref(v) {
    try { localStorage.setItem(SHOW_APPLIED_KEY, v ? "1" : "0"); } catch (e) { /* noop */ }
  }

  function appliedApi() { return (window.BletterAuth && window.BletterAuth.applied) || null; }
  function isAppliedHidden(item) {
    var ap = appliedApi();
    return !!(ap && ap.isHidden(item.id));
  }
  function appliedSignature() {
    var ap = appliedApi();
    if (!ap) return "";
    return ap.list().filter(function (r) { return r && r.status !== "hidden"; })
      .map(function (r) { return String(r.campaign_id); }).sort().join("|");
  }
  function visibleList() {
    return ALL.filter(function (c) { return state.showApplied || !isAppliedHidden(c); });
  }
  function syncAppliedControls() {
    var A = window.BletterAuth;
    var ap = appliedApi();
    var logged = !!(A && A.isLoggedIn && A.isLoggedIn());
    var toggle = $("#showAppliedToggle");
    if (toggle) {
      toggle.hidden = !logged;
      toggle.setAttribute("aria-pressed", state.showApplied ? "true" : "false");
    }
    var openBtn = $("#openAppliedBtn");
    if (openBtn) {
      openBtn.hidden = !logged;
      var cEl = $("#openAppliedCount");
      if (cEl) cEl.textContent = fmt(ap ? ap.count() : 0);
    }
  }
  function hideActionToast() {
    if (appliedToastTimer) { clearTimeout(appliedToastTimer); appliedToastTimer = null; }
    if (!appliedToastEl) return;
    var el = appliedToastEl;
    appliedToastEl = null;
    el.classList.remove("is-show");
    setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 220);
  }
  function showActionToast(message, actionLabel, onAction, ms) {
    hideActionToast();
    var el = document.createElement("div");
    el.className = "action-toast";
    el.setAttribute("role", "status");
    el.setAttribute("aria-live", "polite");
    var txt = document.createElement("span");
    txt.className = "action-toast-text";
    txt.textContent = message;
    var btn = document.createElement("button");
    btn.type = "button";
    btn.className = "action-toast-btn";
    btn.textContent = actionLabel;
    btn.addEventListener("click", function () {
      hideActionToast();
      if (onAction) onAction();
    });
    el.appendChild(txt);
    el.appendChild(btn);
    document.body.appendChild(el);
    appliedToastEl = el;
    requestAnimationFrame(function () { if (appliedToastEl === el) el.classList.add("is-show"); });
    appliedToastTimer = setTimeout(hideActionToast, ms || 4000);
  }
  function snapshotOf(item) {
    return {
      title: String(item.title || "").slice(0, 300),
      site: item.site || "",
      source: item.source || "",
      url: item.url || "",
      image: item.image || "",
      channels: (item.channels || []).slice(0, 6),
      reward: Number(item.reward) || 0,
      rewardText: item.rewardText || "",
      rewardUnit: item.rewardUnit != null ? item.rewardUnit : rewardUnitOf(item),
      rewardKind: item.rewardKind || "",
      deadline: item.deadline || "",
      alwaysOpen: !!item.alwaysOpen,
      regions: (item.regions || []).slice(0, 6),
      offer: String(item.offer || "").slice(0, 300),
      category: item.category || "",
      types: (item.types || []).slice(0, 4),
      firstSeen: item.firstSeen || ""
    };
  }
  function findCampaign(id) {
    for (var i = 0; i < ALL.length; i++) if (String(ALL[i].id) === String(id)) return ALL[i];
    return null;
  }
  // 캠페인 번호 — id('reviewnote-1611856' · 'ddok-D-2612-0343' · 'brandazine-브랜드-슬러그-60ca7993')에서
  //   앞의 source- 를 떼고 사람이 읽기 쉬운 짧은 번호만 '#1611856' 처럼 보여 준다.
  //   꼬리에 하이픈이 여러 개면: 한글 슬러그·너무 긴 슬러그는 마지막 토막(해시/번호)만, 짧은 코드형은 전체 유지.
  function shortCampaignId(id) {
    var s = String(id == null ? "" : id).trim();
    if (!s) return "";
    var cut = s.indexOf("-");
    var tail = (cut >= 0 && cut < s.length - 1) ? s.slice(cut + 1) : s;
    if (tail.indexOf("-") !== -1) {
      var parts = tail.split("-").filter(Boolean);
      var last = parts[parts.length - 1] || tail;
      if (/[^\u0000-\u007F]/.test(tail) || tail.length > 14) tail = last;
    }
    if (tail.length > 18) tail = tail.slice(tail.length - 12);
    return "#" + tail;
  }
  function copyCampaignId(text, btn) {
    return copyTextToClipboard(text).then(function (ok) {
      var A = window.BletterAuth;
      if (ok) {
        if (A && A.toast) A.toast("캠페인 번호를 복사했어요.");
      } else if (A && A.toast) {
        A.toast("자동 복사가 안 됐어요. 번호를 길게 눌러 복사해 주세요.");
      }
      return ok;
    });
  }
  function handleCardDone(id) {
    var A = window.BletterAuth;
    var ap = appliedApi();
    if (!A || !ap || !A.isLoggedIn()) {
      if (A && typeof A.openAuthModal === "function") {
        A.openAuthModal("login", "로그인하면 폰·PC 어디서든 자동 저장돼요");
      }
      return;
    }
    var rec = ap.get(id);
    if (rec) {
      // 기록 취소 — 카드의 버튼은 '지원 완료 포함' 보기에서 기록 취소로 동작
      ap.remove(id).then(function () {
        if (A.toast) A.toast("기록을 취소했어요. 지원 완료 표시를 지웠어요.");
      }).catch(function () {
        if (A.toast) A.toast("기록을 취소하지 못했어요. 잠시 후 다시 시도해 주세요.");
      });
      return;
    }
    markAppliedWithUndo(id, null);
  }
  // 낙관적 upsert + 4초 실행 취소 토스트 (카드 [지원 완료] · 복귀 확인 바 [네, 기록·숨기기] 공용)
  function markAppliedWithUndo(id, fallbackItem) {
    var A = window.BletterAuth;
    var ap = appliedApi();
    if (!A || !ap) return;
    if (typeof A.isLoggedIn !== "function" || !A.isLoggedIn()) {
      if (typeof A.openAuthModal === "function") {
        A.openAuthModal("login", "로그인하면 폰·PC 어디서든 자동 저장돼요");
      }
      return;
    }
    if (ap.get(id)) return; // 이미 지원 완료로 기록됨
    var item = findCampaign(id) || fallbackItem;
    if (!item) return;
    ap.markApplied(id, snapshotOf(item)).then(function () {
      showActionToast("지원 완료로 기록·숨김 처리했어요", "실행 취소", function () {
        var ap2 = appliedApi();
        if (!ap2) return;
        ap2.remove(id).then(function () {
          if (A.toast) A.toast("숨김을 취소했어요. 목록에 다시 보여요.");
        }).catch(function () {
          if (A.toast) A.toast("실행 취소하지 못했어요. 잠시 후 다시 시도해 주세요.");
        });
      }, 4000);
    }).catch(function () {
      if (A.toast) A.toast("지원 완료로 저장하지 못했어요. 잠시 후 다시 시도해 주세요.");
    });
  }

  /* ── 외부 캠페인 페이지에 다녀오면 "방금 보신 캠페인, 지원 완료하셨나요?" 하단 바 ──
     - 카드의 제목/썸네일/지원하기(원본 링크)를 누른 순간, 아직 지원 완료가 아닌 캠페인의
       최소 스냅샷을 sessionStorage 에 기록(30분 유효)
     - 탭·창이 2초 이상 숨었다가 다시 보이거나 포커스를 되찾으면 하단 바를 띄운다
     - [네, 기록·숨기기] → 카드 [지원 완료] 와 같은 경로(낙관적 upsert + 실행 취소 토스트)
       비로그인이면 "로그인하면 폰·PC 어디서든 자동 저장돼요" 안내와 함께 로그인 모달 → 로그인 성공 시 이어서 기록
     - [아니요] / X → 즉시 닫고 다시 뜨지 않게 sessionStorage 비움 */
  function readReturnPending() {
    try {
      var raw = sessionStorage.getItem(RETURN_PENDING_KEY);
      if (!raw) return null;
      var o = JSON.parse(raw);
      if (!o || !o.id) return null;
      if (Date.now() - (Number(o.at) || 0) > RETURN_PENDING_TTL) { clearReturnPending(); return null; }
      return o;
    } catch (e) { return null; }
  }
  function writeReturnPending(item) {
    if (!item || !item.id) { rdbg("write:none"); return; }
    if (appliedApi() && appliedApi().get(item.id)) { rdbg("write:already-applied"); return; } // 이미 지원 완료로 기록된 캠페인은 묻지 않음
    var payload = {
      id: String(item.id),
      title: String(item.title || "").slice(0, 200),
      site: item.site || "",
      url: item.url || "",
      at: Date.now()
    };
    try { sessionStorage.setItem(RETURN_PENDING_KEY, JSON.stringify(payload)); rdbg("write:stored:" + payload.id); } catch (e) { rdbg("write:store-err:" + (e && e.name)); }
    lastAwayAt = 0;
    return payload;
  }
  function clearReturnPending() {
    try { sessionStorage.removeItem(RETURN_PENDING_KEY); } catch (e) { /* noop */ }
  }
  function ensureReturnPrompt() {
    if (returnPromptEl) return returnPromptEl;
    var el = document.createElement("div");
    el.className = "return-prompt";
    el.id = "returnPrompt";
    el.setAttribute("role", "region");
    el.setAttribute("aria-label", "지원 완료 확인");
    el.hidden = true;
    el.innerHTML =
      '<div class="return-prompt-main">' +
        '<p class="return-prompt-q">방금 보신 캠페인, 지원 완료하셨나요?</p>' +
        '<p class="return-prompt-meta">' +
          '<span class="return-prompt-title"></span>' +
          '<span class="return-prompt-site"></span>' +
        '</p>' +
      '</div>' +
      '<div class="return-prompt-actions">' +
        '<button type="button" class="return-prompt-yes">네, 기록·숨기기</button>' +
        '<button type="button" class="return-prompt-no">아니요</button>' +
        '<button type="button" class="return-prompt-close" aria-label="닫기">×</button>' +
      '</div>';
    el.addEventListener("click", function (e) {
      if (!e.target || !e.target.closest) return;
      if (e.target.closest(".return-prompt-yes")) { onReturnPromptYes(); return; }
      if (e.target.closest(".return-prompt-no") || e.target.closest(".return-prompt-close")) {
        hideReturnPrompt();
        clearReturnPending();
      }
    });
    document.body.appendChild(el);
    returnPromptEl = el;
    return el;
  }
  function showReturnPrompt(pending) {
    var el = ensureReturnPrompt();
    returnPromptId = String(pending.id);
    var titleEl = $(".return-prompt-title", el);
    var siteEl = $(".return-prompt-site", el);
    if (titleEl) { titleEl.textContent = pending.title || ""; titleEl.title = pending.title || ""; }
    if (siteEl) {
      if (pending.site) { siteEl.textContent = pending.site; siteEl.hidden = false; }
      else { siteEl.hidden = true; }
    }
    el.hidden = false;
    requestAnimationFrame(function () { if (returnPromptEl === el) el.classList.add("is-show"); });
  }
  function hideReturnPrompt() {
    returnPromptId = "";
    if (!returnPromptEl) return;
    returnPromptEl.classList.remove("is-show");
    returnPromptEl.hidden = true;
  }
  function maybeShowReturnPrompt() {
    rdbg("maybe:state=" + document.visibilityState + ",lastAway=" + lastAwayAt);
    if (document.visibilityState === "hidden") return;
    var pending = readReturnPending();
    rdbg("maybe:pending=" + (pending ? pending.id : "null"));
    if (!pending) { hideReturnPrompt(); return; }
    if (appliedApi() && appliedApi().get(pending.id)) {
      clearReturnPending();
      hideReturnPrompt();
      return;
    }
    var away = Date.now() - (lastAwayAt || pending.at || 0);
    rdbg("maybe:away=" + away);
    if (away < RETURN_AWAY_MIN_MS) return; // 너무 성급한 오작동 방지
    rdbg("maybe:show");
    if (!returnPromptEl || returnPromptEl.hidden || returnPromptId !== String(pending.id)) {
      showReturnPrompt(pending);
    }
  }
  function watchAuthModalCancel() {
    if (authWatchTimer) clearInterval(authWatchTimer);
    authWatchTimer = setInterval(function () {
      var ov = document.getElementById("authOverlay");
      if (ov && !ov.hidden) return;
      clearInterval(authWatchTimer); authWatchTimer = null;
      var A = window.BletterAuth;
      if (!(A && typeof A.isLoggedIn === "function" && A.isLoggedIn())) {
        returnPromptAfterAuth = null; // 모달을 그냥 닫은 경우 다음 로그인에 끌고 가지 않는다
      }
    }, 400);
  }
  function onReturnPromptYes() {
    var pending = readReturnPending();
    var id = pending ? pending.id : returnPromptId;
    hideReturnPrompt();
    if (!id) return;
    clearReturnPending();
    if (appliedApi() && appliedApi().get(id)) return;
    var A = window.BletterAuth;
    if (!(A && typeof A.isLoggedIn === "function" && A.isLoggedIn())) {
      var item = findCampaign(id) || (pending ? pending : null);
      if (!item) return;
      returnPromptAfterAuth = { id: id, item: item };
      if (A && typeof A.openAuthModal === "function") {
        A.openAuthModal("login", "로그인하면 폰·PC 어디서든 자동 저장돼요");
        watchAuthModalCancel();
      } else {
        returnPromptAfterAuth = null;
      }
      return;
    }
    markAppliedWithUndo(id, pending);
  }
  function noteCampaignExternalClick(a) {
    rdbg("extclick:" + (a ? "a" : "null"));
    if (!a) return;
    var card = a.closest ? a.closest("article.card[data-id]") : null;
    rdbg("extclick:card=" + (card ? card.dataset.id : "none"));
    if (!card) return;
    var item = findCampaign(card.dataset.id);
    rdbg("extclick:item=" + (item ? "yes" : "no"));
    if (item) writeReturnPending(item);
  }
  function initReturnPrompt() {
    var grid = $("#cardGrid");
    rdbg("init:grid=" + !!grid);
    if (grid) {
      grid.addEventListener("click", function (e) {
        rdbg("gridclick:defaultPrevented=" + e.defaultPrevented);
        if (e.defaultPrevented) return;
        noteCampaignExternalClick(e.target && e.target.closest ? e.target.closest("a[href]") : null);
      });
      grid.addEventListener("auxclick", function (e) {
        if (e.button !== 1 || e.defaultPrevented) return;
        noteCampaignExternalClick(e.target && e.target.closest ? e.target.closest("a[href]") : null);
      });
    }
    document.addEventListener("visibilitychange", function () {
      rdbg("vis:" + document.visibilityState);
      if (document.visibilityState === "hidden") lastAwayAt = Date.now();
      else maybeShowReturnPrompt();
    });
    window.addEventListener("blur", function () { rdbg("blur"); lastAwayAt = Date.now(); });
    window.addEventListener("focus", function () { rdbg("focus"); maybeShowReturnPrompt(); });
    document.addEventListener("bletter-auth-success", function () {
      var p = returnPromptAfterAuth;
      returnPromptAfterAuth = null;
      if (authWatchTimer) { clearInterval(authWatchTimer); authWatchTimer = null; }
      if (!p || !p.id) return;
      if (appliedApi() && appliedApi().get(p.id)) return;
      markAppliedWithUndo(p.id, findCampaign(p.id) || p.item);
    });
    if (RETURN_DEBUG) window.__RETURN_TEST__ = { show: maybeShowReturnPrompt, isOpen: function () { return !!(returnPromptEl && !returnPromptEl.hidden); } };
  }

  /* ----------------------------------------------------------- data --- */
  function loadData() {
    return fetch(CFG.dataUrl, { cache: "no-cache" })
      .then(function (res) {
        if (!res.ok) throw new Error("HTTP " + res.status);
        return res.json();
      })
      .then(function (data) {
        DATA = data;
        todayStr = kstTodayStr();
        sourceNames = {};
        (data.sources || []).forEach(function (s) { sourceNames[s.id] = s.name; });

        ALL = [];
        (data.campaigns || []).forEach(function (c) {
          var dd = ddayInfo(c);
          if (!dd) return; // 오늘 기준 마감된 캠페인은 숨김
          c._overseas = isOverseasCampaign(c);
          c._payback = isPaybackCampaign(c);
          c._hay = buildHaystack(c);
          c._idNum = idNumber(c.id);
          ALL.push(c);
        });
        restoreFromURL();
        computeCounts();
        updateStats(data);
        buildFilterChips();
        syncAppliedControls();
        lastAppliedSig = appliedSignature();
        apply();
      })
      .catch(function (err) {
        var sum = $("#resultSummary");
        if (sum) sum.textContent = "데이터를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.";
        var empty = $("#emptyState");
        if (empty) {
          $("#emptyTitle").textContent = "캠페인 데이터를 불러오지 못했어요";
          $("#emptyDesc").textContent = "네트워크 상태를 확인한 뒤 새로고침해 주세요. (" + err.message + ")";
          empty.hidden = false;
        }
        window.__APP_ERRORS__.push("loadData: " + err.message);
      });
  }

  function idNumber(id) {
    var m = /(\d+)\s*$/.exec(String(id || ""));
    if (m) return parseInt(m[1], 10);
    var m2 = /(\d{4,})/.exec(String(id || ""));
    return m2 ? parseInt(m2[1], 10) : 0;
  }

  function buildHaystack(c) {
    var chs = c.channels || [];
    // 원본 채널명과 화면 표기를 함께 넣어 "인스타 피드"·"네이버 클립" 같은 검색어도 통하게 한다.
    // ("인스타"로 검색하면 인스타 피드 + 인스타 릴스가 모두 잡힌다)
    var chText = chs.join(" ") + " " + chs.map(channelLabel).join(" ");
    return [
      c.title || "", c.titleOriginal || "", c.offer || "", c.site || "", c.district || "",
      chText, (c.types || []).join(" "), (c.regions || []).join(" "),
      c.rewardText || "", c.category || "", c.rewardKind || "",
      c._overseas ? "해외 해외여행" : ""
    ].join(" ").toLowerCase();
  }

  // 상단 메뉴는 협업 · 라운지 2개 — '협업' 화면은 진행 중인 모든 캠페인(국내·해외·샤오홍슈 포함)을
  // 한 번에 보여 주고, 채널 필터(샤오홍슈) · 지역 필터(해외)로 좁힌다. (옛 '글로벌 협업' 별도 범위 없음)

  function computeCounts() {
    counts = { channel: {}, type: {}, region: {}, source: {}, category: {} };
    ALL.forEach(function (c) {
      (c.channels || []).forEach(function (v) { counts.channel[v] = (counts.channel[v] || 0) + 1; });
      (c.types || []).forEach(function (v) { counts.type[v] = (counts.type[v] || 0) + 1; });
      (c.regions || []).forEach(function (v) { counts.region[v] = (counts.region[v] || 0) + 1; });
      counts.source[c.source] = (counts.source[c.source] || 0) + 1;
      if (c.category) counts.category[c.category] = (counts.category[c.category] || 0) + 1;
      if (c._overseas) counts.region["해외"] = (counts.region["해외"] || 0) + 1; // 지역 필터 안의 '해외' 옵션
    });
  }

  function updateStats(data) {
    // 히어로 부제(#statSources·#statTotal)는 삭제됨 — 남아 있을 때만 갱신한다.
    var statSourcesEl = $("#statSources");
    if (statSourcesEl) {
      var srcCount = (data.sources || []).filter(function (s) { return (s.count || 0) > 0; }).length;
      statSourcesEl.textContent = fmt(srcCount);
    }
    var statTotalEl = $("#statTotal");
    if (statTotalEl) statTotalEl.textContent = fmt(ALL.length);
    try {
      var when = new Date(data.generatedAt);
      generatedAtDate = isNaN(when.getTime()) ? null : when;
      var label = new Intl.DateTimeFormat("ko-KR", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Seoul" }).format(when);
      var footerMetaEl = $("#footerMeta");
      if (footerMetaEl) {
        var ago = relativeTime(generatedAtDate);
        footerMetaEl.innerHTML = "데이터 기준: " + escapeHtml(label) +
          (ago ? ' · <span id="footerAgo">' + escapeHtml(ago) + "</span>" : "") +
          " · 하루 4회 자동 갱신";
      }
      if (!updateStats._timer) {
        updateStats._timer = setInterval(function () {
          var agoEl = $("#footerAgo");
          if (agoEl && generatedAtDate) agoEl.textContent = relativeTime(generatedAtDate);
        }, 30000);
      }
    } catch (e) { /* noop */ }
  }

  /* ---------------------------------------------------------- filters */
  function buildFilterChips() {
    renderChannelChips();
    renderChipGroup($("#categoryFilter"), CATEGORY_ORDER, counts.category, state.categories);
    renderChipGroup($("#typeFilter"), TYPE_ORDER, counts.type, state.types);
    renderChipGroup($("#regionFilter"), REGION_ORDER, counts.region, state.regions);

    var siteWrap = $("#siteFilter");
    siteWrap.innerHTML = "";
    var order = (DATA.sources || []).map(function (s) { return s.id; }).filter(function (id) { return (counts.source[id] || 0) > 0; });
    Object.keys(counts.source).forEach(function (id) { if (order.indexOf(id) === -1) order.push(id); });
    order.forEach(function (id) {
      siteWrap.appendChild(makeChip(id, sourceNames[id] || id, counts.source[id], state.sources.has(id)));
    });
  }

  function renderChannelChips() {
    var wrap = $("#channelFilter");
    if (!wrap) return;
    wrap.innerHTML = "";
    // [전체] — 채널 필터를 하나도 고르지 않았을 때 활성. 누르면 채널 선택을 모두 해제한다.
    var all = makeChip("", "전체", ALL.length, state.channels.size === 0);
    all.classList.add("chip-all");
    all.dataset.all = "1";
    all.setAttribute("aria-label", "전체 채널 보기");
    wrap.appendChild(all);
    // 채널별 — data-value는 원본 값, 화면 글자만 라벨로 (복수 선택 가능: 하나라도 해당하면 표시)
    var values = CHANNEL_ORDER.filter(function (v) { return (counts.channel[v] || 0) > 0; });
    Object.keys(counts.channel).forEach(function (v) { if (values.indexOf(v) === -1 && counts.channel[v] > 0) values.push(v); });
    values.forEach(function (v) {
      var b = makeChip(v, channelLabel(v), counts.channel[v], state.channels.has(v));
      if (CHANNEL_HINT[v]) b.title = CHANNEL_HINT[v];
      wrap.appendChild(b);
    });
  }

  function renderChipGroup(wrap, order, countMap, selectedSet) {
    wrap.innerHTML = "";
    var values = order.filter(function (v) { return (countMap[v] || 0) > 0; });
    Object.keys(countMap).forEach(function (v) { if (values.indexOf(v) === -1 && countMap[v] > 0) values.push(v); });
    values.forEach(function (v) {
      wrap.appendChild(makeChip(v, v, countMap[v], selectedSet.has(v)));
    });
  }

  function makeChip(value, label, count, active) {
    var b = document.createElement("button");
    b.type = "button";
    b.className = "chip";
    b.dataset.value = value;
    b.setAttribute("aria-pressed", active ? "true" : "false");
    b.innerHTML = escapeHtml(label) + ' <span class="count">' + fmt(count) + "</span>";
    return b;
  }

  function syncChipStates() {
    $$(".chip", $("#channelFilter")).forEach(function (b) {
      var on = b.dataset.all === "1" ? state.channels.size === 0 : state.channels.has(b.dataset.value);
      b.setAttribute("aria-pressed", on ? "true" : "false");
    });
    var map = [
      ["#typeFilter", state.types],
      ["#regionFilter", state.regions], ["#siteFilter", state.sources], ["#categoryFilter", state.categories]
    ];
    map.forEach(function (pair) {
      $$(".chip", $(pair[0])).forEach(function (b) {
        b.setAttribute("aria-pressed", pair[1].has(b.dataset.value) ? "true" : "false");
      });
    });
  }

  // 필터 칩 숫자(facet counts): 자기 그룹의 선택만 빼고 나머지 현재 조건(검색어·뷰·다른 필터)을
  // 모두 적용한 실제 결과 건수. 클릭했을 때 나오는 결과 수와 100% 일치한다.
  function applyFacetCounts() {
    var base = visibleList();
    var facets = { channel: {}, type: {}, region: {}, source: {}, category: {}, channelAll: 0 };
    // 칩으로 존재하는 모든 지역 값 (스코프 전체 기준)
    var regionChipValues = Object.keys(counts.region || {});
    state.regions.forEach(function (r) { if (regionChipValues.indexOf(r) === -1) regionChipValues.push(r); });
    base.forEach(function (c) {
      if (matches(c, "channels")) {
        facets.channelAll++;
        (c.channels || []).forEach(function (v) { facets.channel[v] = (facets.channel[v] || 0) + 1; });
      }
      if (matches(c, "types")) (c.types || []).forEach(function (v) { facets.type[v] = (facets.type[v] || 0) + 1; });
      if (matches(c, "categories") && c.category) facets.category[c.category] = (facets.category[c.category] || 0) + 1;
      if (matches(c, "regions")) {
        // 지역은 '전국' 캠페인이 다른 지역 칩에도 잡히므로(selectedRegionMatch) 칩별로 같은 규칙으로 센다.
        regionChipValues.forEach(function (r) { if (regionMatches(c, r)) facets.region[r] = (facets.region[r] || 0) + 1; });
      }
      if (matches(c, "sources") && c.source) facets.source[c.source] = (facets.source[c.source] || 0) + 1;
    });

    function setCounts(wrapSel, map, allVal) {
      var wrap = $(wrapSel);
      if (!wrap) return;
      $$(".chip", wrap).forEach(function (b) {
        var n = b.dataset.all === "1" ? allVal : (map[b.dataset.value] || 0);
        var cEl = $(".count", b);
        if (cEl) cEl.textContent = fmt(n);
        b.classList.toggle("is-zero", n === 0);
      });
    }
    setCounts("#channelFilter", facets.channel, facets.channelAll);
    setCounts("#categoryFilter", facets.category);
    setCounts("#typeFilter", facets.type);
    setCounts("#regionFilter", facets.region);
    setCounts("#siteFilter", facets.source);
  }

  /* ---------------------------------------------------- URL <-> state */
  function restoreFromURL() {
    var p = new URLSearchParams(location.search);
    state.q = (p.get("q") || "").trim();
    $("#searchInput").value = state.q;
    // 기본 정렬: 수익 높은순(cash). URL에 ?sort=... 가 있으면 그 값을 그대로 존중
    state.sort = p.get("sort") || "cash";
    if (state.sort === "reward") state.sort = "cash"; // 예전 '포인트 높은순' 링크 → 통합 정렬
    if (!$("#sortSelect").querySelector('option[value="' + state.sort + '"]')) state.sort = "cash";
    $("#sortSelect").value = state.sort;
    // 옛 '글로벌 협업' 탭 링크(?view=global) 호환 — 통합 '협업' 화면에서 샤오홍슈 채널 필터를 자동 선택
    if (p.get("view") === "global") state.channels.add("샤오홍슈");
    // ?applied=1 — 마이페이지 '내 지원 내역'의 [협업 목록에서 보기] 링크: 숨긴 지원 완료 캠페인까지 표시 (URL 우선)
    // URL에 없으면 지난번에 고른 '지원 완료 포함' 선택(localStorage)을 그대로 유지
    var apParam = p.get("applied");
    if (apParam === "1") { state.showApplied = true; urlAppliedExplicit = true; }
    else if (apParam === "0") { state.showApplied = false; }
    else { state.showApplied = readShowAppliedPref(); }
    ["ch", "type", "region", "site", "cat"].forEach(function (key) {
      var raw = p.get(key);
      if (!raw) return;
      var set = { ch: state.channels, type: state.types, region: state.regions, site: state.sources, cat: state.categories }[key];
      raw.split(",").map(function (x) { return x.trim(); }).filter(Boolean).forEach(function (v) {
        if (key === "ch") {
          var norm = normalizeChannel(v);
          if (norm) set.add(norm);
        } else if (key === "region" && (v === "overseas" || v === "해외" || v === "✈️ 해외")) {
          set.add("해외"); // 기존 ?region=overseas 링크 호환 — 지역 필터의 '해외' 선택
        } else {
          set.add(v);
        }
      });
    });
  }

  function syncURL() {
    var p = new URLSearchParams();
    if (state.q) p.set("q", state.q);
    if (state.channels.size) p.set("ch", Array.from(state.channels).join(","));
    if (state.categories.size) p.set("cat", Array.from(state.categories).join(","));
    if (state.types.size) p.set("type", Array.from(state.types).join(","));
    if (state.regions.size) p.set("region", Array.from(state.regions).join(","));
    if (state.sources.size) p.set("site", Array.from(state.sources).join(","));
    if (state.sort && state.sort !== "cash") p.set("sort", state.sort);
    if (window.BletterI18n && window.BletterI18n.getLang && window.BletterI18n.getLang() !== "ko") p.set("lang", window.BletterI18n.getLang());
    var qs = p.toString();
    var newUrl = location.pathname + (qs ? "?" + qs : "") + location.hash;
    try { history.replaceState(null, "", newUrl); } catch (e) { /* file:// 등 */ }
  }

  /* ---------------------------------------------------------- filter */
  function regionMatches(item, r) {
    if (r === "해외") return !!item._overseas; // 지역 필터의 '해외' 옵션 = 해외 캠페인
    var regs = item.regions || [];
    if (regs.indexOf(r) !== -1) return true;
    if (r !== "전국" && r !== "재택" && regs.indexOf("전국") !== -1) return true;
    return false;
  }
  function selectedRegionMatch(item) {
    if (!state.regions.size) return true;
    var sel = Array.from(state.regions);
    for (var i = 0; i < sel.length; i++) {
      if (regionMatches(item, sel[i])) return true;
    }
    return false;
  }

  // 검색어 보조 사전 — 나라 이름으로 치면 대표 도시도 함께 찾는다 (예: "일본" → 도쿄·오사카·교토…)
  var QUERY_ALIAS = {
    "일본": ["도쿄", "오사카", "교토", "후쿠오카", "삿포로", "오키나와", "나고야"],
    "베트남": ["다낭", "하노이", "호치민", "나트랑", "푸꾸옥"],
    "태국": ["방콕", "치앙마이", "푸켓", "파타야"],
    "인도네시아": ["발리", "자카르타"],
    "말레이시아": ["쿠알라룸푸르", "코타키나발루"],
    "필리핀": ["세부", "보라카이", "마닐라"],
    "대만": ["타이베이", "가오슝"],
    "중국": ["상하이", "베이징", "칭다오", "홍콩", "마카오"],
    "유럽": ["파리", "런던", "로마", "바르셀로나", "프라하", "스위스", "독일", "체코", "이탈리아", "스페인"],
    "미국": ["뉴욕", "LA", "라스베가스", "하와이", "괌", "사이판"],
    "호주": ["시드니", "멜버른"],
    "동남아": ["베트남", "태국", "필리핀", "발리", "다낭", "방콕", "세부"],
    "글로벌": ["샤오홍슈", "해외"],
    "해외": ["해외여행", "esim", "usim", "구매대행"]
  };

  var qTokenCache = { q: null, groups: [] };
  function queryGroups() {
    if (qTokenCache.q !== state.q) {
      qTokenCache.q = state.q;
      var toks = state.q ? state.q.toLowerCase().split(/\s+/).filter(Boolean) : [];
      qTokenCache.groups = toks.map(function (t) {
        var al = QUERY_ALIAS[t] || [];
        var arr = [t];
        for (var i = 0; i < al.length; i++) arr.push(String(al[i]).toLowerCase());
        return arr;
      });
    }
    return qTokenCache.groups;
  }

  // skip: facet 계산할 때 자기 자신 그룹의 선택을 빼기 위한 키("channels"·"types"·"categories"·"regions"·"sources")
  function matches(item, skip) {
    if (state.q) {
      var groups = queryGroups();
      for (var i = 0; i < groups.length; i++) {
        var g = groups[i], found = false;
        for (var a = 0; a < g.length; a++) {
          if (item._hay.indexOf(g[a]) !== -1) { found = true; break; }
        }
        if (!found) return false;
      }
    }
    if (skip !== "channels" && state.channels.size) {
      var ch = item.channels || [];
      var chOk = false;
      for (var j = 0; j < ch.length; j++) { if (state.channels.has(ch[j])) { chOk = true; break; } }
      if (!chOk) return false;
    }
    if (skip !== "types" && state.types.size) {
      var ty = item.types || [];
      var tyOk = false;
      for (var k = 0; k < ty.length; k++) { if (state.types.has(ty[k])) { tyOk = true; break; } }
      if (!tyOk) return false;
    }
    if (skip !== "categories" && state.categories.size && !state.categories.has(item.category || "기타")) return false;
    if (skip !== "regions" && !selectedRegionMatch(item)) return false;
    if (skip !== "sources" && state.sources.size && !state.sources.has(item.source)) return false;
    return true;
  }

  function cmpDeadline(a, b) {
    var da = a.deadline || "9999-12-31", db = b.deadline || "9999-12-31";
    if (da !== db) return da < db ? -1 : 1;
    return 0;
  }
  function popularity(item) {
    var ap = item.applicants || 0;
    var rc = item.recruit || 0;
    return ap + (rc > 0 ? Math.min(ap / rc, 300) : 0);
  }
  var SORTERS = {
    deadline: function (a, b) { return cmpDeadline(a, b) || (popularity(b) - popularity(a)) || ((b.reward || 0) - (a.reward || 0)); },
    popular: function (a, b) { return (popularity(b) - popularity(a)) || ((b.reward || 0) - (a.reward || 0)) || cmpDeadline(a, b); },
    latest: function (a, b) {
      var sa = a.firstSeen || "", sb = b.firstSeen || "";
      if (sa !== sb) return sa < sb ? 1 : -1;
      if (a._idNum !== b._idNum) return b._idNum - a._idNum;
      return cmpDeadline(a, b);
    },
    // 경쟁률 낮은순 — 신청·모집 숫자가 없는 건은 맨 뒤로
    ratio: function (a, b) {
      var ra = ratioOf(a), rb = ratioOf(b);
      if (ra == null && rb == null) return (popularity(b) - popularity(a)) || cmpDeadline(a, b);
      if (ra == null) return 1;
      if (rb == null) return -1;
      if (ra !== rb) return ra - rb;
      return cmpDeadline(a, b);
    },
    // 수익 높은순 — 원고료("원")·포인트("P")를 같은 돈으로 합쳐 큰 순. 제공내역 가치·제공형은 맨 뒤로
    cash: function (a, b) {
      var ra = moneyReward(a), rb = moneyReward(b);
      if (ra !== rb) return rb - ra;
      return (popularity(b) - popularity(a)) || cmpDeadline(a, b);
    },
    // 예전 '포인트 높은순'(sort=reward) 링크 호환 — 통합 정렬과 같은 기준
    reward: function (a, b) { return SORTERS.cash(a, b); }
  };

  /* ---------------------------------------------------------- render */
  function apply(options) {
    options = options || {};
    var prevRendered = rendered;
    var sortFn = SORTERS[state.sort] || SORTERS.cash;
    FILTERED = ALL.filter(function (c) { return matches(c) && (state.showApplied || !isAppliedHidden(c)); });
    FILTERED.sort(sortFn);

    var grid = $("#cardGrid");
    grid.innerHTML = "";
    rendered = 0;
    houseInserted = false;
    syncURL();
    syncChipStates();
    syncAppliedControls();
    applyFacetCounts();
    updateSummary();
    renderActiveFilters();
    updateFilterToggleCount();

    var empty = $("#emptyState");
    if (FILTERED.length === 0) {
      empty.hidden = false;
      $("#loadMoreWrap").hidden = true;
      var hiddenMatch = state.showApplied ? 0 : ALL.filter(function (c) { return matches(c) && isAppliedHidden(c); }).length;
      if (hiddenMatch > 0) {
        $("#emptyTitle").textContent = "모두 지원 완료로 숨겨져 있어요";
        $("#emptyDesc").textContent = "‘지원 완료 포함’을 켜면 숨긴 캠페인 " + fmt(hiddenMatch) + "건을 다시 볼 수 있어요.";
      } else {
        $("#emptyTitle").textContent = state.q ? '“' + state.q + '”에 맞는 협업 캠페인이 없어요' : "조건에 맞는 협업 캠페인이 없어요";
        $("#emptyDesc").textContent = "검색어를 바꾸거나 필터를 줄여서 다시 찾아보세요.";
      }
      return;
    }
    empty.hidden = true;
    renderChunk(options.keepRendered ? Math.max(PAGE_SIZE, prevRendered) : PAGE_SIZE);
    if (options.scrollToResults) {
      var res = $("#results");
      if (res && res.scrollIntoView) res.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }

  function updateSummary() {
    var el = $("#resultSummary");
    if (!el) return;
    var total = visibleList().length;
    var html = '캠페인 <strong class="rs-num">' + fmt(FILTERED.length) + "</strong>";
    if (state.q) html += ' <span class="rs-q">· “' + escapeHtml(state.q) + '”</span>';
    if (total !== FILTERED.length) html += ' <span class="result-of">/ 전체 ' + fmt(total) + "</span>";
    el.innerHTML = html;
  }

  function renderActiveFilters() {
    var wrap = $("#activeFilters");
    wrap.innerHTML = "";
    function add(label, group, value) {
      var chip = document.createElement("span");
      chip.className = "active-chip";
      chip.innerHTML = "<span>" + escapeHtml(label) + '</span><button type="button" aria-label="필터 제거" data-group="' + group + '" data-value="' + escapeAttr(value) + '">×</button>';
      wrap.appendChild(chip);
    }
    if (state.q) add('검색어 "' + state.q + '"', "q", "");
    state.channels.forEach(function (v) { add("채널: " + channelLabel(v), "channels", v); });
    state.categories.forEach(function (v) { add("카테고리: " + v, "categories", v); });
    state.types.forEach(function (v) { add("유형: " + v, "types", v); });
    state.regions.forEach(function (v) { add("지역: " + v, "regions", v); });
    state.sources.forEach(function (v) { add("사이트: " + (sourceNames[v] || v), "sources", v); });
  }

  function updateFilterToggleCount() {
    var n = state.channels.size + state.types.size + state.regions.size + state.sources.size + state.categories.size;
    var map = [["categories", state.categories], ["types", state.types], ["regions", state.regions], ["sources", state.sources]];
    map.forEach(function (pair) {
      var el = $('.fdrop-count[data-count="' + pair[0] + '"]');
      if (!el) return;
      if (pair[1].size > 0) { el.textContent = String(pair[1].size); el.hidden = false; }
      else { el.hidden = true; }
    });
    var reset = $("#resetFilters");
    if (reset) reset.hidden = (n === 0 && !state.q);
    // 모바일 검색창 우측 필터 토글 아이콘의 활성 개수 배지 (카테고리·유형·지역·사이트)
    var toolCount = state.categories.size + state.types.size + state.regions.size + state.sources.size;
    var tgl = $("#filterToggle");
    if (tgl) {
      var badge = $("#filterToggleCount");
      if (badge) { badge.textContent = String(toolCount); badge.hidden = toolCount === 0; }
      tgl.classList.toggle("has-filters", toolCount > 0);
    }
  }

  // 카드 상단에 절제된 브랜드명을 보여 주기 위한 추출 (데이터에 brand 필드가 없어 제목에서 유추)
  function brandOf(item) {
    var title = String(item.title || "").trim();
    var generic = /(구매평|제품|배송형|방문형|기자단|릴스|블로그|인스타|유튜브|틱톡|클립|서울|경기|인천|부산|대구|대전|광주|울산|세종|강원|충북|충남|전북|전남|경북|경남|제주|재택|전국)/;
    var m = /^\[([^\]]{1,28})\]/.exec(title);
    if (m) {
      var inner = m[1].trim();
      if (inner && !generic.test(inner) && !/(동|구|시|군|읍|면)$/.test(inner)) return inner;
    }
    var cleaned = title.replace(/\[[^\]]*\]/g, " ").replace(/\s+/g, " ").trim();
    var tokens = cleaned.split(/\s+/).filter(Boolean);
    var first = tokens[0] || "";
    if (/^(유한회사|주식회사|㈜|\(주\))$/.test(first)) {
      return tokens[1] || item.site || "";
    }
    // 'SAI OBJET' 처럼 짧은 영문 두 단어 브랜드
    if (/^[A-Z0-9&.]{2,5}$/.test(first) && tokens[1] && tokens[1].length <= 10 && /^[A-Za-z0-9&.]+$/.test(tokens[1])) {
      return first + " " + tokens[1];
    }
    if (first && !/(동|구|시|군|읍|면)$/.test(first) && first.length >= 2 && first.length <= 16) return first;
    return item.site || "";
  }

  function createCard(item, idx) {
    var tpl = $("#cardTemplate");
    var node = tpl.content.firstElementChild.cloneNode(true);
    node.dataset.id = item.id;
    var thumb = $(".card-thumb", node);
    var img = $("img", thumb);
    var fb = $(".thumb-fallback", thumb);
    thumb.href = item.url;
    thumb.setAttribute("aria-label", item.title + " 원본 사이트에서 보기");

    if (item.image) {
      img.src = item.image;
      img.alt = "";
      img.addEventListener("error", function () { thumb.classList.add("img-fallback"); });
      img.addEventListener("load", function () { thumb.classList.remove("img-fallback"); });
    } else {
      thumb.classList.add("img-fallback");
    }
    fb.textContent = (item.site || "브레터").slice(0, 2);

    // 좌측 하단: D-5 / 오늘 마감 / 상시 (화이트 반투명 칩)
    var dd = ddayInfo(item);
    var ddEl = $(".thumb-dday", thumb);
    if (dd) {
      ddEl.textContent = dd.text;
      if (dd.cls) ddEl.classList.add(dd.cls);
    } else { ddEl.style.display = "none"; }

    // 우측 하단: 돈(원고료·포인트 구분 없이)은 모두 ₩ 금액 하나로 통일 — 가치/금액 없음은 제공형으로 구분
    var rewardEl = $(".thumb-reward", thumb);
    var rw = item.reward || 0;
    var unit = rewardUnitOf(item);
    var isMoney = rw > 0 && (unit === "원" || unit === "P");
    var rk = item.rewardKind || "";
    if (isMoney) {
      rewardEl.textContent = "₩" + fmt(rw);
      rewardEl.classList.add("is-money");
      rewardEl.title = "수익 ₩" + fmt(rw);
    } else if (rk === "원고료 제안 가능") {
      rewardEl.textContent = "제안 가능";
      rewardEl.classList.add("thumb-source");
    } else {
      rewardEl.textContent = "제공형";
      rewardEl.classList.add("thumb-source");
    }

    var brandEl = $(".card-brand", node);
    var brand = brandOf(item);
    if (brand && brand === String(item.title || "").trim()) brand = "";
    if (!brand) brand = item.site || "브레터";
    brandEl.textContent = brand;
    brandEl.title = brand;

    var channelEl = $(".card-channel", node);
    var chLabels = (item.channels || []).map(channelLabel);
    var chText = chLabels.slice(0, 2).join(" · ");
    if (chText) { channelEl.textContent = chText; channelEl.title = chLabels.join(" · "); }
    else if (item.site) { channelEl.textContent = item.site; }
    else { channelEl.style.display = "none"; }

    var titleA = $(".card-title a", node);
    titleA.textContent = item.title;
    titleA.href = item.url;
    titleA.setAttribute("title", item.titleOriginal ? (item.title + " / " + item.titleOriginal) : item.title);

    // 3줄: 모집 15명 · 신청 184명 + 우측 구석 캠페인 번호(#1611856 · 클릭 시 복사)
    var statEl = $(".card-stat", node);
    var statParts = [];
    if (item.recruit != null) statParts.push("모집 " + fmt(item.recruit) + "명");
    if (item.applicants != null) statParts.push("신청 " + fmt(item.applicants) + "명");
    var statText = statParts.join(" · ");
    var shortId = shortCampaignId(item.id);
    statEl.innerHTML = "";
    if (statText) {
      var statSpan = document.createElement("span");
      statSpan.className = "card-stat-text";
      statSpan.textContent = statText;
      statEl.appendChild(statSpan);
    }
    if (shortId) {
      var idBtn = document.createElement("button");
      idBtn.type = "button";
      idBtn.className = "card-id";
      idBtn.dataset.copy = shortId;
      idBtn.textContent = shortId;
      idBtn.title = "캠페인 번호 복사";
      idBtn.setAttribute("aria-label", "캠페인 번호 복사");
      statEl.appendChild(idBtn);
    }
    if (!statEl.children.length) statEl.style.display = "none";

    // 4줄(데스크톱): 수익은 ₩ 금액 하나로 · 제공형은 '제공형' 태그 + 지원하기 테두리 버튼
    //  결제 후 리뷰(페이백) 캠페인은 금액/태그 바로 앞에 다크 잉크 '페이백' 태그 — 금액 카드에서는 '수익 확정' 자리를 대신한다.
    var noteEl = $(".card-reward-note", node);
    if (item._payback) {
      var tagPayback = document.createElement("span");
      tagPayback.className = "rk-tag rk-payback";
      tagPayback.textContent = "페이백";
      tagPayback.title = "결제 후 리뷰(페이백·구매형·구매평) 캠페인";
      noteEl.appendChild(tagPayback);
    }
    if (isMoney) {
      if (!item._payback) {
        var tagMoney = document.createElement("span");
        tagMoney.className = "rk-tag rk-paid";
        tagMoney.textContent = "수익 확정";
        noteEl.appendChild(tagMoney);
      }
      var amtEl = document.createElement("span");
      amtEl.className = "card-amount";
      amtEl.textContent = "₩" + fmt(rw);
      noteEl.appendChild(amtEl);
    } else if (rk === "원고료 제안 가능") {
      var tagOffer = document.createElement("span");
      tagOffer.className = "rk-tag rk-offer";
      tagOffer.textContent = "제안 가능";
      noteEl.appendChild(tagOffer);
    } else {
      var tagGift = document.createElement("span");
      tagGift.className = "rk-tag rk-gift";
      tagGift.textContent = "제공형";
      noteEl.appendChild(tagGift);
    }
    if (item.offer) noteEl.title = item.offer;

    var applyEl = $(".card-apply", node);
    if (item.url) {
      applyEl.href = item.url;
      applyEl.setAttribute("aria-label", item.title + " 원본 사이트에서 지원하기");
    } else {
      applyEl.style.display = "none";
    }

    // 카드 우상단 [지원 완료] — 로그인: 기록 후 목록에서 숨김 / 기록이 있으면 [기록 취소] 배지
    var doneBtn = $(".card-done", node);
    if (doneBtn) {
      var rec = appliedApi() && appliedApi().get(item.id);
      if (rec) {
        node.dataset.applied = "1";
        doneBtn.classList.add("is-applied");
        doneBtn.setAttribute("aria-pressed", "true");
        doneBtn.title = "지원 완료 기록 취소";
        doneBtn.setAttribute("aria-label", "지원 완료 기록 취소");
        doneBtn.innerHTML = '<span class="card-done-label">기록 취소</span>';
      } else {
        doneBtn.setAttribute("aria-pressed", "false");
        doneBtn.title = "지원 완료로 기록하고 목록에서 숨기기";
        doneBtn.setAttribute("aria-label", "지원 완료로 기록하고 목록에서 숨기기");
        doneBtn.innerHTML = '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg><span class="card-done-label">지원 완료</span>';
      }
    }

    // 결제 후 리뷰(페이백·구매형·구매평) 캠페인 — 삭제·숨김 없이, 우하단 금액/포인트 칩 바로 앞(왼쪽)에 다크 잉크 '페이백' 칩을 나란히 붙인다
    if (item._payback) {
      var pb = document.createElement("span");
      pb.className = "thumb-badge thumb-payback";
      pb.textContent = "페이백";
      pb.title = "결제 후 리뷰(페이백·구매형·구매평) 캠페인";
      var rewardsEl = $(".thumb-rewards", thumb);
      if (rewardsEl) rewardsEl.insertBefore(pb, rewardsEl.firstChild);
      else thumb.appendChild(pb);
      node.dataset.payback = "1";
    }

    return node;
  }

  /* ── 브랜드 광고·등록 네이티브 하우스 카드 ─────────────────────────
     - 팝업·상단 고정 배너 없이 캠페인 그리드 안에 일반 카드와 같은 결로 1장.
     - CFG.houseCard 값만 바꾸면 실제 유료 스폰서 카드로 바로 교체된다.
     - 결과가 insertAfter건 이상일 때, 그 insertAfter번째 카드 뒤에 1회만 삽입.
       (모바일 2열 6줄 아래 · 데스크톱 4열 3줄 아래 — 검색 결과가 적으면 숨김) */
  function houseCardConfig() {
    var hc = CFG.houseCard;
    if (!hc || !hc.enabled || !hc.title) return null;
    var href = String(hc.href || "").trim();
    if (!href) return null;
    var insertAfter = parseInt(hc.insertAfter, 10);
    if (!(insertAfter > 0)) insertAfter = 12;
    return {
      badge: String(hc.badge || ""),
      eyebrow: String(hc.eyebrow || "브랜드 광고·등록"),
      title: String(hc.title || ""),
      body: String(hc.body || ""),
      cta: String(hc.cta || ""),
      href: href,
      insertAfter: insertAfter,
      external: !!hc.external,
      sponsored: !!hc.sponsored,
      image: String(hc.image || ""),
      ariaLabel: String(hc.ariaLabel || "")
    };
  }

  function createHouseCard(hc) {
    var a = document.createElement("a");
    a.className = "card card-house";
    a.href = hc.href;
    if (hc.external) {
      a.target = "_blank";
      a.rel = "noopener noreferrer" + (hc.sponsored ? " sponsored" : "");
    } else if (hc.sponsored) {
      a.rel = "sponsored";
    }
    var ctaLabel = hc.cta.replace(/[→↗>\s]+$/g, "").trim();
    a.setAttribute("aria-label", hc.ariaLabel || [hc.eyebrow, hc.title, ctaLabel].filter(Boolean).join(" — "));
    a.setAttribute("data-house-card", "1");

    var visual = document.createElement("span");
    visual.className = "card-house-visual";
    visual.setAttribute("aria-hidden", "true");
    if (hc.image) {
      var img = document.createElement("img");
      img.className = "card-house-img";
      img.src = hc.image;
      img.alt = "";
      img.loading = "lazy";
      img.decoding = "async";
      img.setAttribute("referrerpolicy", "no-referrer");
      visual.appendChild(img);
    } else {
      var mark = document.createElement("span");
      mark.className = "card-house-mark";
      mark.textContent = "B";
      visual.appendChild(mark);
    }
    if (hc.badge) {
      var badge = document.createElement("span");
      badge.className = "card-house-badge";
      badge.textContent = hc.badge;
      visual.appendChild(badge);
    }
    var arrow = document.createElement("span");
    arrow.className = "card-house-arrow";
    arrow.textContent = "↗";
    visual.appendChild(arrow);
    if (hc.eyebrow) {
      var eyebrow = document.createElement("span");
      eyebrow.className = "card-house-eyebrow";
      eyebrow.textContent = hc.eyebrow;
      visual.appendChild(eyebrow);
    }

    var body = document.createElement("span");
    body.className = "card-house-body";
    var title = document.createElement("strong");
    title.className = "card-house-title";
    title.textContent = hc.title;
    body.appendChild(title);
    if (hc.body) {
      var text = document.createElement("span");
      text.className = "card-house-text";
      text.textContent = hc.body;
      body.appendChild(text);
    }
    var foot = document.createElement("span");
    foot.className = "card-house-foot";
    var meta = document.createElement("span");
    meta.className = "card-house-meta";
    meta.textContent = CFG.siteNameEn || CFG.siteName || "Bletter";
    meta.setAttribute("aria-hidden", "true");
    foot.appendChild(meta);
    if (hc.cta) {
      var cta = document.createElement("span");
      cta.className = "card-house-cta";
      cta.textContent = hc.cta;
      foot.appendChild(cta);
    }
    body.appendChild(foot);

    a.appendChild(visual);
    a.appendChild(body);
    return a;
  }

  function renderChunk(chunkSize) {
    var grid = $("#cardGrid");
    var frag = document.createDocumentFragment();
    var size = typeof chunkSize === "number" && chunkSize > 0 ? chunkSize : PAGE_SIZE;
    var end = Math.min(FILTERED.length, rendered + size);
    var added = 0;
    var hc = houseCardConfig();
    var houseReady = !!(hc && FILTERED.length >= hc.insertAfter);
    for (var i = rendered; i < end; i++) {
      frag.appendChild(createCard(FILTERED[i], i));
      added++;
      // 그리드 첫 페이지: insertAfter번째 카드 뒤에 네이티브 하우스 카드 1장 (1회만)
      if (houseReady && !houseInserted && (i + 1) === hc.insertAfter) {
        frag.appendChild(createHouseCard(hc));
        houseInserted = true;
      }
      if ((i + 1) % AD_EVERY === 0 && (i + 1) < FILTERED.length) {
        var ad = document.createElement("div");
        ad.className = "ad-slot ad-infeed";
        ad.dataset.ad = "infeed";
        ad.setAttribute("aria-label", "광고 영역");
        frag.appendChild(ad);
      }
    }
    grid.appendChild(frag);
    rendered = end;

    // fill ad slots newly added
    $$(".ad-slot[data-ad]", grid).forEach(function (el) { if (!el.dataset.filled) fillAdSlot(el); });

    var wrap = $("#loadMoreWrap");
    if (rendered < FILTERED.length) {
      wrap.hidden = false;
      $("#loadMoreCount").textContent = fmt(FILTERED.length) + "건 중 " + fmt(rendered) + "건 표시 중";
    } else {
      wrap.hidden = true;
    }
  }

  /* ------------------------------------------------------------- ads */
  // 애드센스·스폰서가 모두 꺼져 있으면 광고 자리를 화면에서 숨긴다 (DOM 구조는 유지).
  function adsActive() {
    var as = CFG.adsense, sp = CFG.sponsor;
    if (sp && sp.enabled && sp.title) return true;
    if (as && as.enabled && as.client && as.slots) {
      return !!(as.slots.top || as.slots.infeed || as.slots.sidebar);
    }
    return false;
  }

  var adsenseLoaded = false;
  function ensureAdsense() {
    if (adsenseLoaded || !CFG.adsense || !CFG.adsense.enabled || !CFG.adsense.client) return;
    adsenseLoaded = true;
    // 정적 HTML <head>에 이미 adsbygoogle.js(소유권 확인 스니펫)가 있으면 중복 주입하지 않는다
    if (document.querySelector('script[src*="adsbygoogle.js"]')) return;
    var s = document.createElement("script");
    s.async = true;
    s.crossOrigin = "anonymous";
    s.src = "https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=" + encodeURIComponent(CFG.adsense.client);
    document.head.appendChild(s);
  }

  function fillAdSlot(el) {
    if (el.dataset.filled) return;
    el.dataset.filled = "1";
    var key = el.dataset.ad;
    // 1) 직접 스폰서 배너(상단 슬롯)
    var sp = CFG.sponsor;
    if (key === "top" && sp && sp.enabled && sp.title) {
      var a = document.createElement("a");
      a.className = "sponsor-card";
      if (sp.link) { a.href = sp.link; a.target = "_blank"; a.rel = "noopener noreferrer sponsored"; } else { a.style.cursor = "default"; }
      a.innerHTML = (sp.image ? '<img src="' + escapeAttr(sp.image) + '" alt="" loading="lazy" referrerpolicy="no-referrer">' : "") +
        '<div><span class="sponsor-label">' + escapeHtml(sp.label || "스폰서") + "</span>" +
        "<strong>" + escapeHtml(sp.title) + "</strong>" +
        (sp.text ? "<span>" + escapeHtml(sp.text) + "</span>" : "") + "</div>";
      el.innerHTML = "";
      el.appendChild(a);
      el.classList.add("ad-filled");
      return;
    }
    // 2) 애드센스
    var as = CFG.adsense;
    var slotId = as && as.slots ? as.slots[key] : "";
    if (as && as.enabled && as.client && slotId) {
      ensureAdsense();
      el.innerHTML = "";
      var ins = document.createElement("ins");
      ins.className = "adsbygoogle";
      ins.style.display = "block";
      ins.dataset.adClient = as.client;
      ins.dataset.adSlot = String(slotId);
      ins.dataset.adFormat = "auto";
      ins.dataset.fullWidthResponsive = "true";
      el.appendChild(ins);
      el.classList.add("ad-filled");
      try { (window.adsbygoogle = window.adsbygoogle || []).push({}); } catch (e) { /* noop */ }
    }
    // 3) 설정 전(또는 이 슬롯용 ID 없음)이면 화면에서 숨긴다
    el.hidden = true;
  }

  /* ----------------------------------------------------------- events */
  function debounce(fn, wait) {
    var t;
    return function () {
      var args = arguments;
      clearTimeout(t);
      t = setTimeout(function () { fn.apply(null, args); }, wait);
    };
  }

  function bindFilterWrap(wrapSel, setKey, inputField) {
    var wrap = $(wrapSel);
    if (!wrap) return;
    wrap.addEventListener("click", function (e) {
      var chip = e.target.closest(".chip");
      if (!chip) return;
      var set = state[setKey];
      if (chip.dataset.all === "1") { set.clear(); apply(); return; }
      var val = chip.dataset.value;
      if (set.has(val)) set.delete(val); else set.add(val);
      apply();
    });
  }

  function bindEvents() {
    var searchInput = $("#searchInput");
    var debouncedApply = debounce(function () {
      state.q = searchInput.value.trim();
      rendered = 0;
      apply();
    }, 140);
    searchInput.addEventListener("input", debouncedApply);
    $("#searchForm").addEventListener("submit", function (e) {
      e.preventDefault();
      state.q = searchInput.value.trim();
      apply({ scrollToResults: true });
    });

    // 모바일 검색창 우측 필터 토글 (카테고리·유형·지역·사이트 드롭다운 묶음 열기/닫기)
    var filterToggle = $("#filterToggle");
    var filterBar = $("#filterBar");
    if (filterToggle && filterBar) {
      filterToggle.addEventListener("click", function () {
        var open = filterBar.classList.toggle("is-open");
        filterToggle.setAttribute("aria-expanded", open ? "true" : "false");
        filterToggle.setAttribute("aria-label", open ? "필터 닫기" : "필터 열기");
      });
    }

    var quickKeywords = $("#quickKeywords");
    if (quickKeywords) {
      quickKeywords.addEventListener("click", function (e) {
        var b = e.target.closest("button[data-keyword]");
        if (!b) return;
        searchInput.value = b.dataset.keyword;
        state.q = b.dataset.keyword;
        apply({ scrollToResults: true });
      });
    }

    bindFilterWrap("#channelFilter", "channels");
    bindFilterWrap("#categoryFilter", "categories");
    bindFilterWrap("#typeFilter", "types");
    bindFilterWrap("#regionFilter", "regions");
    bindFilterWrap("#siteFilter", "sources");

    $("#sortSelect").addEventListener("change", function (e) {
      state.sort = e.target.value === "reward" ? "cash" : e.target.value;
      apply();
    });

    function resetAll() {
      state.q = "";
      state.channels.clear(); state.types.clear(); state.regions.clear(); state.sources.clear(); state.categories.clear();
      searchInput.value = "";
      $("#sortSelect").value = state.sort = "cash"; // 기본 정렬: 수익 높은순
      apply();
    }
    $("#resetFilters").addEventListener("click", resetAll);
    $("#emptyReset").addEventListener("click", resetAll);
    $("#emptyClearQuery").addEventListener("click", function () {
      state.q = "";
      searchInput.value = "";
      apply();
    });

    $("#activeFilters").addEventListener("click", function (e) {
      var btn = e.target.closest("button[data-group]");
      if (!btn) return;
      var g = btn.dataset.group, v = btn.dataset.value;
      if (g === "q") { state.q = ""; searchInput.value = ""; }
      else if (state[g]) state[g].delete(v);
      apply();
    });

    $("#loadMore").addEventListener("click", function () { renderChunk(); });

    // 카드 [지원 완료 · 기록 취소] 버튼 (위임)
    var cardGrid = $("#cardGrid");
    if (cardGrid) {
      cardGrid.addEventListener("click", function (e) {
        var idBtn = e.target.closest ? e.target.closest(".card-id") : null;
        if (idBtn) {
          e.preventDefault();
          e.stopPropagation();
          copyCampaignId(idBtn.dataset.copy || idBtn.textContent || "", idBtn);
          return;
        }
        var btn = e.target.closest ? e.target.closest(".card-done") : null;
        if (!btn) return;
        e.preventDefault();
        e.stopPropagation();
        var card = btn.closest("article.card[data-id]");
        if (!card) return;
        handleCardDone(card.dataset.id);
      });
    }

    // 툴바: [지원 완료 포함] 토글 · [내 지원 내역] 바로 열기
    var toggle = $("#showAppliedToggle");
    if (toggle) {
      toggle.addEventListener("click", function () {
        state.showApplied = !state.showApplied;
        writeShowAppliedPref(state.showApplied); // 다음 접속·새로고침에도 유지
        toggle.setAttribute("aria-pressed", state.showApplied ? "true" : "false");
        apply();
      });
    }
    var openApplied = $("#openAppliedBtn");
    if (openApplied) {
      openApplied.addEventListener("click", function () {
        var A = window.BletterAuth;
        if (A && typeof A.openAccountModal === "function") A.openAccountModal({ applied: true });
      });
    }

    // 지원 완료 기록이 바뀌면(로그인·로그아웃 · 카드 조작 · 마이페이지 조작) 목록을 다시 계산
    document.addEventListener("bletter-applied", function (e) {
      var reason = e && e.detail && e.detail.reason;
      var sig = appliedSignature();
      syncAppliedControls();
      // 복귀 확인 바에 대기 중인 캠페인이 지원 완료가 되었으면 바를 닫고 다시 묻지 않는다
      var pend = readReturnPending();
      if (pend && appliedApi() && appliedApi().get(pend.id)) { clearReturnPending(); hideReturnPrompt(); }
      if (reason === "memo" || sig === lastAppliedSig) return;
      lastAppliedSig = sig;
      apply({ keepRendered: true });
    });
    document.addEventListener("bletter-auth", function (e) {
      var logged = !!(e && e.detail && e.detail.loggedIn);
      if (logged) { if (!urlAppliedExplicit) state.showApplied = readShowAppliedPref(); }
      else state.showApplied = false;
      var sig = appliedSignature();
      syncAppliedControls();
      if (sig !== lastAppliedSig) {
        lastAppliedSig = sig;
        apply({ keepRendered: true });
      }
    });

    // 필터 드롭다운(유형·지역·사이트): 한 번에 하나만 열고, 바깥 클릭·ESC로 닫기
    var drops = $$("details.fdrop");
    drops.forEach(function (d) {
      d.addEventListener("toggle", function () {
        if (d.open) drops.forEach(function (o) { if (o !== d) o.open = false; });
      });
    });
    document.addEventListener("click", function (e) {
      drops.forEach(function (d) { if (d.open && !d.contains(e.target)) d.open = false; });
    });
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape") drops.forEach(function (d) { d.open = false; });
    });

    // to top
    var toTop = $("#toTop");
    window.addEventListener("scroll", function () {
      if (window.scrollY > 700) toTop.hidden = false; else toTop.hidden = true;
    }, { passive: true });
    toTop.addEventListener("click", function () { window.scrollTo({ top: 0, behavior: "smooth" }); });

    // infinite-ish load more via IntersectionObserver
    if ("IntersectionObserver" in window) {
      var io = new IntersectionObserver(function (entries) {
        entries.forEach(function (en) {
          if (en.isIntersecting && rendered < FILTERED.length) {
            renderChunk();
          }
        });
      }, { rootMargin: "500px 0px" });
      io.observe($("#scrollSentinel"));
    }
  }

  /* --------------------------------------------------- about modal --- */
  var aboutModal = null;
  var aboutModalLastFocus = null;

  function legacyCopyText(text) {
    var ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.top = "0";
    ta.style.left = "-9999px";
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    var ok = false;
    try { ok = document.execCommand("copy"); } catch (e) { ok = false; }
    document.body.removeChild(ta);
    return ok;
  }

  function copyTextToClipboard(text) {
    if (navigator.clipboard && window.isSecureContext) {
      return navigator.clipboard.writeText(text).then(
        function () { return true; },
        function () { return legacyCopyText(text); }
      );
    }
    return Promise.resolve(legacyCopyText(text));
  }

  function openAboutModal() {
    if (!aboutModal || !aboutModal.hidden) return;
    aboutModalLastFocus = document.activeElement;
    aboutModal.hidden = false;
    document.body.classList.add("modal-open");
    var closeBtn = $("#aboutModalClose");
    if (closeBtn && closeBtn.focus) closeBtn.focus();
  }

  function closeAboutModal() {
    if (!aboutModal || aboutModal.hidden) return;
    aboutModal.hidden = true;
    document.body.classList.remove("modal-open");
    if (aboutModalLastFocus && aboutModalLastFocus.focus) {
      try { aboutModalLastFocus.focus(); } catch (e) { /* noop */ }
    }
    aboutModalLastFocus = null;
  }

  function initAboutModal() {
    aboutModal = $("#aboutModal");
    if (!aboutModal) return;

    // 소개서는 가이드(guide.html)로 통합되었습니다. (모달은 과거 #about 링크 호환용으로만 유지)
    $$("[data-open-about]").forEach(function (btn) {
      btn.addEventListener("click", function (e) {
        e.preventDefault();
        openAboutModal();
      });
    });

    var closeBtn = $("#aboutModalClose");
    if (closeBtn) closeBtn.addEventListener("click", closeAboutModal);

    // 바깥 배경 클릭 시 닫기 (모달 카드 안쪽 클릭은 무시)
    aboutModal.addEventListener("click", function (e) {
      if (e.target === aboutModal) closeAboutModal();
    });

    // ESC 닫기 + 모달 내부 포커스 가두기
    document.addEventListener("keydown", function (e) {
      if (aboutModal.hidden) return;
      if (e.key === "Escape" || e.key === "Esc") { closeAboutModal(); return; }
      if (e.key === "Tab") {
        var focusables = $$('a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])', aboutModal);
        if (!focusables.length) return;
        var first = focusables[0], last = focusables[focusables.length - 1];
        if (e.shiftKey && (document.activeElement === first || document.activeElement === aboutModal)) {
          e.preventDefault(); last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault(); first.focus();
        }
      }
    });

    // 주소 복사 버튼: 클립보드 복사 + "복사됨!" 피드백 (실패 시 fallback)
    var copyBtn = $("#copyEmailBtn");
    var copyStatus = $("#copyEmailStatus");
    if (copyBtn) {
      var copyLabelEl = copyBtn.querySelector(".js-copy-label");
      var copyLabel = copyLabelEl || copyBtn;
      var originalLabel = copyLabel.textContent;
      var resetTimer = null;
      copyBtn.addEventListener("click", function () {
        var email = CFG.contactEmail || copyBtn.dataset.copyEmail || "";
        if (!email) return;
        copyTextToClipboard(email).then(function (ok) {
          if (resetTimer) clearTimeout(resetTimer);
          if (ok) {
            copyLabel.textContent = "복사됨!";
            copyBtn.classList.add("is-copied");
            if (copyStatus) copyStatus.textContent = email + " 주소가 클립보드에 복사되었습니다.";
          } else {
            copyLabel.textContent = originalLabel;
            copyBtn.classList.remove("is-copied");
            if (copyStatus) copyStatus.textContent = "자동 복사가 되지 않았어요. " + email + " 를 직접 선택해 복사해 주세요.";
          }
          resetTimer = setTimeout(function () {
            copyLabel.textContent = originalLabel;
            copyBtn.classList.remove("is-copied");
            if (copyStatus) copyStatus.textContent = "";
          }, 2200);
        });
      });
    }

    // 기존 링크(#about)로 들어온 경우 바로 모달을 열어 준다.
    if (location.hash === "#about") openAboutModal();
  }

  /* ------------------------------------------- 비로그인 캠페인 지원 횟수 제한
     - 로그인 전에는 서로 다른 캠페인 3개까지 원본 사이트로 바로 이동
     - 4번째 새 캠페인부터는 auth.js 로그인/가입 모달로 부드럽게 유도 (이미 센 캠페인 재클릭은 허용) */
  var GUEST_APPLY_KEY = "bletter_guest_applied_ids";
  var GUEST_APPLY_LIMIT = 3;
  var GUEST_APPLY_MSG = "무료 가입하고 계속 지원해 보세요! 찜한 캠페인·지원 내역·마감 알림까지 자동 저장되고, 가입하면 1,000P를 드려요. 친구 초대 코드를 입력하면 나도 친구도 1,000P씩 받아요.";
  function readGuestAppliedIds() {
    try {
      var raw = localStorage.getItem(GUEST_APPLY_KEY);
      var arr = raw ? JSON.parse(raw) : [];
      if (!Array.isArray(arr)) return [];
      return arr.map(function (v) { return String(v); });
    } catch (e) { return []; }
  }
  function saveGuestAppliedIds(ids) {
    try { localStorage.setItem(GUEST_APPLY_KEY, JSON.stringify(ids)); } catch (e) { /* 저장 불가 환경은 기존처럼 이동 */ }
  }
  function guardGuestApply(e) {
    if (e.defaultPrevented) return;
    if (e.button != null && e.button !== 0) return;
    var a = e.target && e.target.closest ? e.target.closest("a[href]") : null;
    if (!a) return;
    var card = a.closest("article.card[data-id]");
    if (!card) return;
    var id = String(card.dataset.id || "");
    if (!id) return;
    var A = window.BletterAuth;
    if (A && typeof A.isLoggedIn === "function" && A.isLoggedIn()) return;
    var ids = readGuestAppliedIds();
    if (ids.indexOf(id) !== -1) return;
    if (ids.length < GUEST_APPLY_LIMIT) {
      ids.push(id);
      saveGuestAppliedIds(ids);
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    if (A && typeof A.openAuthModal === "function") A.openAuthModal("login", GUEST_APPLY_MSG);
  }
  function bindGuestApplyLimit() {
    document.addEventListener("click", guardGuestApply, true);
  }

  /* ------------------------------------------------------------- init */
  function init() {
    applyConfig();
    // 광고 설정이 켜져 있을 때만 광고 슬롯을 화면에 노출한다.
    document.documentElement.classList.toggle("ads-on", adsActive());
    bindEvents();
    bindGuestApplyLimit();
    initReturnPrompt();
    syncAppliedControls();
    initAboutModal();
    // 정적 광고 슬롯(상단·사이드바) 채우기 — 설정 전이면 숨김
    $$(".ad-slot[data-ad]").forEach(function (el) { fillAdSlot(el); });
    loadData();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
