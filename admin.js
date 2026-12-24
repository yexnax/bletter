/* =========================================================
   브레터 관리자 콘솔 (bletter.kr/admin.html)
   - 비공개 페이지: noindex, 공개 헤더/푸터/사이트맵에 링크 없음
   - 권한 판정은 오직 DB(프로필 role === 'admin' + RPC/RLS 의 public.is_admin())으로만 한다.
     코드에 관리자 이메일·비밀키 등 개인 정보를 하드코딩하지 않습니다.
   - 데이터
       · 가입자      : supabase.rpc("admin_list_members")                (SECURITY DEFINER · is_admin() 가드)
       · 브랜드 신청 : from("brand_inquiries")                           (RLS: 관리자만 SELECT)
       · 신고        : from("lounge_reports") + lounge_posts 임베드      (RLS: 관리자만 전체 SELECT)
       · 라운지 글   : from("lounge_posts") + profiles(nickname) 임베드   (RLS: 관리자만 전체 SELECT)
       · 포인트 내역 : supabase.rpc("admin_list_ledger", { p_limit: 100 }) (SECURITY DEFINER · is_admin() 가드)
       · 쓰기        : 전부 SECURITY DEFINER RPC (is_admin() 가드)
           admin_adjust_points / admin_update_brand_inquiry / admin_set_post_visibility / admin_resolve_report
   - 모든 사용자 데이터는 textContent / DOM 노드로만 렌더링한다. (innerHTML 금지)
   ========================================================= */
