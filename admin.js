/* =========================================================
   브레터 관리자 전용 대시보드 (bletter.kr/admin.html)
   - 비공개 페이지: noindex, 공개 헤더/푸터/사이트맵에 링크 없음
   - 권한 판정은 오직 DB(프로필 role === 'admin' + RPC/RLS 의 public.is_admin())으로만 한다.
     코드에 관리자 이메일·비밀키 등 개인 정보를 하드코딩하지 않습니다.
   - 데이터
       · 가입자  : supabase.rpc("admin_list_members")            (SECURITY DEFINER · is_admin() 가드)
       · 신청서  : from("brand_inquiries").select(...).order(...) (RLS: 관리자만 SELECT)
   - 모든 사용자 데이터는 textContent / DOM 노드로만 렌더링한다. (innerHTML 금지)
   ========================================================= */
(function () {
  "use strict";

  var A = window.BletterAuth || null;
  var sb = A && A.client ? A.client : null;

  var state = {
    view: "loading",      // loading | login | denied | admin
    loading: false,
    loadedOnce: false,
    members: [],
    inquiries: [],
    tab: "members",
    query: "",
    updatedAt: null
  };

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

  function safeHref(url) {
    if (typeof url !== "string") return null;
    var u = url.trim();
    if (!u || u.length > 500) return null;
    return /^https?:\/\//i.test(u) ? u : null;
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
      .select("id, created_at, status, brand_name, contact_name, email, phone, channels, campaign_type, budget_text, mission, thumbnail_url, payload")
      .order("created_at", { ascending: false })
      .limit(200);

    Promise.all([membersReq, brandsReq]).then(function (results) {
      var mRes = results[0] || {};
      var bRes = results[1] || {};

      if (mRes.error) {
        var msg = String((mRes.error && mRes.error.message) || "");
        state.loading = false;
        updateRefreshButton();
        if (/forbidden/i.test(msg)) { showGuard("denied"); return; }
        showError("가입자 목록을 불러오지 못했어요. (" + msg + ")");
        return;
      }
      if (bRes.error) {
        var bmsg = String((bRes.error && bRes.error.message) || "");
        state.loading = false;
        updateRefreshButton();
        showError("브랜드 신청서를 불러오지 못했어요. (" + bmsg + ")");
        return;
      }

      state.members = Array.isArray(mRes.data) ? mRes.data : [];
      state.inquiries = Array.isArray(bRes.data) ? bRes.data : [];
      state.loading = false;
      state.loadedOnce = true;
      state.updatedAt = new Date().toISOString();
      updateRefreshButton();

      renderAll();
    }).catch(function (err) {
      state.loading = false;
      updateRefreshButton();
      showError("데이터를 불러오는 중 문제가 생겼어요. (" + String((err && err.message) || err) + ")");
    });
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

  /* ------------------------------------------------------------ summary */
  function setStat(id, value, unit) {
    var node = $(id);
    clear(node);
    node.appendChild(document.createTextNode(fmtNum(value)));
    if (unit) node.appendChild(el("small", null, unit));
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

    setStat("statTotal", total, "명");
    setStat("statToday", today, "명");
    setStat("statOn", on, "명");
    setStat("statBrands", state.inquiries.length, "건");

    $("tabMembersCount").textContent = fmtNum(total);
    $("tabBrandsCount").textContent = fmtNum(state.inquiries.length);
    $("admUpdatedAt").textContent = "마지막 업데이트 " + fmtKstDateTime(state.updatedAt) + " (KST) · 최신 가입순";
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

    // 카테고리
    var cats = Array.isArray(m.categories) ? m.categories : [];
    row("카테고리", cats.length ? chipList(cats, CATEGORY_LABELS) : "미설정");

    // 지역
    var regs = Array.isArray(m.regions) ? m.regions : [];
    row("지역", regs.length ? chipList(regs, REGION_LABELS) : "미설정");

    // 희망 원고료
    row("희망 원고료", RATE_LABELS[m.rate_range || ""] || m.rate_range || "미설정");

    // 포트폴리오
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

    // 마지막 로그인 · 초대
    row("마지막 로그인", m.last_sign_in_at ? fmtKstDateTime(m.last_sign_in_at) : "–");
    row("초대받음", m.referred_by ? "예" : "아니요");

    detail.appendChild(dl);
    return detail;
  }

  function buildMemberCard(m) {
    var card = el("details", "adm-card");
    var summary = el("summary");

    var main = el("div", "adm-main");
    var head = el("div", "adm-head-row");
    head.appendChild(el("strong", "adm-name", m.nickname || "(닉네임 없음)"));
    if (m.role === "admin") head.appendChild(el("span", "adm-badge adm-badge-dark", "관리자"));
    if (m.accept_brand_proposals) head.appendChild(el("span", "adm-badge adm-badge-on", "협업 제안 ON"));
    main.appendChild(head);

    main.appendChild(el("div", "adm-email", m.email || "(이메일 없음)"));

    var meta = el("div", "adm-meta");
    var metaDate = el("span");
    metaDate.appendChild(document.createTextNode("가입 "));
    metaDate.appendChild(el("b", null, fmtKstDateTime(m.created_at)));
    meta.appendChild(metaDate);

    var metaPts = el("span");
    metaPts.appendChild(document.createTextNode("포인트 "));
    metaPts.appendChild(el("b", null, fmtNum(m.points_balance) + "P"));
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

    var q = state.query.trim().toLowerCase();
    var filtered = state.members.filter(function (m) {
      if (!q) return true;
      var nick = String((m && m.nickname) || "").toLowerCase();
      var email = String((m && m.email) || "").toLowerCase();
      var code = String((m && m.referral_code) || "").toLowerCase();
      return nick.indexOf(q) !== -1 || email.indexOf(q) !== -1 || code.indexOf(q) !== -1;
    });

    meta.textContent = q
      ? ("검색 결과 " + fmtNum(filtered.length) + "명 / 전체 " + fmtNum(state.members.length) + "명")
      : ("전체 " + fmtNum(state.members.length) + "명 · 최신 가입순 · 항목을 누르면 상세가 펼쳐집니다");

    if (!filtered.length) {
      list.appendChild(el("div", "adm-empty", q ? "검색 결과가 없습니다." : "아직 가입자가 없어요."));
      return;
    }

    var frag = document.createDocumentFragment();
    filtered.forEach(function (m) { frag.appendChild(buildMemberCard(m || {})); });
    list.appendChild(frag);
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

  function buildBrandCard(b) {
    var card = el("article", "adm-card adm-brand-card");
    var p = safePayload(b.payload);

    // 대표 썸네일 미리보기 (있는 경우)
    var thumbHref = safeHref(b.thumbnail_url);
    if (thumbHref) {
      var a = el("a", "adm-thumb-link");
      a.href = thumbHref;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      a.setAttribute("aria-label", (b.brand_name || "브랜드") + " 대표 썸네일 크게 보기");
      var img = el("img", "adm-thumb");
      img.src = thumbHref;
      img.alt = (b.brand_name || "브랜드") + " 대표 썸네일";
      img.loading = "lazy";
      img.decoding = "async";
      img.referrerPolicy = "no-referrer";
      a.appendChild(img);
      card.appendChild(a);
    }

    var head = el("div", "adm-head-row");
    head.appendChild(el("strong", "adm-name", b.brand_name || "(브랜드명 없음)"));
    if (b.status === "new") head.appendChild(el("span", "adm-badge adm-badge-dark", "새 신청"));
    else if (b.status) head.appendChild(el("span", "adm-badge adm-badge-muted", b.status));
    card.appendChild(head);

    var meta = el("div", "adm-meta");
    var metaDate = el("span");
    metaDate.appendChild(document.createTextNode("접수 "));
    metaDate.appendChild(el("b", null, fmtKstDateTime(b.created_at)));
    meta.appendChild(metaDate);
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

    // 연락처 (전화·이메일)
    var contact = el("div", "adm-chips");
    if (b.phone) {
      var tel = el("a", "adm-link", b.phone);
      var telHref = "tel:" + String(b.phone).replace(/[^0-9+]/g, "");
      if (telHref.length > 4) tel.href = telHref;
      contact.appendChild(tel);
    }
    if (b.email) {
      var mail = el("a", "adm-link", b.email);
      if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(b.email).trim())) mail.href = "mailto:" + String(b.email).trim();
      contact.appendChild(mail);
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

    // 태그 (#키워드)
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
    card.appendChild(detail);
    return card;
  }

  function renderInquiries() {
    var list = $("admBrandList");
    var meta = $("admBrandsMeta");
    clear(list);

    meta.textContent = "전체 " + fmtNum(state.inquiries.length) + "건 · 최신 접수순 · business.bletter.kr에서 접수된 신청서";

    if (!state.inquiries.length) {
      list.appendChild(el("div", "adm-empty", "아직 브랜드 신청서가 없어요. business.bletter.kr에서 접수되면 여기에 표시돼요."));
      return;
    }

    var frag = document.createDocumentFragment();
    state.inquiries.forEach(function (b) { frag.appendChild(buildBrandCard(b || {})); });
    list.appendChild(frag);
  }

  /* --------------------------------------------------------------- tabs */
  function renderAll() {
    renderSummary();
    renderMembers();
    renderInquiries();
    applyTab();
  }

  function applyTab() {
    var isMembers = state.tab !== "brands";
    var tM = $("tabMembers"), tB = $("tabBrands");
    tM.setAttribute("aria-selected", isMembers ? "true" : "false");
    tB.setAttribute("aria-selected", isMembers ? "false" : "true");
    $("admPanelMembers").hidden = !isMembers;
    $("admPanelBrands").hidden = isMembers;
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
      state.loadedOnce = false;
      loadData();
    });

    $("admErrorRetry").addEventListener("click", function () {
      state.loadedOnce = false;
      loadData();
    });

    $("tabMembers").addEventListener("click", function () { state.tab = "members"; applyTab(); });
    $("tabBrands").addEventListener("click", function () { state.tab = "brands"; applyTab(); });

    var searchTimer = null;
    $("admSearch").addEventListener("input", function (e) {
      state.query = (e.target && e.target.value) || "";
      if (searchTimer) clearTimeout(searchTimer);
      searchTimer = setTimeout(function () { renderMembers(); }, 60);
    });

    // 탭 키보드 이동(좌우 화살표)
    $("tabMembers").addEventListener("keydown", onTabKey);
    $("tabBrands").addEventListener("keydown", onTabKey);
  }

  function onTabKey(e) {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    state.tab = state.tab === "members" ? "brands" : "members";
    applyTab();
    $(state.tab === "members" ? "tabMembers" : "tabBrands").focus();
  }

  function init() {
    bindEvents();
    updateRefreshButton();
    waitForAuth();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