(function () {
  "use strict";

  var A = window.BletterAuth || null;
  var sb = A && A.client ? A.client : null;

  var SITE_BASE = "https://bletter.kr";
  var BIZ_BASE = "https://business.bletter.kr";

  var state = {
    view: "loading",       // loading | login | denied | admin
    loading: false,
    loadedOnce: false,
    members: [],
    inquiries: [],
    reports: [],
    posts: [],
    postTotal: 0,
    ledger: [],
    tab: "members",
    memberFilter: "all",   // all | on | admin
    memberQuery: "",
    brandFilter: "all",    // all | new | replied | active | done | hold
    postFilter: "all",     // all | together | swap | talk
    updatedAt: null
  };

  var TAB_DEFS = [
    { id: "members", tabId: "tabMembers", panelId: "admPanelMembers" },
    { id: "brands", tabId: "tabBrands", panelId: "admPanelBrands" },
    { id: "lounge", tabId: "tabLounge", panelId: "admPanelLounge" },
    { id: "ledger", tabId: "tabLedger", panelId: "admPanelLedger" },
    { id: "map", tabId: "tabMap", panelId: "admPanelMap" }
  ];

  var KST_FMT = new Intl.DateTimeFormat("ko-KR", {
    timeZone: "Asia/Seoul",
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23"
  });

  var CATEGORY_LABELS = {
    beauty: "뷰티", fashion: "패션", food: "푸드",
    lifestyle: "라이프", tech: "테크", travel: "여행"
  };
  var REGION_LABELS = {
    seoul: "서울", gyeonggi: "경기", incheon: "인천",
    nationwide: "전국", online: "온라인"
  };
  var RATE_LABELS = {
    "": "미설정",
    negotiable: "협의 가능",
    under_100k: "10만 원 이하",
    "100k_300k": "10~30만 원",
    "300k_500k": "30~50만 원",
    over_500k: "50만 원 이상"
  };

  var BRAND_STATUS = {
    new: { label: "새 신청", emoji: "📮", badge: "adm-badge-peach" },
    replied: { label: "답변함", emoji: "💬", badge: "adm-badge-sky" },
    active: { label: "진행 중", emoji: "🚀", badge: "adm-badge-butter" },
    done: { label: "완료", emoji: "✅", badge: "adm-badge-mint" },
    hold: { label: "보류", emoji: "⏸️", badge: "adm-badge-muted" }
  };
  var BRAND_STATUS_KEYS = ["new", "replied", "active", "done", "hold"];

  var REPORT_STATUS = {
    pending: { label: "대기", emoji: "🟠", badge: "adm-badge-peach" },
    resolved: { label: "처리완료", emoji: "✅", badge: "adm-badge-mint" }
  };

  var POST_STATUS = {
    open: { label: "공개", emoji: "🟢", badge: "adm-badge-mint" },
    closed: { label: "마감", emoji: "⚪", badge: "adm-badge-muted" },
    hidden: { label: "숨김", emoji: "🙈", badge: "adm-badge-peach" },
    deleted: { label: "삭제됨", emoji: "🗑️", badge: "adm-badge-muted" }
  };

  var LOUNGE_CATEGORIES = {
    together: { label: "동행·촬영", emoji: "📸" },
    swap: { label: "교환·쉐어", emoji: "🔁" },
    daily: { label: "라운지 톡 · 일상", emoji: "☕" },
    talk: { label: "라운지 톡 · 자유", emoji: "💬" }
  };
  var POST_FILTERS = [
    { id: "all", label: "전체", emoji: "🍃" },
    { id: "together", label: "동행·촬영", emoji: "📸" },
    { id: "swap", label: "교환·쉐어", emoji: "🔁" },
    { id: "talk", label: "라운지 톡", emoji: "☕" }
  ];

  var LEDGER_LABELS = {
    signup_bonus: "가입 웰컴",
    referral_bonus: "친구 초대",
    daily_checkin: "오늘의 레터",
    streak_bonus: "연속 출석 보너스",
    post_fee: "글 작성 수수료",
    post_bump: "글 끌어올리기",
    reward_escrow: "보상 에스크로",
    reward_refund: "보상 반환",
    reward_payout: "보상 지급",
    reward_shop: "보상 상점",
    report_reward: "신고 보상",
    helper_reward: "도움 보상",
    tip_shared: "팁 공유",
    admin_grant: "운영자 지급",
    admin_adjust: "운영자 조정",
    popular_campaign_early: "인기 캠페인 조기"
  };

  /* 실제 저장소(yexnax/bletter · yexnax/bletter-business)에 존재하는 페이지만 기재 */
  var PAGE_MAP = [
    {
      id: "creator", emoji: "🍞", title: "크리에이터 서비스", sub: "bletter.kr", tone: "butter",
      items: [
        { emoji: "🏠", name: "메인 — 캠페인 모음", desc: "고원고료 협업 캠페인 검색·필터·수익 높은순", path: "/", url: SITE_BASE + "/" },
        { emoji: "🍃", name: "라운지", desc: "동행·촬영 / 교환·쉐어 / 라운지 톡 + 1:1 채팅", path: "/lounge.html", url: SITE_BASE + "/lounge.html" },
        { emoji: "📚", name: "가이드", desc: "크리에이터 협업 실전 꿀팁 5카드 + 숫자 4칸", path: "/guide.html", url: SITE_BASE + "/guide.html" },
        { emoji: "↪️", name: "소개 (가이드로 이동)", desc: "옛 about.html — 즉시 guide.html로 리다이렉트", path: "/about.html", url: SITE_BASE + "/about.html" },
        { emoji: "🔒", name: "개인정보처리방침", desc: "서비스 운영·애드센스 심사용 필수 정책 페이지", path: "/privacy.html", url: SITE_BASE + "/privacy.html" },
        { emoji: "📄", name: "이용약관", desc: "브레터 서비스 이용 약관", path: "/terms.html", url: SITE_BASE + "/terms.html" },
        { emoji: "🐰", name: "관리자 콘솔 (현재 페이지)", desc: "가입자·브랜드 신청·라운지 신고·포인트·페이지 맵 — 관리자 전용", path: "/admin.html", url: SITE_BASE + "/admin.html" }
      ]
    },
    {
      id: "business", emoji: "🏢", title: "비즈니스 · 광고주", sub: "business.bletter.kr", tone: "peach",
      items: [
        { emoji: "🏢", name: "광고주 메인", desc: "브랜드·광고주 캠페인 등록 안내 랜딩", path: "/", url: BIZ_BASE + "/" },
        { emoji: "✨", name: "브레터 소개 & 노출 방식", desc: "캠페인 노출 구조와 브레터의 강점", path: "/#about", url: BIZ_BASE + "/#about" },
        { emoji: "💳", name: "상품 및 수수료 안내", desc: "캠페인 상품 구성과 수수료 안내", path: "/#pricing", url: BIZ_BASE + "/#pricing" },
        { emoji: "🧭", name: "진행 절차 4단계", desc: "접수 → 검토 → 매칭 → 진행 흐름", path: "/#process", url: BIZ_BASE + "/#process" },
        { emoji: "📋", name: "광고주 필수 확인 사항", desc: "표시·광고 / 환불·취소 / 초상권·2차 활용 / 유지·검수 / 개인정보", path: "/#policy", url: BIZ_BASE + "/#policy" },
        { emoji: "📝", name: "캠페인 등록 신청서 (8단계)", desc: "원클릭 셀프 신청 폼 — Supabase로 바로 접수", path: "/#register", url: BIZ_BASE + "/#register" },
        { emoji: "🤖", name: "business robots.txt", desc: "광고주 사이트 검색엔진 수집 규칙", path: "/robots.txt", url: BIZ_BASE + "/robots.txt" }
      ]
    },
    {
      id: "tech", emoji: "🧩", title: "정책 · 기술 · 데이터", sub: "bletter.kr 정적 리소스", tone: "mint",
      items: [
        { emoji: "🤖", name: "robots.txt", desc: "검색엔진 크롤링 허용 + 사이트맵 위치", path: "/robots.txt", url: SITE_BASE + "/robots.txt" },
        { emoji: "🗺️", name: "sitemap.xml", desc: "검색엔진 제출용 페이지 목록", path: "/sitemap.xml", url: SITE_BASE + "/sitemap.xml" },
        { emoji: "💰", name: "ads.txt", desc: "Google AdSense 판매자 인증 파일", path: "/ads.txt", url: SITE_BASE + "/ads.txt" },
        { emoji: "📦", name: "data/campaigns.json", desc: "전체 캠페인 데이터 (자동 수집 하루 4회)", path: "/data/campaigns.json", url: SITE_BASE + "/data/campaigns.json" },
        { emoji: "📱", name: "manifest.json", desc: "PWA 앱 설치 매니페스트 (0원 PWA)", path: "/manifest.json", url: SITE_BASE + "/manifest.json" },
        { emoji: "⚙️", name: "sw.js", desc: "PWA 서비스워커 — admin.html·admin.js는 캐시 제외", path: "/sw.js", url: SITE_BASE + "/sw.js" }
      ]
    },
    {
      id: "ops", emoji: "🛠️", title: "운영 · 관리 도구", sub: "관리자 전용 바로가기", tone: "lav",
      items: [
        { emoji: "🐰", name: "관리자 콘솔", desc: "지금 보고 있는 관리자 대시보드", path: "/admin.html", url: SITE_BASE + "/admin.html" },
        { emoji: "🗄️", name: "Supabase 대시보드", desc: "프로젝트 jpszwbjqcrklxsxahniy (bletter)", path: "supabase.com/dashboard/project/jpszwbjqcrklxsxahniy", url: "https://supabase.com/dashboard/project/jpszwbjqcrklxsxahniy" },
        { emoji: "🧾", name: "Supabase SQL Editor", desc: "마이그레이션·DB 쿼리 실행", path: "supabase.com/dashboard/project/jpszwbjqcrklxsxahniy/sql/new", url: "https://supabase.com/dashboard/project/jpszwbjqcrklxsxahniy/sql/new" },
        { emoji: "📁", name: "GitHub bletter 저장소", desc: "yexnax/bletter — bletter.kr 소스", path: "github.com/yexnax/bletter", url: "https://github.com/yexnax/bletter" },
        { emoji: "📁", name: "GitHub bletter-business 저장소", desc: "yexnax/bletter-business — business.bletter.kr 소스", path: "github.com/yexnax/bletter-business", url: "https://github.com/yexnax/bletter-business" },
        { emoji: "⚙️", name: "GitHub Actions", desc: "캠페인 크롤링 4회/일 + GitHub Pages 자동 배포", path: "github.com/yexnax/bletter/actions", url: "https://github.com/yexnax/bletter/actions" }
      ]
    }
  ];

  function $(id) { return document.getElementById(id); }

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== null && text !== undefined) n.textContent = String(text);
    return n;
  }

  function clear(node) {
    while (node && node.firstChild) node.removeChild(node.firstChild);
  }

  function fmtNum(n) {
    var v = Number(n || 0);
    if (!isFinite(v)) return "0";
    try { return v.toLocaleString("ko-KR"); } catch (e) { return String(v); }
  }

  function kstParts(iso) {
    if (!iso) return null;
    var d = new Date(iso);
    if (isNaN(d.getTime())) return null;
    var out = {};
    KST_FMT.formatToParts(d).forEach(function (part) { out[part.type] = part.value; });
    if (!out.year || !out.month || !out.day) return null;
    return out;
  }

  function fmtKstDate(iso) {
    var p = kstParts(iso);
    return p ? (p.year + "." + p.month + "." + p.day) : "–";
  }

  function fmtKstDateTime(iso) {
    var p = kstParts(iso);
    return p ? (p.year + "." + p.month + "." + p.day + " " + p.hour + ":" + p.minute) : "–";
  }

  function kstDayKey(iso) {
    var p = kstParts(iso);
    return p ? (p.year + "-" + p.month + "-" + p.day) : "";
  }

  function todayKstKey() {
    return kstDayKey(new Date().toISOString());
  }

  function kstFileStamp() {
    var p = kstParts(new Date().toISOString());
    if (!p) return "export";
    return p.year + p.month + p.day + "-" + p.hour + p.minute;
  }

  function safeHref(url) {
    if (typeof url !== "string") return null;
    var u = url.trim();
    if (!u || u.length > 500) return null;
    return /^https?:\/\//i.test(u) ? u : null;
  }

  function toast(msg) {
    var node = $("admToast");
    if (!node) return;
    node.textContent = String(msg || "");
    node.classList.add("adm-toast-show");
    if (toast._timer) clearTimeout(toast._timer);
    toast._timer = setTimeout(function () { node.classList.remove("adm-toast-show"); }, 2400);
  }

  /* ---------------------------------------------------------- clipboard */
  function copyText(text) {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      return navigator.clipboard.writeText(text).catch(function () { return legacyCopy(text); });
    }
    return new Promise(function (resolve) { legacyCopy(text); resolve(true); });
  }

  function legacyCopy(text) {
    var ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.top = "-1000px";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    var ok = false;
    try { ok = document.execCommand("copy"); } catch (e) { ok = false; }
    document.body.removeChild(ta);
    if (!ok) throw new Error("copy_failed");
    return true;
  }

  /* ------------------------------------------------------------- guard */
  function showGuard(kind) {
    state.view = kind;
    $("admGuard").hidden = false;
    $("admApp").hidden = true;
    $("guardLoading").hidden = kind !== "loading";
    $("guardLogin").hidden = kind !== "login";
    $("guardDenied").hidden = kind !== "denied";
    if (kind === "loading") {
      $("admUpdatedAt").textContent = "불러오는 중…";
    }
    if (kind !== "admin") closeModal(true);
  }

  function showApp() {
    state.view = "admin";
    $("admGuard").hidden = true;
    $("admApp").hidden = false;
  }

  /* ----------------------------------------------------------- auth flow */
  function isAdminProfile(profile) {
    return !!(profile && profile.role === "admin");
  }

  function handleAuth(detail) {
    detail = detail || {};
    var profile = detail.profile || (A && A.getProfile ? A.getProfile() : null);
    if (!detail.loggedIn) {
      state.loadedOnce = false;
      state.members = [];
      state.inquiries = [];
      state.reports = [];
      state.posts = [];
      state.postTotal = 0;
      state.ledger = [];
      showGuard("login");
      return;
    }
    if (isAdminProfile(profile)) {
      showApp();
      if (!state.loadedOnce && !state.loading) loadData();
      return;
    }
    if (profile === null && A && typeof A.refreshProfile === "function") {
      // 프로필 로드가 실패/지연된 경우 한 번 더 확인한 뒤에만 판정한다.
      A.refreshProfile().then(function (p) {
        if (isAdminProfile(p)) { showApp(); if (!state.loadedOnce && !state.loading) loadData(); }
        else showGuard("denied");
      }).catch(function () { showGuard("denied"); });
      return;
    }
    showGuard("denied");
  }

  function checkReady() {
    if (!A || typeof A.isReady !== "function") { showGuard("login"); return; }
    if (!A.isReady()) { showGuard("loading"); return; }
    handleAuth({
      loggedIn: A.isLoggedIn(),
      user: A.getUser(),
      profile: A.getProfile()
    });
  }

  function waitForAuth() {
    showGuard("loading");
    if (A && A.isReady && A.isReady()) { checkReady(); return; }
    var tries = 0;
    var timer = setInterval(function () {
      tries++;
      if (A && A.isReady && A.isReady()) {
        clearInterval(timer);
        checkReady();
      } else if (tries > 120) {
        clearInterval(timer);
        showGuard("login");
      }
    }, 100);
    document.addEventListener("bletter-auth", function () { clearInterval(timer); }, { once: true });
  }

  /* -------------------------------------------------------------- data */
  function loadData() {
    if (!sb || state.loading) return;
    state.loading = true;
    hideError();
    updateRefreshButton();

    var membersReq = sb.rpc("admin_list_members");
    var brandsReq = sb
      .from("brand_inquiries")
      .select("id, created_at, updated_at, status, admin_memo, brand_name, contact_name, email, phone, channels, campaign_type, budget_text, mission, thumbnail_url, payload")
      .order("created_at", { ascending: false })
      .limit(300);
    var reportsReq = sb
      .from("lounge_reports")
      .select("id, post_id, reporter_id, reason, created_at, status, resolved_at, lounge_posts(id, title, category, status, report_count, author_id)")
      .order("created_at", { ascending: false })
      .limit(300);
    var postsReq = sb
      .from("lounge_posts")
      .select("id, author_id, category, title, body, reward_points, escrow_points, status, report_count, bumped_at, created_at, profiles(nickname)", { count: "exact" })
      .order("created_at", { ascending: false })
      .limit(200);
    var ledgerReq = sb.rpc("admin_list_ledger", { p_limit: 100 });

    Promise.all([membersReq, brandsReq, reportsReq, postsReq, ledgerReq]).then(function (results) {
      var mRes = results[0] || {};
      var bRes = results[1] || {};
      var rRes = results[2] || {};
      var pRes = results[3] || {};
      var lRes = results[4] || {};

      state.loading = false;
      updateRefreshButton();

      if (mRes.error || bRes.error || rRes.error || pRes.error || lRes.error) {
        var errs = [mRes.error, bRes.error, rRes.error, pRes.error, lRes.error].filter(Boolean);
        var joined = errs.map(function (e) { return String((e && e.message) || ""); }).join(" | ");
        if (/forbidden/i.test(joined)) { showGuard("denied"); return; }
        var labels = [];
        if (mRes.error) labels.push("가입자");
        if (bRes.error) labels.push("브랜드 신청");
        if (rRes.error) labels.push("신고");
        if (pRes.error) labels.push("라운지 글");
        if (lRes.error) labels.push("포인트 내역");
        showError(labels.join("·") + "을 불러오지 못했어요. (" + joined + ")");
        return;
      }

      state.members = Array.isArray(mRes.data) ? mRes.data : [];
      state.inquiries = Array.isArray(bRes.data) ? bRes.data : [];
      state.reports = Array.isArray(rRes.data) ? rRes.data : [];
      state.posts = Array.isArray(pRes.data) ? pRes.data : [];
      state.postTotal = (typeof pRes.count === "number" && pRes.count >= state.posts.length) ? pRes.count : state.posts.length;
      state.ledger = Array.isArray(lRes.data) ? lRes.data : [];
      state.loadedOnce = true;
      state.updatedAt = new Date().toISOString();

      renderAll();
    }).catch(function (err) {
      state.loading = false;
      updateRefreshButton();
      showError("데이터를 불러오는 중 문제가 생겼어요. (" + String((err && err.message) || err) + ")");
    });
  }

  function refreshLedger() {
    if (!sb) return;
    sb.rpc("admin_list_ledger", { p_limit: 100 }).then(function (res) {
      if (res && !res.error && Array.isArray(res.data)) {
        state.ledger = res.data;
        renderLedger();
        $("tabLedgerCount").textContent = fmtNum(state.ledger.length);
      }
    }).catch(function () { /* 조용히 무시 — 다음 새로고침에 반영 */ });
  }

  function updateRefreshButton() {
    var btn = $("admRefresh");
    if (!btn) return;
    btn.disabled = state.loading;
    btn.textContent = state.loading ? "불러오는 중…" : "↻ 새로고침";
  }

  function showError(text) {
    $("admErrorText").textContent = text;
    $("admError").hidden = false;
  }

  function hideError() {
    $("admError").hidden = true;
  }

  function handleRpcError(error, fallback) {
    var msg = String((error && error.message) || error || "");
    if (/forbidden/i.test(msg)) { showGuard("denied"); return; }
    toast(fallback + " (" + msg + ")");
  }

  /* ------------------------------------------------------------ summary */
  function setStat(id, value, unit) {
    var node = $(id);
    clear(node);
    node.appendChild(document.createTextNode(fmtNum(value)));
    if (unit) node.appendChild(el("small", null, unit));
  }

  function pageMapTotal() {
    var total = 0;
    PAGE_MAP.forEach(function (g) { total += g.items.length; });
    return total;
  }

  function renderSummary() {
    var todayKey = todayKstKey();
    var total = state.members.length;
    var today = state.members.filter(function (m) {
      return kstDayKey(m && m.created_at) === todayKey;
    }).length;
    var on = state.members.filter(function (m) {
      return !!(m && m.accept_brand_proposals);
    }).length;
    var pendingBrands = state.inquiries.filter(function (b) {
      return (b && (b.status || "new")) === "new";
    }).length;
    var pendingReports = state.reports.filter(function (r) {
      return (r && (r.status || "pending")) === "pending";
    }).length;
    var posts = (typeof state.postTotal === "number") ? state.postTotal : state.posts.length;

    setStat("statTotal", total, "명");
    setStat("statToday", today, "명");
    setStat("statOn", on, "명");
    setStat("statPendingBrands", pendingBrands, "건");
    setStat("statPendingReports", pendingReports, "건");
    setStat("statPosts", posts, "개");

    $("tabMembersCount").textContent = fmtNum(total);
    $("tabBrandsCount").textContent = fmtNum(state.inquiries.length);
    $("tabLoungeCount").textContent = fmtNum(state.reports.length);
    $("tabLedgerCount").textContent = fmtNum(state.ledger.length);
    $("tabMapCount").textContent = fmtNum(pageMapTotal());
    $("admUpdatedAt").textContent = "마지막 업데이트 " + fmtKstDateTime(state.updatedAt) + " (KST)";
  }

  /* ------------------------------------------------------------ members */
  function chipList(values, labelMap, className) {
    var wrap = el("div", "adm-chips");
    (Array.isArray(values) ? values : []).forEach(function (v) {
      var label = (labelMap && labelMap[v]) || v;
      if (!label) return;
      wrap.appendChild(el("span", className || "adm-chip", label));
    });
    return wrap;
  }

  function filteredMembers() {
    var q = String(state.memberQuery || "").trim().toLowerCase();
    return state.members.filter(function (m) {
      if (!m) return false;
      if (state.memberFilter === "on" && !m.accept_brand_proposals) return false;
      if (state.memberFilter === "admin" && m.role !== "admin") return false;
      if (!q) return true;
      var nick = String(m.nickname || "").toLowerCase();
      var email = String(m.email || "").toLowerCase();
      var code = String(m.referral_code || "").toLowerCase();
      return nick.indexOf(q) !== -1 || email.indexOf(q) !== -1 || code.indexOf(q) !== -1;
    });
  }

  function renderMemberChips() {
    var box = $("memberFilterChips");
    clear(box);
    var onCount = state.members.filter(function (m) { return m && m.accept_brand_proposals; }).length;
    var adminCount = state.members.filter(function (m) { return m && m.role === "admin"; }).length;
    var defs = [
      { id: "all", label: "전체", emoji: "🐰", count: state.members.length },
      { id: "on", label: "협업 제안 ON", emoji: "💌", count: onCount },
      { id: "admin", label: "관리자", emoji: "🛡️", count: adminCount }
    ];
    defs.forEach(function (d) {
      var btn = el("button", "adm-fchip");
      btn.type = "button";
      btn.setAttribute("data-mfilter", d.id);
      btn.setAttribute("aria-pressed", state.memberFilter === d.id ? "true" : "false");
      btn.appendChild(document.createTextNode(d.emoji + " " + d.label + " "));
      btn.appendChild(el("b", null, fmtNum(d.count)));
      btn.addEventListener("click", function () {
        state.memberFilter = d.id;
        renderMemberChips();
        renderMembers();
      });
      box.appendChild(btn);
    });
  }

  function buildMemberDetail(m) {
    var detail = el("div", "adm-detail");
    var dl = el("dl", "adm-kv");

    function row(label, value) {
      dl.appendChild(el("dt", null, label));
      var dd = el("dd");
      if (value instanceof Node) dd.appendChild(value);
      else dd.textContent = (value === null || value === undefined || value === "") ? "–" : String(value);
      dl.appendChild(dd);
    }

    var cats = Array.isArray(m.categories) ? m.categories : [];
    row("카테고리", cats.length ? chipList(cats, CATEGORY_LABELS) : "미설정");

    var regs = Array.isArray(m.regions) ? m.regions : [];
    row("지역", regs.length ? chipList(regs, REGION_LABELS) : "미설정");

    row("희망 원고료", RATE_LABELS[m.rate_range || ""] || m.rate_range || "미설정");

    var urls = (Array.isArray(m.portfolio_urls) ? m.portfolio_urls : []).map(safeHref).filter(Boolean);
    if (urls.length) {
      var box = el("div", "adm-chips");
      urls.forEach(function (u) {
        var a = el("a", "adm-link", u);
        a.href = u;
        a.target = "_blank";
        a.rel = "noopener noreferrer";
        box.appendChild(a);
      });
      row("포트폴리오", box);
    } else {
      row("포트폴리오", "미설정");
    }

    row("마지막 로그인", m.last_sign_in_at ? fmtKstDateTime(m.last_sign_in_at) : "–");
    row("초대받음", m.referred_by ? "예" : "아니요");

    detail.appendChild(dl);

    /* 포인트 수동 지급/차감 (±P + 사유) → admin_adjust_points */
    var form = el("form", "adm-pt-form");
    form.setAttribute("novalidate", "");
    form.setAttribute("data-pt-form", m.user_id || "");
    form.appendChild(el("div", "adm-pt-title", "🪙 포인트 수동 지급 · 차감"));

    var ptRow = el("div", "adm-pt-row");
    var delta = el("input", "adm-input adm-pt-delta");
    delta.type = "number";
    delta.step = "1";
    delta.inputMode = "numeric";
    delta.placeholder = "+100 / -50";
    delta.setAttribute("aria-label", "포인트 증감 (양수 지급, 음수 차감)");

    var reasonInput = el("input", "adm-input adm-pt-reason");
    reasonInput.type = "text";
    reasonInput.maxLength = 200;
    reasonInput.placeholder = "사유 (예: 이벤트 지급)";
    reasonInput.setAttribute("aria-label", "포인트 조정 사유");

    var submit = el("button", "adm-mini-btn", "적용");
    submit.type = "submit";

    ptRow.appendChild(delta);
    ptRow.appendChild(reasonInput);
    ptRow.appendChild(submit);
    form.appendChild(ptRow);
    form.appendChild(el("p", "adm-hint", "양수(+)는 지급, 음수(−)는 차감 · 잔액보다 많이 차감되지 않아요."));
    var msg = el("p", "adm-form-msg");
    msg.setAttribute("role", "status");
    form.appendChild(msg);

    form.addEventListener("submit", function (ev) {
      ev.preventDefault();
      if (submit.disabled) return;

      function fail(text) {
        msg.className = "adm-form-msg adm-msg-err";
        msg.textContent = text;
      }

      var raw = String(delta.value || "").trim();
      var d = Number(raw);
      var reason = String(reasonInput.value || "").trim();

      if (!raw || !isFinite(d) || Math.floor(d) !== d) return fail("정수 포인트를 입력해 주세요. 예: 100 또는 -50");
      if (d === 0) return fail("0이 아닌 값을 입력해 주세요.");
      if (Math.abs(d) > 1000000) return fail("한 번에 ±1,000,000P까지만 조정할 수 있어요.");
      if (!reason) return fail("사유를 입력해 주세요.");
      if (reason.length > 200) return fail("사유는 200자 이내로 입력해 주세요.");

      submit.disabled = true;
      submit.textContent = "적용 중…";
      msg.className = "adm-form-msg";
      msg.textContent = "";

      sb.rpc("admin_adjust_points", {
        target_user_id: m.user_id,
        delta: d,
        reason: reason
      }).then(function (res) {
        submit.disabled = false;
        submit.textContent = "적용";
        var err = res && res.error;
        if (err) {
          var em = String((err && err.message) || "");
          if (/forbidden/i.test(em)) { showGuard("denied"); return; }
          if (/insufficient_points/i.test(em)) return fail("잔액이 부족해 차감할 수 없어요.");
          if (/profile_not_found/i.test(em)) return fail("회원을 찾을 수 없어요.");
          return fail("적용하지 못했어요. (" + em + ")");
        }
        var data = (res && res.data) || {};
        var bal = (data && data.points_balance);
        if (bal === null || bal === undefined || !isFinite(Number(bal))) bal = Number(m.points_balance || 0) + d;
        bal = Number(bal);
        m.points_balance = bal;

        var ptsNode = document.querySelector('[data-pts="' + m.user_id + '"]');
        if (ptsNode) ptsNode.textContent = fmtNum(bal) + "P";

        delta.value = "";
        reasonInput.value = "";
        msg.className = "adm-form-msg adm-msg-ok";
        msg.textContent = "✓ 반영됨 · " + (d > 0 ? "+" : "") + fmtNum(d) + "P · 현재 잔액 " + fmtNum(bal) + "P";
        toast((m.nickname || "회원") + " " + (d > 0 ? "+" : "") + fmtNum(d) + "P 반영");
        refreshLedger();
      }).catch(function (e2) {
        submit.disabled = false;
        submit.textContent = "적용";
        fail("적용하지 못했어요. (" + String((e2 && e2.message) || e2) + ")");
      });
    });

    detail.appendChild(form);
    return detail;
  }

  function buildMemberCard(m) {
    var card = el("details", "adm-card");
    card.setAttribute("data-uid", m.user_id || "");
    var summary = el("summary");

    var main = el("div", "adm-main");
    var head = el("div", "adm-head-row");
    head.appendChild(el("strong", "adm-name", m.nickname || "(닉네임 없음)"));
    if (m.role === "admin") head.appendChild(el("span", "adm-badge adm-badge-dark", "🛡️ 관리자"));
    if (m.accept_brand_proposals) head.appendChild(el("span", "adm-badge adm-badge-on", "💌 협업 제안 ON"));
    main.appendChild(head);

    main.appendChild(el("div", "adm-email", m.email || "(이메일 없음)"));

    var meta = el("div", "adm-meta");
    var metaDate = el("span");
    metaDate.appendChild(document.createTextNode("가입 "));
    metaDate.appendChild(el("b", null, fmtKstDateTime(m.created_at)));
    meta.appendChild(metaDate);

    var metaPts = el("span");
    metaPts.appendChild(document.createTextNode("포인트 "));
    var ptsB = el("b", null, fmtNum(m.points_balance) + "P");
    ptsB.setAttribute("data-pts", m.user_id || "");
    metaPts.appendChild(ptsB);
    meta.appendChild(metaPts);

    var metaCode = el("span");
    metaCode.appendChild(document.createTextNode("초대코드 "));
    metaCode.appendChild(el("b", null, m.referral_code || "–"));
    meta.appendChild(metaCode);
    main.appendChild(meta);

    summary.appendChild(main);
    summary.appendChild(el("span", "adm-caret", "▾"));
    card.appendChild(summary);
    card.appendChild(buildMemberDetail(m));
    return card;
  }

  function renderMembers() {
    var list = $("admMemberList");
    var meta = $("admMembersMeta");
    clear(list);

    var filtered = filteredMembers();
    var q = String(state.memberQuery || "").trim();
    var filterText = state.memberFilter === "on" ? "협업 제안 ON" : (state.memberFilter === "admin" ? "관리자" : "");
    var parts = [];
    if (q) parts.push("검색 '" + q + "'");
    if (filterText) parts.push(filterText);
    meta.textContent = parts.length
      ? (parts.join(" · ") + " 결과 " + fmtNum(filtered.length) + "명 / 전체 " + fmtNum(state.members.length) + "명")
      : ("전체 " + fmtNum(state.members.length) + "명 · 최신 가입순 · 항목을 누르면 상세와 포인트 조정이 펼쳐집니다");

    if (!filtered.length) {
      list.appendChild(el("div", "adm-empty", (q || filterText) ? "조건에 맞는 가입자가 없어요. 🐰" : "아직 가입자가 없어요. 🐰"));
      return;
    }

    var frag = document.createDocumentFragment();
    filtered.forEach(function (m) { frag.appendChild(buildMemberCard(m || {})); });
    list.appendChild(frag);
  }

  /* ----------------------------------------------------------- CSV export */
  function csvEscape(v) {
    var s = String(v === null || v === undefined ? "" : v);
    if (/^[=+\-@]/.test(s)) s = "'" + s;
    if (/[",\n\r]/.test(s)) s = '"' + s.replace(/"/g, '""') + '"';
    return s;
  }

  function exportMembersCsv() {
    var rows = filteredMembers();
    if (!rows.length) { toast("내보낼 가입자가 없어요."); return; }

    var header = ["닉네임", "이메일", "권한", "포인트", "초대코드", "협업 제안", "카테고리", "지역", "희망 원고료", "포트폴리오", "가입일(KST)", "마지막 로그인(KST)"];
    var lines = [header.map(csvEscape).join(",")];

    rows.forEach(function (m) {
      var cats = (Array.isArray(m.categories) ? m.categories : []).map(function (c) { return CATEGORY_LABELS[c] || c; }).join(" / ");
      var regs = (Array.isArray(m.regions) ? m.regions : []).map(function (r) { return REGION_LABELS[r] || r; }).join(" / ");
      var urls = (Array.isArray(m.portfolio_urls) ? m.portfolio_urls : []).filter(function (u) { return safeHref(u); }).join(" ");
      lines.push([
        m.nickname || "",
        m.email || "",
        m.role === "admin" ? "관리자" : "회원",
        Number(m.points_balance || 0),
        m.referral_code || "",
        m.accept_brand_proposals ? "ON" : "OFF",
        cats, regs,
        RATE_LABELS[m.rate_range || ""] || m.rate_range || "",
        urls,
        fmtKstDateTime(m.created_at),
        fmtKstDateTime(m.last_sign_in_at)
      ].map(csvEscape).join(","));
    });

    var csv = "\uFEFF" + lines.join("\r\n");
    var blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url;
    a.download = "bletter-members-" + kstFileStamp() + ".csv";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1500);
    toast("CSV 내보내기 완료 · " + rows.length + "명");
  }

  /* ----------------------------------------------------- brand inquiries */
  function safePayload(raw) {
    if (raw && typeof raw === "object") return raw;
    if (typeof raw === "string") {
      try { var p = JSON.parse(raw); return (p && typeof p === "object") ? p : {}; }
      catch (e) { return {}; }
    }
    return {};
  }

  function filteredInquiries() {
    if (state.brandFilter === "all") return state.inquiries;
    return state.inquiries.filter(function (b) {
      return (b && (b.status || "new")) === state.brandFilter;
    });
  }

  function renderBrandChips() {
    var box = $("brandFilterChips");
    clear(box);
    var counts = { all: state.inquiries.length };
    BRAND_STATUS_KEYS.forEach(function (k) { counts[k] = 0; });
    state.inquiries.forEach(function (b) {
      var k = (b && b.status) || "new";
      if (counts[k] === undefined) counts[k] = 0;
      counts[k]++;
    });
    var defs = [{ id: "all", label: "전체", emoji: "📬" }].concat(BRAND_STATUS_KEYS.map(function (k) {
      return { id: k, label: BRAND_STATUS[k].label, emoji: BRAND_STATUS[k].emoji };
    }));
    defs.forEach(function (d) {
      var btn = el("button", "adm-fchip");
      btn.type = "button";
      btn.setAttribute("data-bfilter", d.id);
      btn.setAttribute("aria-pressed", state.brandFilter === d.id ? "true" : "false");
      btn.appendChild(document.createTextNode(d.emoji + " " + d.label + " "));
      btn.appendChild(el("b", null, fmtNum(counts[d.id] || 0)));
      btn.addEventListener("click", function () {
        state.brandFilter = d.id;
        renderBrandChips();
        renderInquiries();
      });
      box.appendChild(btn);
    });
  }

  function buildBrandCard(b) {
    var card = el("article", "adm-card adm-brand-card");
    card.setAttribute("data-brand-card", b.id || "");
    var p = safePayload(b.payload);
    var st = BRAND_STATUS[b.status] || BRAND_STATUS.new;

    // 대표 썸네일 — 클릭 시 확대 모달
    var thumbHref = safeHref(b.thumbnail_url);
    if (thumbHref) {
      var tbtn = el("button", "adm-thumb-btn");
      tbtn.type = "button";
      tbtn.setAttribute("aria-label", (b.brand_name || "브랜드") + " 대표 썸네일 크게 보기");
      var img = el("img", "adm-thumb");
      img.src = thumbHref;
      img.alt = (b.brand_name || "브랜드") + " 대표 썸네일";
      img.loading = "lazy";
      img.decoding = "async";
      img.referrerPolicy = "no-referrer";
      tbtn.appendChild(img);
      tbtn.appendChild(el("span", "adm-thumb-zoom", "🔍 크게 보기"));
      tbtn.addEventListener("click", function () { openImageModal(thumbHref, b.brand_name || "대표 썸네일"); });
      card.appendChild(tbtn);
    }

    var head = el("div", "adm-head-row");
    head.appendChild(el("strong", "adm-name", b.brand_name || "(브랜드명 없음)"));
    var badge = el("span", "adm-badge " + st.badge, st.emoji + " " + st.label);
    badge.setAttribute("data-brand-badge", b.id || "");
    head.appendChild(badge);
    card.appendChild(head);

    var meta = el("div", "adm-meta");
    var metaDate = el("span");
    metaDate.appendChild(document.createTextNode("접수 "));
    metaDate.appendChild(el("b", null, fmtKstDateTime(b.created_at)));
    meta.appendChild(metaDate);
    if (b.updated_at) {
      var metaUpd = el("span");
      metaUpd.appendChild(document.createTextNode("수정 "));
      metaUpd.appendChild(el("b", null, fmtKstDateTime(b.updated_at)));
      meta.appendChild(metaUpd);
    }
    card.appendChild(meta);

    var detail = el("div", "adm-brand-detail");
    var dl = el("dl", "adm-kv");

    function row(label, value) {
      dl.appendChild(el("dt", null, label));
      var dd = el("dd");
      if (value instanceof Node) dd.appendChild(value);
      else dd.textContent = (value === null || value === undefined || value === "") ? "–" : String(value);
      dl.appendChild(dd);
    }

    row("담당자", b.contact_name || "–");

    // 담당자 연락처 — tel: / mailto: 바로가기 버튼
    var contact = el("div", "adm-contact-actions");
    if (b.phone) {
      var telDigits = String(b.phone).replace(/[^0-9+]/g, "");
      if (telDigits.length >= 4) {
        var tel = el("a", "adm-contact-btn adm-contact-tel", "📞 " + String(b.phone));
        tel.href = "tel:" + telDigits;
        contact.appendChild(tel);
      } else {
        contact.appendChild(el("span", "adm-chip", String(b.phone)));
      }
    }
    var mailAddr = String(b.email || "").trim();
    if (mailAddr) {
      if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mailAddr)) {
        var mail = el("a", "adm-contact-btn adm-contact-mail", "✉️ " + mailAddr);
        mail.href = "mailto:" + mailAddr;
        contact.appendChild(mail);
      } else {
        contact.appendChild(el("span", "adm-chip", mailAddr));
      }
    }
    row("연락처", contact.childNodes.length ? contact : "–");

    row("제공 품목·원고료", b.budget_text || p.offer || "–");

    var headcount = (p.headcount !== null && p.headcount !== undefined && p.headcount !== "") ? (String(p.headcount) + "명") : "–";
    var deadline = p.deadline ? String(p.deadline) : "–";
    row("모집·마감", headcount + " · 마감 " + deadline);

    var channels = Array.isArray(b.channels) ? b.channels.filter(Boolean) : [];
    row("희망 채널", channels.length ? chipList(channels) : "–");

    row("캠페인 유형", b.campaign_type || "–");

    var linkVal = p.link ? String(p.link).trim() : "";
    var linkHref = safeHref(linkVal);
    if (linkHref) {
      var la = el("a", "adm-link", linkVal);
      la.href = linkHref;
      la.target = "_blank";
      la.rel = "noopener noreferrer";
      row("링크", la);
    } else {
      row("링크", linkVal || "–");
    }

    row("미션", b.mission || "–");

    var rawTags = Array.isArray(p.tags) ? p.tags : (typeof p.tags === "string" ? p.tags.split(/[\s,]+/) : []);
    var tags = rawTags.map(function (t) { return String(t || "").trim(); }).filter(Boolean);
    if (tags.length) {
      var tagWrap = el("div", "adm-chips");
      tags.forEach(function (t) {
        tagWrap.appendChild(el("span", "adm-chip", t.charAt(0) === "#" ? t : ("#" + t)));
      });
      row("태그", tagWrap);
    } else {
      row("태그", "–");
    }

    detail.appendChild(dl);

    /* 운영 상태 드롭다운 + 한 줄 메모 저장 → admin_update_brand_inquiry */
    var form = el("form", "adm-brand-form");
    form.setAttribute("novalidate", "");
    form.setAttribute("data-brand-form", b.id || "");
    form.appendChild(el("div", "adm-pt-title", "📮 운영 상태 · 한 줄 메모"));

    var formRow = el("div", "adm-brand-form-row");
    var sel = el("select", "adm-input adm-brand-status");
    sel.setAttribute("aria-label", "브랜드 신청 상태");
    BRAND_STATUS_KEYS.forEach(function (k) {
      var opt = document.createElement("option");
      opt.value = k;
      opt.textContent = BRAND_STATUS[k].emoji + " " + BRAND_STATUS[k].label;
      if (((b.status || "new")) === k) opt.selected = true;
      sel.appendChild(opt);
    });

    var memo = el("input", "adm-input adm-brand-memo");
    memo.type = "text";
    memo.maxLength = 500;
    memo.placeholder = "한 줄 메모 (예: 12/26 견적 회신)";
    memo.setAttribute("aria-label", "브랜드 신청 한 줄 메모");
    memo.value = b.admin_memo || "";

    var save = el("button", "adm-mini-btn", "저장");
    save.type = "submit";

    formRow.appendChild(sel);
    formRow.appendChild(memo);
    formRow.appendChild(save);
    form.appendChild(formRow);

    var msg = el("p", "adm-form-msg");
    msg.setAttribute("role", "status");
    form.appendChild(msg);

    form.addEventListener("submit", function (ev) {
      ev.preventDefault();
      if (save.disabled) return;
      var newStatus = sel.value;
      var memoVal = String(memo.value || "").trim();
      if (BRAND_STATUS_KEYS.indexOf(newStatus) === -1) {
        msg.className = "adm-form-msg adm-msg-err";
        msg.textContent = "상태를 다시 선택해 주세요.";
        return;
      }
      if (memoVal.length > 500) {
        msg.className = "adm-form-msg adm-msg-err";
        msg.textContent = "메모는 500자 이내로 입력해 주세요.";
        return;
      }

      save.disabled = true;
      save.textContent = "저장 중…";
      msg.className = "adm-form-msg";
      msg.textContent = "";

      sb.rpc("admin_update_brand_inquiry", {
        inquiry_id: b.id,
        new_status: newStatus,
        memo: memoVal
      }).then(function (res) {
        save.disabled = false;
        save.textContent = "저장";
        var err = res && res.error;
        if (err) {
          var em = String((err && err.message) || "");
          if (/forbidden/i.test(em)) { showGuard("denied"); return; }
          msg.className = "adm-form-msg adm-msg-err";
          msg.textContent = "저장하지 못했어요. (" + em + ")";
          return;
        }
        var d = (res && res.data) || {};
        b.status = d.status || newStatus;
        b.admin_memo = (d.admin_memo !== undefined && d.admin_memo !== null) ? d.admin_memo : memoVal;
        b.updated_at = d.updated_at || new Date().toISOString();
        var labelNow = BRAND_STATUS[b.status] ? BRAND_STATUS[b.status].label : b.status;
        toast("저장됨 · " + (b.brand_name || "브랜드") + " → " + labelNow);
        renderSummary();
        renderBrandChips();
        renderInquiries();
      }).catch(function (e2) {
        save.disabled = false;
        save.textContent = "저장";
        msg.className = "adm-form-msg adm-msg-err";
        msg.textContent = "저장하지 못했어요. (" + String((e2 && e2.message) || e2) + ")";
      });
    });

    detail.appendChild(form);
    card.appendChild(detail);
    return card;
  }

  function renderInquiries() {
    var list = $("admBrandList");
    var meta = $("admBrandsMeta");
    clear(list);

    var filtered = filteredInquiries();
    var filterText = state.brandFilter === "all" ? "전체" : (BRAND_STATUS[state.brandFilter] ? BRAND_STATUS[state.brandFilter].label : state.brandFilter);
    meta.textContent = filterText + " " + fmtNum(filtered.length) + "건 / 전체 " + fmtNum(state.inquiries.length) + "건 · 최신 접수순 · business.bletter.kr";

    if (!filtered.length) {
      list.appendChild(el("div", "adm-empty", state.brandFilter === "all"
        ? "아직 브랜드 신청서가 없어요. 📮 business.bletter.kr에서 접수되면 여기에 표시돼요."
        : "이 상태의 브랜드 신청서가 없어요. 📭"));
      return;
    }

    var frag = document.createDocumentFragment();
    filtered.forEach(function (b) { frag.appendChild(buildBrandCard(b || {})); });
    list.appendChild(frag);
  }

  /* ---------------------------------------------------- lounge · reports */
  function reportStatusOf(r) { return (r && r.status) || "pending"; }

  function postFromReport(r) {
    var post = r && r.lounge_posts;
    if (Array.isArray(post)) post = post[0] || null;
    return post || null;
  }

  function actionReport(r, btn, resolve) {
    if (!btn || btn.disabled) return;
    btn.disabled = true;
    sb.rpc("admin_resolve_report", { p_report_id: r.id, p_resolved: !!resolve }).then(function (res) {
      btn.disabled = false;
      if (res && res.error) { handleRpcError(res.error, "신고 상태를 바꾸지 못했어요."); return; }
      var d = (res && res.data) || {};
      toast(d.status === "resolved" ? "신고를 처리 완료했어요. ✅" : "신고를 대기로 되돌렸어요.");
      loadData();
    }).catch(function (e) {
      btn.disabled = false;
      toast("신고 상태를 바꾸지 못했어요. (" + String((e && e.message) || e) + ")");
    });
  }

  function actionPostVisibility(postId, btn, hide) {
    if (!btn || btn.disabled) return;
    btn.disabled = true;
    sb.rpc("admin_set_post_visibility", { p_post_id: postId, p_hidden: !!hide }).then(function (res) {
      btn.disabled = false;
      if (res && res.error) { handleRpcError(res.error, "글 상태를 바꾸지 못했어요."); return; }
      toast(hide ? "글을 숨겼어요. 🙈" : "글을 복구했어요. 🌱");
      loadData();
    }).catch(function (e) {
      btn.disabled = false;
      toast("글 상태를 바꾸지 못했어요. (" + String((e && e.message) || e) + ")");
    });
  }

  function buildReportCard(r) {
    var card = el("article", "adm-card adm-report-card");
    card.setAttribute("data-report-card", r.id || "");
    var post = postFromReport(r);
    var st = REPORT_STATUS[reportStatusOf(r)] || REPORT_STATUS.pending;

    var head = el("div", "adm-head-row");
    head.appendChild(el("strong", "adm-name", post ? (post.title || "(제목 없음)") : "(삭제된 글)"));
    head.appendChild(el("span", "adm-badge " + st.badge, st.emoji + " " + st.label));
    card.appendChild(head);

    var meta = el("div", "adm-meta");
    if (post && post.category) {
      var cat = LOUNGE_CATEGORIES[post.category] || { label: post.category, emoji: "🍃" };
      meta.appendChild(el("span", "adm-chip", cat.emoji + " " + cat.label));
    }
    if (post) {
      var pst = POST_STATUS[post.status] || { label: post.status || "?", emoji: "❔", badge: "adm-badge-muted" };
      meta.appendChild(el("span", "adm-badge " + pst.badge, pst.emoji + " " + pst.label));
      meta.appendChild(el("span", null, "누적 신고 " + fmtNum(post.report_count || 0) + "건"));
    } else {
      meta.appendChild(el("span", null, "대상 글을 찾을 수 없어요"));
    }
    var metaTime = el("span");
    metaTime.appendChild(document.createTextNode("신고 "));
    metaTime.appendChild(el("b", null, fmtKstDateTime(r.created_at)));
    meta.appendChild(metaTime);
    card.appendChild(meta);

    var reasonBox = el("div", "adm-reason");
    reasonBox.appendChild(el("b", null, "신고 사유"));
    reasonBox.appendChild(document.createTextNode(r.reason || "(사유 없음)"));
    card.appendChild(reasonBox);

    var actions = el("div", "adm-actions");
    var resolved = reportStatusOf(r) === "resolved";
    var btnResolve = el("button", "adm-act-btn " + (resolved ? "adm-act-show" : "adm-act-done"), resolved ? "↩️ 대기로 되돌리기" : "✅ 처리 완료");
    btnResolve.type = "button";
    btnResolve.addEventListener("click", function () { actionReport(r, btnResolve, !resolved); });
    actions.appendChild(btnResolve);

    if (post) {
      var hiddenLike = post.status === "hidden" || post.status === "deleted";
      var btnHide = el("button", "adm-act-btn " + (hiddenLike ? "adm-act-show" : "adm-act-hide"), hiddenLike ? "🌱 숨김 해제" : "🙈 대상 글 숨김");
      btnHide.type = "button";
      btnHide.addEventListener("click", function () { actionPostVisibility(post.id, btnHide, !hiddenLike); });
      actions.appendChild(btnHide);
    } else {
      actions.appendChild(el("span", "adm-chip", "대상 글 없음"));
    }
    card.appendChild(actions);
    return card;
  }

  function renderReports() {
    var list = $("admReportList");
    var meta = $("admReportsMeta");
    clear(list);

    var pending = state.reports.filter(function (r) { return reportStatusOf(r) === "pending"; }).length;
    meta.textContent = "대기 " + fmtNum(pending) + "건 · 전체 " + fmtNum(state.reports.length) + "건 · 최신 신고순";

    if (!state.reports.length) {
      list.appendChild(el("div", "adm-empty", "아직 접수된 신고가 없어요. 🌱"));
      return;
    }

    var frag = document.createDocumentFragment();
    state.reports.forEach(function (r) { frag.appendChild(buildReportCard(r || {})); });
    list.appendChild(frag);
  }

  function filteredPosts() {
    if (state.postFilter === "all") return state.posts;
    if (state.postFilter === "talk") {
      return state.posts.filter(function (p) { return p && (p.category === "daily" || p.category === "talk"); });
    }
    return state.posts.filter(function (p) { return p && p.category === state.postFilter; });
  }

  function renderPostChips() {
    var box = $("postFilterChips");
    clear(box);
    POST_FILTERS.forEach(function (d) {
      var count = d.id === "all" ? state.posts.length : filteredCountByPostFilter(d.id);
      var btn = el("button", "adm-fchip");
      btn.type = "button";
      btn.setAttribute("data-pfilter", d.id);
      btn.setAttribute("aria-pressed", state.postFilter === d.id ? "true" : "false");
      btn.appendChild(document.createTextNode(d.emoji + " " + d.label + " "));
      btn.appendChild(el("b", null, fmtNum(count)));
      btn.addEventListener("click", function () {
        state.postFilter = d.id;
        renderPostChips();
        renderPosts();
      });
      box.appendChild(btn);
    });
  }

  function filteredCountByPostFilter(id) {
    if (id === "all") return state.posts.length;
    if (id === "talk") return state.posts.filter(function (p) { return p && (p.category === "daily" || p.category === "talk"); }).length;
    return state.posts.filter(function (p) { return p && p.category === id; }).length;
  }

  function authorNameOf(p) {
    var pr = p && p.profiles;
    if (Array.isArray(pr)) pr = pr[0];
    return (pr && pr.nickname) || null;
  }

  function buildPostCard(p) {
    var card = el("article", "adm-card adm-post-card");
    card.setAttribute("data-post-card", p.id || "");
    var st = POST_STATUS[p.status] || { label: p.status || "?", emoji: "❔", badge: "adm-badge-muted" };
    var cat = LOUNGE_CATEGORIES[p.category] || { label: p.category || "기타", emoji: "🍃" };

    var head = el("div", "adm-head-row");
    head.appendChild(el("strong", "adm-name", p.title || "(제목 없음)"));
    head.appendChild(el("span", "adm-badge " + st.badge, st.emoji + " " + st.label));
    card.appendChild(head);

    var meta = el("div", "adm-meta");
    meta.appendChild(el("span", "adm-chip", cat.emoji + " " + cat.label));
    var who = authorNameOf(p);
    if (who) meta.appendChild(el("span", null, "작성자 " + who));
    var t = el("span");
    t.appendChild(document.createTextNode("작성 "));
    t.appendChild(el("b", null, fmtKstDateTime(p.created_at)));
    meta.appendChild(t);
    if (Number(p.reward_points || 0) > 0) meta.appendChild(el("span", null, "💛 보상 " + fmtNum(p.reward_points) + "P"));
    if (Number(p.report_count || 0) > 0) meta.appendChild(el("span", null, "🚩 신고 " + fmtNum(p.report_count) + "건"));
    card.appendChild(meta);

    var bodyText = String(p.body || "").replace(/\s+/g, " ").trim();
    if (bodyText.length > 90) bodyText = bodyText.slice(0, 90) + "…";
    if (bodyText) card.appendChild(el("p", "adm-hint", bodyText));

    var actions = el("div", "adm-actions");
    var hiddenLike = p.status === "hidden" || p.status === "deleted";
    var btn = el("button", "adm-act-btn " + (hiddenLike ? "adm-act-show" : "adm-act-hide"), hiddenLike ? "🌱 복구" : "🙈 숨김");
    btn.type = "button";
    btn.addEventListener("click", function () { actionPostVisibility(p.id, btn, !hiddenLike); });
    actions.appendChild(btn);
    card.appendChild(actions);
    return card;
  }

  function renderPosts() {
    var list = $("admPostList");
    var meta = $("admPostsMeta");
    clear(list);

    var filtered = filteredPosts();
    var def = POST_FILTERS.filter(function (d) { return d.id === state.postFilter; })[0] || POST_FILTERS[0];
    meta.textContent = def.label + " " + fmtNum(filtered.length) + "건 / 전체 " + fmtNum(state.postTotal) + "건 · 최신 작성순";

    if (!filtered.length) {
      list.appendChild(el("div", "adm-empty", state.postFilter === "all" ? "아직 라운지 글이 없어요. 🍃" : "이 카테고리의 라운지 글이 없어요."));
      return;
    }

    var frag = document.createDocumentFragment();
    filtered.forEach(function (p) { frag.appendChild(buildPostCard(p || {})); });
    list.appendChild(frag);
  }

  /* ------------------------------------------------------------- ledger */
  function reasonLabel(r) {
    return LEDGER_LABELS[r] || r || "기타";
  }

  function buildLedgerCard(l) {
    var card = el("article", "adm-card adm-ledger-card");
    var amount = Number(l.amount || 0);

    var top = el("div", "adm-ledger-top");
    var who = el("div", "adm-ledger-who");
    who.appendChild(el("strong", "adm-name", l.nickname || "(닉네임 없음)"));
    who.appendChild(el("div", "adm-email", l.email || "(이메일 없음)"));
    top.appendChild(who);

    var amt = el("div", "adm-ledger-amt " + (amount >= 0 ? "adm-amt-plus" : "adm-amt-minus"));
    amt.textContent = (amount > 0 ? "+" : "") + fmtNum(amount) + "P";
    top.appendChild(amt);
    card.appendChild(top);

    var meta = el("div", "adm-meta adm-ledger-meta");
    meta.appendChild(el("span", "adm-badge adm-badge-lav", reasonLabel(l.reason)));
    if (l.memo) meta.appendChild(el("span", "adm-ledger-memo", l.memo));
    meta.appendChild(el("span", "adm-ledger-bal", "잔액 " + fmtNum(l.balance_after) + "P"));
    meta.appendChild(el("span", null, fmtKstDateTime(l.created_at)));
    card.appendChild(meta);
    return card;
  }

  function renderLedger() {
    var list = $("admLedgerList");
    var meta = $("admLedgerMeta");
    clear(list);

    meta.textContent = "최신 " + fmtNum(state.ledger.length) + "건 · 전체 회원 포인트 원장 · 어뷰징·이상 거래 확인용";

    if (!state.ledger.length) {
      list.appendChild(el("div", "adm-empty", "아직 포인트 내역이 없어요. 🪙"));
      return;
    }

    var frag = document.createDocumentFragment();
    state.ledger.forEach(function (l) { frag.appendChild(buildLedgerCard(l || {})); });
    list.appendChild(frag);
  }

  /* ------------------------------------------------------------ page map */
  function buildMapCard(it) {
    var card = el("article", "adm-mapcard");
    var head = el("div", "adm-mapcard-head");
    head.appendChild(el("span", "adm-mapcard-emoji", it.emoji));
    head.appendChild(el("strong", "adm-mapcard-name", it.name));
    card.appendChild(head);
    card.appendChild(el("p", "adm-mapcard-desc", it.desc));
    card.appendChild(el("code", "adm-mapcard-path", it.path));

    var actions = el("div", "adm-mapcard-actions");
    var open = el("a", "adm-mapbtn adm-mapbtn-open", "열기 ↗");
    open.href = it.url;
    open.target = "_blank";
    open.rel = "noopener noreferrer";
    open.setAttribute("aria-label", it.name + " 열기 (새 창)");

    var copy = el("button", "adm-mapbtn adm-mapbtn-copy", "주소 복사");
    copy.type = "button";
    copy.setAttribute("aria-label", it.name + " 주소 복사");
    copy.addEventListener("click", function () {
      copyText(it.url).then(function () {
        toast("주소 복사됨 · " + it.url);
      }).catch(function () {
        toast("복사에 실패했어요. 주소를 길게 눌러 복사해 주세요.");
      });
    });

    actions.appendChild(open);
    actions.appendChild(copy);
    card.appendChild(actions);
    return card;
  }

  function renderPageMap() {
    var list = $("admMapList");
    clear(list);
    var total = pageMapTotal();
    $("admMapMeta").textContent = "브레터 관련 전체 페이지 " + fmtNum(total) + "개 · 실제 저장소 기준 · 카드를 눌러 열거나 주소를 복사하세요.";
    $("tabMapCount").textContent = fmtNum(total);

    PAGE_MAP.forEach(function (g) {
      var section = el("section", "adm-mapgroup adm-tone-" + g.tone);
      section.setAttribute("data-mapgroup", g.id);
      var gh = el("div", "adm-mapgroup-head");
      gh.appendChild(el("span", "adm-mapgroup-emoji", g.emoji));
      var gtw = el("div");
      gtw.appendChild(el("h2", "adm-mapgroup-title", g.title));
      gtw.appendChild(el("p", "adm-mapgroup-sub", g.sub + " · " + g.items.length + "개"));
      gh.appendChild(gtw);
      section.appendChild(gh);

      var grid = el("div", "adm-mapgrid");
      g.items.forEach(function (it) { grid.appendChild(buildMapCard(it)); });
      section.appendChild(grid);
      list.appendChild(section);
    });
  }

  /* --------------------------------------------------------------- modal */
  var modalLastFocus = null;

  function openImageModal(url, title) {
    var href = safeHref(url);
    if (!href) return;
    modalLastFocus = document.activeElement;
    $("admModalTitle").textContent = title || "미리보기";
    var img = $("admModalImg");
    img.src = href;
    img.alt = (title || "이미지") + " 크게 보기";
    $("admModal").hidden = false;
    document.body.classList.add("adm-modal-open");
    $("admModalClose").focus();
  }

  function closeModal(silent) {
    var modal = $("admModal");
    if (!modal || modal.hidden) return;
    modal.hidden = true;
    $("admModalImg").removeAttribute("src");
    document.body.classList.remove("adm-modal-open");
    if (!silent && modalLastFocus && typeof modalLastFocus.focus === "function") {
      try { modalLastFocus.focus(); } catch (e) { /* ignore */ }
    }
    modalLastFocus = null;
  }

  /* --------------------------------------------------------------- tabs */
  function renderAll() {
    renderSummary();
    renderMemberChips();
    renderMembers();
    renderBrandChips();
    renderInquiries();
    renderReports();
    renderPostChips();
    renderPosts();
    renderLedger();
    renderPageMap();
    applyTab();
  }

  function applyTab() {
    TAB_DEFS.forEach(function (d) {
      var tab = $(d.tabId);
      var panel = $(d.panelId);
      var on = state.tab === d.id;
      tab.setAttribute("aria-selected", on ? "true" : "false");
      panel.hidden = !on;
    });
  }

  function onTabKey(e) {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    var idx = 0;
    TAB_DEFS.forEach(function (d, i) { if (d.id === state.tab) idx = i; });
    idx = (idx + (e.key === "ArrowRight" ? 1 : TAB_DEFS.length - 1)) % TAB_DEFS.length;
    state.tab = TAB_DEFS[idx].id;
    applyTab();
    $(TAB_DEFS[idx].tabId).focus();
  }

  function bindEvents() {
    $("guardLoginBtn").addEventListener("click", function () {
      if (A && typeof A.openAuthModal === "function") A.openAuthModal("login");
    });

    document.addEventListener("bletter-auth", function (e) {
      handleAuth((e && e.detail) || {});
    });

    $("admRefresh").addEventListener("click", function () {
      if (state.view !== "admin") return;
      loadData();
    });

    $("admErrorRetry").addEventListener("click", function () {
      loadData();
    });

    TAB_DEFS.forEach(function (d) {
      var tab = $(d.tabId);
      tab.addEventListener("click", function () { state.tab = d.id; applyTab(); });
      tab.addEventListener("keydown", onTabKey);
    });

    var searchTimer = null;
    $("admSearch").addEventListener("input", function (e) {
      state.memberQuery = (e.target && e.target.value) || "";
      if (searchTimer) clearTimeout(searchTimer);
      searchTimer = setTimeout(function () { renderMembers(); }, 60);
    });

    $("admCsvBtn").addEventListener("click", exportMembersCsv);

    $("admModalClose").addEventListener("click", function () { closeModal(); });
    $("admModal").addEventListener("click", function (e) {
      if (e.target === $("admModal")) closeModal();
    });
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape") closeModal();
    });
  }

  function init() {
    bindEvents();
    updateRefreshButton();
    waitForAuth();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
