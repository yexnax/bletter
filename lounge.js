/* =========================================================
   브레터 라운지 (lounge.html) — 실제 게시판 · 오늘의 레터 열기 · 포인트 · 교환·쉐어 사진·지역 · 1:1 채팅
   - 연락 방법: 브레터 1:1 채팅 전용 (외부 DM·오픈채팅·이메일 선택지 없음 · 예전 글의 [연락 방법] 표시는 호환 유지)
   - 교환·쉐어 지역: 동행·촬영처럼 추천 칩(서울·성수 / 서울·홍대·연남 …) 또는 자유 입력 · 선택 값 · 카드·상세에 지역 배지 표시
   - 교환·쉐어 사진: 파일 선택 즉시 미리보기(최대 4장, 삭제 ×) → canvas 리사이즈 최대 1280px JPEG 압축
     → supabase-config.js 의 images:true 일 때 storage 'lounge-images' 업로드 + lounge_images 저장
   - 면책 문구: ‘교환은 당사자 간 책임임을 확인합니다.’ 한 줄만 사용
   - 1:1 채팅: window.BletterChat(chat.js) 어댑터 — supabase-config.js enabled:true 로 실제 채팅 드로어·실시간 메시지
   - Supabase: lounge_posts / public_profiles / point_rules / RPC
     · daily_checkin()            — 오늘의 레터 열기 (하루 1회)
     · report_lounge_post(id, reason) — 신고
     · bump_lounge_post(id)       — 글 끌어올리기 (100P)
   - 글쓰기 INSERT 는 DB 트리거가 수수료·보상 에스크로를 자동 차감합니다.
   - 가짜 예시 글 없음: 글이 없으면 깔끔한 빈 상태를 보여 줍니다.
   ========================================================= */
(function () {
  "use strict";

  var cfg = window.SITE_CONFIG || {};
  var A = window.BletterAuth || null;
  var sb = A && A.client ? A.client : null;

  function $(s, r) { return (r || document).querySelector(s); }
  function $$(s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); }
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c];
    });
  }
  function fmtNum(n) {
    var v = Number(n || 0);
    if (!isFinite(v)) v = 0;
    return v.toLocaleString("ko-KR");
  }
  function pushErr(e) {
    var msg = e && e.message ? e.message : String(e || "");
    if (msg && window.__APP_ERRORS__) window.__APP_ERRORS__.push(msg);
  }
  function toast(msg) {
    if (A && A.toast) A.toast(msg);
  }

  var CAT = {
    together: { label: "동행·촬영", short: "동행·촬영" },
    swap: { label: "교환·쉐어", short: "교환·쉐어" },
    daily: { label: "라운지 톡 · 일상", short: "일상" },
    talk: { label: "라운지 톡 · 자유", short: "자유" }
  };

  // 전 카테고리 글쓰기 수수료 10P 통일 — DB point_rules 마이그레이션 전에도 화면·검증은 10P 고정
  var WRITE_FEE = 10;
  var FEE_KEYS = ["fee_post_together", "fee_post_swap", "fee_post_daily", "fee_post_talk"];
  // 동행·촬영 보상: 0P(무료 품앗이)부터 100,000P까지 자유 · 1P 이상이면 포인트 지급 배지/필터 대상
  var TOGETHER_PAID_MIN = 1;
  var TOGETHER_MAX_POINTS = 100000;
  var TOGETHER_REWARD_MSG = "지급 포인트는 0P부터 100,000P까지 숫자로 입력해 주세요.";
  var TOGETHER_ESCROW_HINT = "지급 포인트는 에스크로로 잠기고, 글을 마감하거나 삭제하면 남은 보상이 자동으로 돌아와요.";
  var TOGETHER_MARK = "[동행정보]";
  var TOGETHER_REGIONS = [
    "서울·성수", "서울·강남", "서울·홍대·연남", "서울·명동·을지로", "서울·기타",
    "인천·경기", "부산·영남", "대구·충청·호남·제주", "기타·온라인"
  ];

  var rules = {
    signup_bonus: 1000,
    referral_bonus_invitee: 1000,
    daily_min: 100,
    daily_max: 300,
    streak_bonus_every: 7,
    streak_bonus: 1000,
    fee_post_together: 10,
    fee_post_swap: 10,
    fee_post_daily: 10,
    fee_post_talk: 10,
    fee_bump: 100,
    report_hide_threshold: 3
  };

  var state = {
    tab: "all",
    region: "all",
    sort: "latest",
    pointsOnly: false,
    posts: [],
    authors: {},
    loaded: false,
    loading: false,
    error: null,
    postImages: {}
  };

  var CONTACT_MARK = "\n\n[연락 방법] ";

  /* ---------------------------------------------- 실시간/사진/연락 방법 기준 */
  var CFG_RT = window.BLETTER_SUPABASE || {};
  var SOON_MSG = "실시간 채팅 · 알림 오픈 준비 중이에요";
  var MAX_IMAGES = Number(CFG_RT.maxImages || 4);
  var MAX_IMAGE_SIDE = Number(CFG_RT.maxImageSide || 1280);
  var JPEG_QUALITY = Number(CFG_RT.jpegQuality || 0.82);

  // 사진 저장소(lounge-images 버킷 + lounge_images 테이블)는 supabase-config.js 의 images:true 일 때만 씁니다.
  function imagesReady() { return !!CFG_RT.images; }
  function chatMethodAvailable() {
    return !!(window.BletterChat && window.BletterChat.isEnabled && window.BletterChat.isEnabled());
  }

  // contactMethod 기준 — 글 본문 [연락 방법] 마커 뒤에 "라벨 · 값" 으로 저장해 기존 DB·글과도 호환됩니다.
  var CONTACT_METHODS = {
    chat: { label: "브레터 1:1 채팅", placeholder: "앱 안에서 바로 대화해요", noValue: true },
    instagram: { label: "인스타그램 DM", placeholder: "@아이디 (예: @yexna)" },
    openchat: { label: "카카오 오픈채팅", placeholder: "오픈채팅 링크 (https://open.kakao.com/...)" },
    email: { label: "이메일", placeholder: "name@example.com" },
    other: { label: "기타", placeholder: "연락처를 적어 주세요" }
  };
  var CONTACT_ORDER = ["chat", "instagram", "openchat", "email", "other"];

  // 새 글의 연락 방법은 항상 브레터 1:1 채팅 전용 (예전 글의 다른 label 은 parseContact 로 그대로 읽습니다)
  function defaultContactMethod() {
    return "chat";
  }
  function composeContact(methodKey, value) {
    var m = CONTACT_METHODS[methodKey] || CONTACT_METHODS.other;
    var v = String(value || "").trim();
    if (m.noValue) return m.label;
    return m.label + " · " + v;
  }
  function parseContact(contactText) {
    var raw = String(contactText || "").trim();
    if (!raw) return { key: "", label: "", value: "" };
    for (var i = 0; i < CONTACT_ORDER.length; i++) {
      var k = CONTACT_ORDER[i];
      var m = CONTACT_METHODS[k];
      if (raw === m.label) return { key: k, label: m.label, value: "" };
      if (raw.indexOf(m.label + " · ") === 0) {
        return { key: k, label: m.label, value: raw.slice(m.label.length + 3).trim() };
      }
    }
    return { key: "", label: "", value: raw };
  }

  /* ------------------------------------------------------------ date utils */
  function kstTodayStr() {
    return new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Seoul" });
  }
  function kstDaysAgoStr(n) {
    return new Date(Date.now() - n * 86400000).toLocaleDateString("en-CA", { timeZone: "Asia/Seoul" });
  }
  function kstDateLabel() {
    try {
      return new Intl.DateTimeFormat("ko-KR", {
        timeZone: "Asia/Seoul", year: "numeric", month: "long", day: "numeric", weekday: "long"
      }).format(new Date());
    } catch (e) { return ""; }
  }
  function timeAgo(iso) {
    var t = new Date(iso).getTime();
    if (!isFinite(t)) return "";
    var diff = Date.now() - t;
    if (diff < 60000) return "방금 전";
    if (diff < 3600000) return Math.floor(diff / 60000) + "분 전";
    if (diff < 86400000) return Math.floor(diff / 3600000) + "시간 전";
    if (diff < 86400000 * 7) return Math.floor(diff / 86400000) + "일 전";
    try {
      return new Date(iso).toLocaleDateString("ko-KR", { timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit" });
    } catch (e) { return ""; }
  }
  function fmtFull(iso) {
    try {
      return new Date(iso).toLocaleString("ko-KR", {
        timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false
      });
    } catch (e) { return ""; }
  }

  function splitContact(body) {
    var text = String(body || "");
    var idx = text.lastIndexOf(CONTACT_MARK);
    if (idx === -1) return { body: text, contact: "" };
    return { body: text.slice(0, idx), contact: text.slice(idx + CONTACT_MARK.length).trim() };
  }

  /* [동행정보] 지역: 서울·성수 | 장소: ... | 일시: 2026-12-27 14:00 | 요청: ... */
  function composeTogetherInfo(t) {
    var parts = [];
    if (t.region) parts.push("지역: " + t.region);
    if (t.place) parts.push("장소: " + t.place);
    if (t.when) parts.push("일시: " + t.when);
    if (t.request) parts.push("요청: " + t.request);
    return parts.length ? TOGETHER_MARK + " " + parts.join(" | ") : "";
  }
  function parseTogether(body) {
    var raw = splitContact(body).body;
    var info = { region: "", place: "", when: "", date: "", time: "", request: "", rest: raw };
    var idx = raw.indexOf(TOGETHER_MARK);
    if (idx === -1) return info;
    var after = raw.slice(idx + TOGETHER_MARK.length);
    var nl = after.indexOf("\n");
    var line = (nl === -1 ? after : after.slice(0, nl)).trim();
    var rest = nl === -1 ? "" : after.slice(nl + 1).replace(/^\s+/, "");
    line.split("|").forEach(function (seg) {
      var s = seg.trim();
      var m = s.match(/^(지역|장소|일시|요청)\s*[:：]\s*(.*)$/);
      if (!m) return;
      var key = m[1], val = m[2].trim();
      if (key === "지역") info.region = val;
      else if (key === "장소") info.place = val;
      else if (key === "일시") {
        info.when = val;
        var dm = val.match(/^(\d{4}-\d{2}-\d{2})(?:\s+(\d{2}:\d{2}))?/);
        if (dm) { info.date = dm[1]; info.time = dm[2] || ""; }
      }
      else if (key === "요청") info.request = val;
    });
    info.rest = (idx === 0 ? rest : (raw.slice(0, idx) + rest)).trim();
    return info;
  }
  function regionOf(p) {
    if (p.category === "together") {
      var pi = parseTogether(p.body);
      if (pi.region) return pi.region;
    }
    return String((p && p.location) || "").trim();
  }
  function whenTsOf(p) {
    if (p.category !== "together") return Infinity;
    var pi = parseTogether(p.body);
    if (!pi.date) return Infinity;
    var t = new Date(pi.date + "T" + (pi.time || "23:59") + ":00+09:00").getTime();
    return isFinite(t) ? t : Infinity;
  }

  function mapDbError(err) {
    var m = String((err && (err.message || err.error_description)) || err || "");
    var code = String((err && err.code) || "");
    if (/insufficient_points/i.test(m)) return "포인트가 부족해요.";
    if (/not_authenticated/i.test(m) || code === "PGRST301" || /jwt/i.test(m)) return "로그인이 만료됐어요. 다시 로그인해 주세요.";
    if (/lounge_swap_requires_ack/i.test(m)) return "교환·쉐어 글은 ‘교환은 당사자 간 책임임을 확인합니다.’에 체크해야 등록할 수 있어요.";
    if (/lounge_reward_only_together/i.test(m)) return "보상 포인트는 동행·촬영 글에만 걸 수 있어요.";
    if (/lounge_together_min_reward|lounge_posts_together_reward_rule|lounge_together_reward_negative/i.test(m)) return TOGETHER_REWARD_MSG;
    if (/cannot_report_own_post/i.test(m)) return "내 글은 신고할 수 없어요.";
    if (/already_reported/i.test(m)) return "이미 신고한 글이에요.";
    if (/post_not_found/i.test(m)) return "글을 찾을 수 없어요. 새로고침해 주세요.";
    if (/not_author/i.test(m)) return "작성자만 할 수 있어요.";
    if (/post_not_open/i.test(m)) return "이미 마감된 글이에요.";
    if (/reason_required/i.test(m)) return "신고 사유를 2자 이상 적어 주세요.";
    if (/violates check constraint/i.test(m) || code === "23514") return "입력 내용을 다시 확인해 주세요.";
    if (/row-level security/i.test(m) || code === "42501") return "권한이 없어요. 다시 로그인해 주세요.";
    if (/failed to fetch|networkerror/i.test(m)) return "인터넷 연결을 확인하고 다시 시도해 주세요.";
    return m || "잠시 후 다시 시도해 주세요.";
  }

  /* ------------------------------------------------------------- rules UI */
  function applyRuleText() {
    $$("[data-rule]").forEach(function (el) {
      var key = el.getAttribute("data-rule");
      var suffix = el.getAttribute("data-rule-suffix");
      if (typeof rules[key] === "number") el.textContent = fmtNum(rules[key]) + (suffix == null ? "P" : suffix);
    });
  }

  function loadRules() {
    if (!sb) return Promise.resolve();
    return sb.from("point_rules").select("key,value").then(function (res) {
      if (res.error) { pushErr(res.error); return; }
      (res.data || []).forEach(function (r) {
        if (!r || typeof r.value !== "number") return;
        if (FEE_KEYS.indexOf(r.key) !== -1) return; // 글쓰기 수수료는 전 카테고리 10P 통일 (DB 구값 무시)
        rules[r.key] = r.value;
      });
      FEE_KEYS.forEach(function (k) { rules[k] = WRITE_FEE; });
      applyRuleText();
      updateFee();
    }).catch(function (e) { pushErr(e); });
  }

  /* ------------------------------------------------------------ letter UI */
  function effectiveStreak(p) {
    if (!p || !p.last_checkin_date) return 0;
    var today = kstTodayStr();
    if (p.last_checkin_date === today || p.last_checkin_date === kstDaysAgoStr(1)) {
      return Number(p.streak_count || 0);
    }
    return 0;
  }
  function streakFilled(streak) {
    if (!streak) return 0;
    var every = Math.max(1, Number(rules.streak_bonus_every || 7));
    if (every !== 7) return Math.min(streak, 7);
    return streak % 7 === 0 ? 7 : streak % 7;
  }
  function renderStreak(filled) {
    var ol = $("#letterStreak");
    if (!ol) return;
    $$("li", ol).forEach(function (li, i) {
      li.classList.toggle("is-on", i < filled);
    });
  }
  function refreshLetterUI() {
    var heading = $("#letterHeading");
    var desc = $("#letterDesc");
    var label = $("#letterStreakLabel");
    if (!heading || !desc) return;
    var loggedIn = A && A.isLoggedIn();
    var envBtn = $("#letterEnvelope");
    var envLabel = $("#letterEnvelopeLabel");
    if (!loggedIn) {
      if (envBtn) envBtn.classList.remove("is-opened");
      if (envLabel) envLabel.textContent = "로그인하고 오늘의 레터 열기";
      heading.textContent = "오늘의 레터가 도착했어요";
      desc.textContent = "로그인하면 하루 한 번, 100~300P가 들어와요.";
      renderStreak(0);
      if (label) label.textContent = "로그인하면 연속 출석이 쌓여요";
      setLetterResult("", false);
      updateHeroStatus();
      return;
    }
    var profile = A.getProfile();
    if (!profile) {
      heading.textContent = "오늘의 레터가 도착했어요";
      desc.textContent = "계정 정보를 준비하고 있어요. 잠시 후 다시 확인해 주세요.";
      renderStreak(0);
      return;
    }
    var checkedToday = profile.last_checkin_date === kstTodayStr();
    var streak = effectiveStreak(profile);
    if (envBtn) envBtn.classList.toggle("is-opened", checkedToday);
    if (envLabel) envLabel.textContent = checkedToday ? "오늘의 레터를 열었어요 ✓" : "오늘의 레터 열기";
    if (checkedToday) {
      heading.textContent = "오늘의 레터를 열었어요";
      desc.textContent = "내일 자정이 지나면 새 봉투가 도착해요.";
    } else if (streak > 0) {
      heading.textContent = "오늘의 레터가 도착했어요";
      desc.textContent = "연속 " + streak + "일째! 오늘 봉투를 열면 기록이 이어져요.";
    } else {
      heading.textContent = "오늘의 레터가 도착했어요";
      desc.textContent = "봉투를 누르면 오늘의 레터가 열려요. 100~300P가 들어와요.";
    }
    renderStreak(streakFilled(streak));
    if (label) {
      label.textContent = streak > 0
        ? "연속 " + streak + "일째 · " + (streak % 7 === 0 ? "7일 보너스 받음" : (7 - (streak % 7)) + "일 더 모으면 +" + fmtNum(rules.streak_bonus) + "P")
        : "아직 연속 출석 0일";
    }
    updateHeroStatus();
  }
  function setLetterResult(msg, isError) {
    var el = $("#letterResult");
    if (!el) return;
    el.textContent = msg || "";
    el.classList.toggle("is-error", !!isError);
    el.classList.toggle("is-show", !!msg);
  }

  var dailyChecking = false;
  function openDaily() {
    if (!A) return;
    if (!A.isLoggedIn()) {
      A.openAuthModal("login", "오늘의 레터를 열려면 로그인이 필요해요. 로그인하면 하루 한 번 100~300P가 들어와요.");
      return;
    }
    if (dailyChecking) return;
    if (!sb) { setLetterResult("연결을 불러오지 못했어요. 새로고침 후 다시 시도해 주세요.", true); return; }
    dailyChecking = true;
    var btn = $("#letterEnvelope");
    if (btn) btn.classList.add("is-loading");
    A.dailyCheckin().then(function (res) {
      dailyChecking = false;
      if (btn) btn.classList.remove("is-loading");
      if (res.error) { setLetterResult(mapDbError(res.error), true); return; }
      var d = res.data || {};
      if (d.already_checked_in) {
        setLetterResult("오늘의 레터는 이미 열었어요. 연속 " + (d.streak || 1) + "일째예요. 내일 자정이 지나면 새 봉투가 와요!", false);
      } else {
        var msg = "오늘의 레터에서 +" + fmtNum(d.points) + "P가 들어왔어요!";
        if (d.bonus_points > 0) msg += " " + (d.streak || 7) + "일 연속 보너스 +" + fmtNum(d.bonus_points) + "P!";
        msg += " (보유 " + fmtNum(d.points_balance) + "P)";
        setLetterResult(msg, false);
        if (btn) btn.classList.add("is-opened");
      }
      return A.refreshProfile().then(function () { refreshLetterUI(); });
    }).catch(function (err) {
      dailyChecking = false;
      if (btn) btn.classList.remove("is-loading");
      setLetterResult(mapDbError(err), true);
    });
  }

  /* ------------------------------------------------------------ board UI */
  function tabCategories(tab) {
    if (tab === "together") return ["together"];
    if (tab === "swap") return ["swap"];
    if (tab === "daily_talk") return ["daily", "talk"];
    return null;
  }

  function filteredPosts() {
    var posts = state.posts;
    var cats = tabCategories(state.tab);
    if (cats) posts = posts.filter(function (p) { return cats.indexOf(p.category) !== -1; });
    if (state.region && state.region !== "all") {
      posts = posts.filter(function (p) { return regionOf(p) === state.region; });
    }
    if (state.pointsOnly) {
      posts = posts.filter(function (p) { return Number(p.reward_points) >= TOGETHER_PAID_MIN; });
    }
    posts = posts.slice();
    if (state.sort === "soon") {
      posts.sort(function (a, b) {
        var ta = whenTsOf(a), tb = whenTsOf(b);
        if (ta !== tb) return ta - tb;
        return new Date(b.bumped_at || b.created_at).getTime() - new Date(a.bumped_at || a.created_at).getTime();
      });
    } else if (state.sort === "points") {
      posts.sort(function (a, b) {
        var d = Number(b.reward_points || 0) - Number(a.reward_points || 0);
        if (d !== 0) return d;
        return new Date(b.bumped_at || b.created_at).getTime() - new Date(a.bumped_at || a.created_at).getTime();
      });
    }
    return posts;
  }

  function excerptOf(body) {
    var b = splitContact(body).body;
    if (b.indexOf(TOGETHER_MARK) !== -1) b = parseTogether(b).rest;
    b = b.replace(/\s+/g, " ").trim();
    return b.length > 90 ? b.slice(0, 90) + "…" : b;
  }

  function isPaidTogether(p) {
    return p && p.category === "together" && Number(p.reward_points) >= TOGETHER_PAID_MIN;
  }
  function pointBadgeHTML(points, cls) {
    return '<span class="' + (cls || "board-point-badge") + '">💛 포인트 지급 · ' + fmtNum(points) + "P</span>";
  }

  function boardCardHTML(p) {
    var cat = CAT[p.category] || { label: p.category };
    var author = state.authors[p.author_id] || {};
    var nick = author.nickname || "크리에이터";
    var closed = p.status === "closed";
    var reward = "";
    var togetherInfo = "";
    if (p.category === "together") {
      var ti = parseTogether(p.body);
      if (ti.region || ti.date || ti.time || ti.request || ti.place) {
        var chips = "";
        if (ti.region) chips += '<span class="bt-chip"><b>지역</b>' + esc(ti.region) + "</span>";
        if (ti.date) chips += '<span class="bt-chip"><b>날짜</b>' + esc(ti.date) + "</span>";
        if (ti.time) chips += '<span class="bt-chip"><b>시간</b>' + esc(ti.time) + "</span>";
        if (ti.place) chips += '<span class="bt-chip"><b>장소</b>' + esc(ti.place) + "</span>";
        togetherInfo = '<span class="board-together-info">' + chips +
          (ti.request ? '<span class="bt-request"><b>요청</b>' + esc(ti.request) + "</span>" : "") + "</span>";
      }
      if (isPaidTogether(p)) reward = pointBadgeHTML(p.reward_points, "board-point-badge");
      else reward = '<span class="board-free-badge">무료 품앗이</span>';
    } else if (p.category === "swap") {
      reward = '<span class="board-swap">1:1 교환</span>';
    }
    return (
      '<li class="board-item">' +
        '<button type="button" class="board-card' + (closed ? " is-closed" : "") + '" data-post-id="' + esc(p.id) + '">' +
          '<span class="board-top">' +
            '<span class="board-cat board-cat-' + esc(p.category) + '">' + esc(cat.label) + "</span>" +
            (p.category !== "together" && p.location ? '<span class="board-loc"><b>지역</b>' + esc(p.location) + "</span>" : "") +
            (closed ? '<span class="board-closed">마감</span>' : "") +
          "</span>" +
          (reward && p.category === "together" ? '<span class="board-point-row">' + reward + "</span>" : "") +
          '<strong class="board-title">' + esc(p.title) + "</strong>" +
          togetherInfo +
          ((state.postImages[p.id] && state.postImages[p.id][0] && state.postImages[p.id][0].url)
            ? '<span class="board-thumb"><img src="' + esc(state.postImages[p.id][0].url) + '" alt="" loading="lazy"></span>'
            : "") +
          '<span class="board-excerpt">' + esc(excerptOf(p.body)) + "</span>" +
          '<span class="board-foot">' +
            '<span class="board-author">' + esc(nick) + "</span>" +
            '<span class="board-time">' + esc(timeAgo(p.bumped_at || p.created_at)) + "</span>" +
            (p.category === "swap" ? reward : "") +
          "</span>" +
        "</button>" +
      "</li>"
    );
  }

  function boardGuideHTML(tab) {
    if (tab === "together") {
      return "<strong>동행·촬영</strong> — 함께 촬영하거나 동행할 크리에이터를 구해요. " +
        "<strong>무료 품앗이(0P)</strong> 또는 <strong>포인트 지급</strong> 중 골라 올릴 수 있고, 포인트 지급은 <strong>0P부터 100,000P까지</strong> 자유롭게 정할 수 있어요(100P 단위 권장). " +
        "빨리 구하고 싶으면 포인트를 올려 보세요! 글 작성 수수료 <strong>" + fmtNum(rules.fee_post_together) + "P</strong>. " +
        "지급 포인트는 에스크로로 잠겼다가 글을 마감하거나 삭제하면 남은 보상이 자동으로 돌아와요.";
    }
    if (tab === "swap") {
      return "<strong>교환·쉐어 — 교환은 당사자 간 책임임을 확인합니다.</strong> " +
        "협찬 제품뿐 아니라 안 쓰는 물건도 자유롭게 교환·나눔해요. " +
        "사진은 최대 <strong>" + MAX_IMAGES + "장</strong>, 만날 수 있는 <strong>지역(성수·홍대·강남 등)</strong>과 함께 올려 보세요. " +
        "대화는 <strong>브레터 1:1 채팅</strong>으로 이어져요. " +
        "글 작성 수수료 <strong>" + fmtNum(rules.fee_post_swap) + "P</strong>.";
    }
    if (tab === "daily_talk") {
      return "<strong>라운지 톡</strong> — 협찬 밖에서도 카페·스냅·전시 동행이나 협업 이야기를 자유롭게 나눠요. " +
        "단순 맞팔·자기홍보 글은 금지이며, 글을 올리면 <strong>" + fmtNum(rules.fee_post_daily) + "P</strong>가 차감돼요. " +
        "신고가 누적된 글은 숨김 처리됩니다.";
    }
    return "";
  }

  function renderBoard() {
    var list = $("#boardList");
    var empty = $("#boardEmpty");
    var count = $("#boardCount");
    if (!list) return;

    if (state.error) {
      list.innerHTML = "";
      if (empty) empty.hidden = false;
      var et = $("#boardEmptyTitle"), ed = $("#boardEmptyDesc");
      if (et) et.textContent = "게시판을 불러오지 못했어요.";
      if (ed) ed.textContent = state.error;
      if (count) count.textContent = "";
      return;
    }
    var items = filteredPosts();
    if (count) count.textContent = "글 " + fmtNum(items.length) + "개";
    list.innerHTML = items.map(boardCardHTML).join("");
    if (empty) {
      if (items.length === 0) {
        empty.hidden = false;
        var t = $("#boardEmptyTitle"), d = $("#boardEmptyDesc");
        var filterOn = (state.region && state.region !== "all") || state.pointsOnly;
        if (t) t.textContent = state.posts.length === 0
          ? "아직 등록된 글이 없어요. 첫 번째 글을 남겨 보세요!"
          : (filterOn ? "이 조건에 맞는 글이 없어요. 필터를 바꿔 보세요."
            : "이 분류에는 아직 글이 없어요. 첫 번째 글을 남겨 보세요!");
        if (d) d.textContent = "로그인 후 글쓰기 버튼을 눌러 글을 올려 보세요.";
      } else {
        empty.hidden = true;
      }
    }
    var guide = $("#boardGuide");
    if (guide) {
      var g = boardGuideHTML(state.tab);
      guide.innerHTML = g;
      guide.hidden = !g;
    }
  }

  function loadAuthors() {
    var ids = {};
    state.posts.forEach(function (p) { if (p.author_id) ids[p.author_id] = true; });
    var idList = Object.keys(ids);
    if (!idList.length) return Promise.resolve();
    return sb.from("public_profiles").select("id,nickname,avatar_url").in("id", idList).then(function (res) {
      if (res.error) { pushErr(res.error); return; }
      (res.data || []).forEach(function (a) { state.authors[a.id] = a; });
    }).catch(function (e) { pushErr(e); });
  }

  function loadPostImages() {
    if (!imagesReady() || !sb) return Promise.resolve();
    var ids = state.posts.map(function (p) { return p.id; });
    if (!ids.length) { state.postImages = {}; return Promise.resolve(); }
    return sb.from("lounge_images")
      .select("post_id,url,path,sort_order")
      .in("post_id", ids)
      .order("sort_order", { ascending: true })
      .then(function (res) {
        if (res.error) { pushErr(res.error); return; }
        var map = {};
        (res.data || []).forEach(function (img) {
          if (!img || !img.post_id) return;
          (map[img.post_id] = map[img.post_id] || []).push(img);
        });
        state.postImages = map;
      }).catch(function (e) { pushErr(e); });
  }

  function loadPosts() {
    if (!sb) {
      state.error = "연결을 불러오지 못했어요. 잠시 후 새로고침해 주세요.";
      state.loaded = true;
      renderBoard();
      return Promise.resolve();
    }
    state.loading = true;
    return sb.from("lounge_posts")
      .select("id,author_id,category,title,body,location,reward_points,escrow_points,swap_allowed,swap_allowed_note,swap_keep_until,swap_item_state,status,report_count,bumped_at,created_at")
      .in("status", ["open", "closed"])
      .order("bumped_at", { ascending: false })
      .limit(100)
      .then(function (res) {
        if (res.error) {
          pushErr(res.error);
          state.error = mapDbError(res.error);
          state.posts = [];
        } else {
          state.error = null;
          state.posts = res.data || [];
        }
        state.loaded = true;
        state.loading = false;
        return loadAuthors();
      })
      .then(function () {
        return loadPostImages();
      })
      .then(function () {
        renderBoard();
      })
      .catch(function (e) {
        pushErr(e);
        state.loading = false;
        state.loaded = true;
        state.error = mapDbError(e);
        renderBoard();
      });
  }

  /* --------------------------------------------------------- modal infra */
  var louOverlay = null;
  var louLastFocus = null;

  function ensureLouOverlay() {
    if (louOverlay) return louOverlay;
    louOverlay = document.createElement("div");
    louOverlay.id = "loungeOverlay";
    louOverlay.className = "modal-backdrop lounge-backdrop";
    louOverlay.hidden = true;
    document.body.appendChild(louOverlay);
    louOverlay.addEventListener("click", function (e) {
      if (e.target === louOverlay) closeLouModal();
      var t = e.target.closest ? e.target.closest("[data-lm-close]") : null;
      if (t) closeLouModal();
    });
    document.addEventListener("keydown", function (e) {
      if (!louOverlay || louOverlay.hidden) return;
      if (e.key === "Escape") closeLouModal();
    });
    return louOverlay;
  }
  function openLouModal(html) {
    ensureLouOverlay();
    if (!louLastFocus) louLastFocus = document.activeElement;
    louOverlay.innerHTML = html;
    louOverlay.hidden = false;
    document.body.classList.add("modal-open");
    var m = $(".modal", louOverlay);
    if (m && m.focus) m.focus();
  }
  function closeLouModal() {
    if (!louOverlay || louOverlay.hidden) return;
    louOverlay.hidden = true;
    louOverlay.innerHTML = "";
    document.body.classList.remove("modal-open");
    if (louLastFocus && louLastFocus.focus) {
      try { louLastFocus.focus(); } catch (e) { /* noop */ }
    }
    louLastFocus = null;
  }

  function armButton(btn, armedLabel, onConfirm) {
    if (btn.dataset.armed === "1") {
      btn.dataset.armed = "";
      clearTimeout(Number(btn.dataset.armT));
      btn.disabled = true;
      onConfirm();
      return;
    }
    btn.dataset.armed = "1";
    if (!btn.dataset.label) btn.dataset.label = btn.textContent;
    btn.textContent = armedLabel;
    btn.classList.add("is-armed");
    btn.dataset.armT = String(setTimeout(function () {
      btn.dataset.armed = "";
      btn.textContent = btn.dataset.label;
      btn.classList.remove("is-armed");
    }, 4000));
  }

  /* ------------------------------------------------------ detail modal */
  function findPost(id) {
    for (var i = 0; i < state.posts.length; i++) if (state.posts[i].id === id) return state.posts[i];
    return null;
  }

  function openDetail(id) {
    var p = findPost(id);
    if (!p) return;
    var me = A && A.getUser ? A.getUser() : null;
    var mine = !!(me && me.id === p.author_id);
    var cat = CAT[p.category] || { label: p.category };
    var author = state.authors[p.author_id] || {};
    var nick = author.nickname || "크리에이터";
    var parts = splitContact(p.body);
    var closed = p.status === "closed";
    var ti = p.category === "together" ? parseTogether(p.body) : null;
    var bodyText = ti ? ti.rest : parts.body;
    var togetherTagBadge = "";
    if (p.category === "together") {
      togetherTagBadge = isPaidTogether(p)
        ? pointBadgeHTML(p.reward_points, "detail-point-badge")
        : '<span class="detail-free-badge">무료 품앗이</span>';
    }

    var extra = "";
    if (p.category === "together") {
      if (ti && (ti.region || ti.place || ti.date || ti.time || ti.request)) {
        var rows = "";
        if (ti.region) rows += '<div><em>지역</em><b>' + esc(ti.region) + "</b></div>";
        if (ti.place) rows += '<div><em>상세 장소</em><b>' + esc(ti.place) + "</b></div>";
        if (ti.date || ti.time) rows += '<div><em>날짜 · 시간</em><b>' + esc((ti.date + " " + ti.time).trim()) + "</b></div>";
        if (ti.request) rows += '<div><em>요청 내용 · 소요 시간</em><b>' + esc(ti.request) + "</b></div>";
        extra += '<div class="detail-box detail-box-together"><span>동행·촬영 정보</span><div class="detail-together-grid">' + rows + "</div></div>";
      }
      if (isPaidTogether(p)) {
        extra += '<div class="detail-box detail-box-reward"><span>포인트 지급</span><strong>💛 ' + fmtNum(p.reward_points) + "P</strong>" +
          (Number(p.escrow_points) > 0 ? '<small>남은 에스크로 ' + fmtNum(p.escrow_points) + "P</small>" : "<small>에스크로 정산 완료</small>") + "</div>";
      } else {
        extra += '<div class="detail-box detail-box-free"><span>보상 방식</span><strong>무료 품앗이</strong><small>포인트 지급 없이 서로의 촬영·동행을 돕는 글입니다.</small></div>';
      }
    }
    if (p.category === "swap") {
      var sw = [];
      if (p.swap_item_state) sw.push("상태: " + esc(p.swap_item_state));
      if (p.swap_keep_until) sw.push("유지 기간 종료일: " + esc(p.swap_keep_until));
      if (p.swap_allowed_note) sw.push("확인 메모: " + esc(p.swap_allowed_note));
      sw.push("교환은 당사자 간 책임임을 확인합니다.");
      extra += '<div class="detail-box detail-box-swap"><span>교환·쉐어 확인</span>' + sw.map(function (s) { return "<small>" + s + "</small>"; }).join("") + "</div>";
    }

    var imgs = state.postImages[p.id] || [];
    if (imgs.length) {
      extra += '<div class="detail-images" aria-label="첨부 사진">' + imgs.map(function (im) {
        if (!im || !im.url) return "";
        return '<a class="detail-image" href="' + esc(im.url) + '" target="_blank" rel="noopener"><img src="' + esc(im.url) + '" alt="첨부 사진" loading="lazy"></a>';
      }).join("") + "</div>";
    }

    var actions = "";
    if (mine) {
      if (!closed) {
        actions += '<button type="button" class="detail-btn" id="detailBump">끌어올리기 <small>' + fmtNum(rules.fee_bump) + "P</small></button>";
        actions += '<button type="button" class="detail-btn" id="detailClose">마감하기</button>';
      }
      actions += '<button type="button" class="detail-btn detail-btn-danger" id="detailDelete">삭제</button>';
    } else {
      actions += '<button type="button" class="detail-btn detail-btn-chat" id="detailChatBtn">💬 1:1 채팅하기</button>';
      actions += '<button type="button" class="detail-btn detail-btn-danger" id="detailReportBtn">신고</button>';
    }

    var html =
      '<div class="modal detail-modal" role="dialog" aria-modal="true" aria-labelledby="detailTitle" tabindex="-1">' +
        '<button type="button" class="modal-close" data-lm-close aria-label="닫기">×</button>' +
        '<div class="modal-body detail-body">' +
          '<div class="detail-tags">' +
            '<span class="board-cat board-cat-' + esc(p.category) + '">' + esc(cat.label) + "</span>" +
            (p.category !== "together" && p.location ? '<span class="board-loc"><b>지역</b>' + esc(p.location) + "</span>" : "") +
            togetherTagBadge +
            (closed ? '<span class="board-closed">마감됨</span>' : "") +
          "</div>" +
          '<h2 class="detail-title" id="detailTitle">' + esc(p.title) + "</h2>" +
          '<p class="detail-meta">' + esc(nick) + " · " + esc(fmtFull(p.created_at)) + "</p>" +
          '<div class="detail-content">' + esc(bodyText).replace(/\n/g, "<br>") + "</div>" +
          (parts.contact ? (function () {
            var pc = parseContact(parts.contact);
            if (pc.key === "chat") {
              return '<div class="detail-contact detail-contact-chat"><span>연락 방법 · 브레터 1:1 채팅</span><p>브레터 1:1 채팅으로 대화해요.</p></div>';
            }
            // 예전 글에 적힌 외부 연락처(인스타그램 DM·카카오 오픈채팅 등)는 그대로 표시하고,
            // 새 대화는 브레터 1:1 채팅으로 이어지도록 안내합니다.
            var label = pc.label ? "연락 방법 · " + pc.label : "연락 방법";
            return '<div class="detail-contact detail-contact-legacy"><span>' + esc(label) + "</span><p>" + esc(pc.value || parts.contact) + "</p>" +
              '<small>예전에 적힌 연락처예요. 대화는 브레터 1:1 채팅으로도 이어갈 수 있어요.</small></div>';
          })() : "") +
          extra +
          '<div class="detail-actions">' + actions + "</div>" +
          (!mine ? '<p class="detail-chat-hint">💬 대화는 브레터 안에서 안전하게 진행돼요 · 새 메시지 알림 지원</p>' : "") +
          '<p class="detail-msg" id="detailMsg" role="status" aria-live="polite"></p>' +
          '<div class="detail-report" id="detailReport" hidden>' +
            '<label class="detail-report-label" for="detailReportReason">신고 사유</label>' +
            '<textarea id="detailReportReason" rows="3" maxlength="300" placeholder="어떤 문제가 있는지 적어 주세요. (예: 단순 홍보·맞팔, 계약 위반, 허위 정보)"></textarea>' +
            '<div class="detail-report-actions">' +
              '<button type="button" class="detail-btn" id="detailReportCancel">취소</button>' +
              '<button type="button" class="detail-btn detail-btn-danger" id="detailReportSubmit">신고 보내기</button>' +
            "</div>" +
          "</div>" +
        "</div>" +
        '<div class="modal-foot detail-foot">' + (mine ? "내가 쓴 글" : "신고가 누적되면 자동으로 숨김 처리돼요") + "</div>" +
      "</div>";
    openLouModal(html);

    var msgEl = $("#detailMsg");
    function say(t, isErr) { if (msgEl) { msgEl.textContent = t; msgEl.classList.toggle("is-error", !!isErr); } }

    var chatBtn = $("#detailChatBtn");
    if (chatBtn) {
      chatBtn.addEventListener("click", function () {
        if (window.BletterChat && window.BletterChat.openForPost) window.BletterChat.openForPost(p);
        else toast(SOON_MSG);
      });
    }

    var bumpBtn = $("#detailBump");
    if (bumpBtn) {
      bumpBtn.addEventListener("click", function () {
        armButton(bumpBtn, "다시 누르면 끌어올려요", function () {
          sb.rpc("bump_lounge_post", { p_post_id: p.id }).then(function (res) {
            if (res.error) { say(mapDbError(res.error), true); bumpBtn.disabled = false; bumpBtn.textContent = bumpBtn.dataset.label || "끌어올리기"; return; }
            toast("글을 위로 올렸어요. " + fmtNum((res.data && res.data.fee) || rules.fee_bump) + "P 사용");
            return Promise.all([loadPosts(), A.refreshProfile()]).then(function () { closeLouModal(); });
          }).catch(function (e) { say(mapDbError(e), true); bumpBtn.disabled = false; });
        });
      });
    }

    var closeBtn = $("#detailClose");
    if (closeBtn) {
      closeBtn.addEventListener("click", function () {
        armButton(closeBtn, "다시 누르면 마감돼요", function () {
          sb.from("lounge_posts").update({ status: "closed" }).eq("id", p.id).then(function (res) {
            if (res.error) { say(mapDbError(res.error), true); closeBtn.disabled = false; closeBtn.textContent = closeBtn.dataset.label || "마감하기"; return; }
            toast(Number(p.escrow_points) > 0
              ? "마감했어요. 남은 보상 " + fmtNum(p.escrow_points) + "P는 자동으로 돌아왔어요."
              : "글을 마감했어요.");
            return Promise.all([loadPosts(), A.refreshProfile()]).then(function () { closeLouModal(); });
          }).catch(function (e) { say(mapDbError(e), true); closeBtn.disabled = false; });
        });
      });
    }

    var delBtn = $("#detailDelete");
    if (delBtn) {
      delBtn.addEventListener("click", function () {
        armButton(delBtn, "다시 누르면 삭제돼요", function () {
          sb.from("lounge_posts").delete().eq("id", p.id).then(function (res) {
            if (res.error) { say(mapDbError(res.error), true); delBtn.disabled = false; delBtn.textContent = delBtn.dataset.label || "삭제"; return; }
            toast("글을 삭제했어요.");
            return Promise.all([loadPosts(), A.refreshProfile()]).then(function () { closeLouModal(); });
          }).catch(function (e) { say(mapDbError(e), true); delBtn.disabled = false; });
        });
      });
    }

    var repBtn = $("#detailReportBtn");
    if (repBtn) {
      repBtn.addEventListener("click", function () {
        var box = $("#detailReport");
        if (box) box.hidden = !box.hidden;
        var ta = $("#detailReportReason");
        if (ta && box && !box.hidden) ta.focus();
      });
    }
    var repCancel = $("#detailReportCancel");
    if (repCancel) repCancel.addEventListener("click", function () { var box = $("#detailReport"); if (box) box.hidden = true; });
    var repSubmit = $("#detailReportSubmit");
    if (repSubmit) {
      repSubmit.addEventListener("click", function () {
        var ta = $("#detailReportReason");
        var reason = (ta && ta.value || "").trim();
        if (reason.length < 2) { say("신고 사유를 2자 이상 적어 주세요.", true); return; }
        repSubmit.disabled = true;
        sb.rpc("report_lounge_post", { p_post_id: p.id, p_reason: reason }).then(function (res) {
          repSubmit.disabled = false;
          if (res.error) { say(mapDbError(res.error), true); return; }
          var d = res.data || {};
          if (d.already_reported) { say("이미 신고한 글이에요.", false); return; }
          toast(d.hidden ? "신고가 접수되어 숨김 처리됐어요." : "신고가 접수됐어요. (누적 " + d.report_count + "건)");
          return loadPosts().then(function () { if (d.hidden) closeLouModal(); });
        }).catch(function (e) { repSubmit.disabled = false; say(mapDbError(e), true); });
      });
    }
  }

  /* -------------------------------------------------------- write modal */
  var writeGroup = "together";

  function writeCat() {
    if (writeGroup === "daily_talk") {
      var r = document.querySelector('#writeForm input[name="subcat"]:checked');
      return r ? r.value : "daily";
    }
    return writeGroup;
  }
  function feeFor(cat) {
    if (cat === "together") return Number(rules.fee_post_together || 0);
    if (cat === "swap") return Number(rules.fee_post_swap || 0);
    if (cat === "daily") return Number(rules.fee_post_daily || 0);
    return Number(rules.fee_post_talk || 0);
  }

  function togetherRegionOptionsHTML() {
    return '<option value="">지역을 선택해 주세요</option>' + TOGETHER_REGIONS.map(function (r) {
      return '<option value="' + esc(r) + '">' + esc(r) + "</option>";
    }).join("");
  }

  function writeModalHTML(initialGroup) {
    return (
      '<div class="modal write-modal" role="dialog" aria-modal="true" aria-labelledby="writeTitle" tabindex="-1">' +
        '<button type="button" class="modal-close" data-lm-close aria-label="닫기">×</button>' +
        '<div class="modal-body write-body">' +
          '<p class="auth-eyebrow">WRITE A POST</p>' +
          '<h2 class="write-title" id="writeTitle">라운지에 글쓰기</h2>' +
          '<p class="write-lead">어떤 글을 올릴까요? 글 작성 수수료는 모든 카테고리 <strong>' + fmtNum(WRITE_FEE) + 'P</strong>예요.</p>' +
          '<div class="write-cats" role="tablist" aria-label="글 분류">' +
            '<button type="button" class="write-cat" role="tab" data-wcat="together">동행·촬영</button>' +
            '<button type="button" class="write-cat" role="tab" data-wcat="swap">교환·쉐어</button>' +
            '<button type="button" class="write-cat" role="tab" data-wcat="daily_talk">라운지 톡</button>' +
          "</div>" +
          '<form id="writeForm" novalidate>' +
            '<div class="write-subcat" id="wmSubcat" hidden>' +
              '<label class="write-radio"><input type="radio" name="subcat" value="daily" checked> 일상</label>' +
              '<label class="write-radio"><input type="radio" name="subcat" value="talk"> 자유</label>' +
            "</div>" +
            '<label class="auth-field"><span>제목 <small>2~80자</small></span><input type="text" name="title" maxlength="80" placeholder="한 줄로 알려 주세요" required></label>' +
            '<label class="auth-field"><span>본문 <small>2~3,000자</small></span><textarea name="body" rows="6" maxlength="2800" placeholder="어떤 도움이나 교환이 필요한지 적어 주세요." required></textarea></label>' +

            '<div class="write-together" id="wmTogether" hidden>' +
              '<div class="write-row">' +
                '<label class="auth-field"><span>지역 <small>필수</small></span>' +
                  '<select name="tRegion" required>' + togetherRegionOptionsHTML() + "</select></label>" +
                '<label class="auth-field"><span>상세 장소 <small>선택</small></span>' +
                  '<input type="text" name="tPlace" maxlength="80" placeholder="예: 성수 무신사 뷰티 팝업"></label>' +
              "</div>" +
              '<div class="write-row">' +
                '<label class="auth-field"><span>날짜 <small>선택</small></span><input type="date" name="tDate"></label>' +
                '<label class="auth-field"><span>시간 <small>선택</small></span><input type="time" name="tTime"></label>' +
              "</div>" +
              '<label class="auth-field"><span>요청 내용 · 소요 시간 <small>선택</small></span>' +
                '<input type="text" name="tRequest" maxlength="100" placeholder="예: 아이폰으로 릴스·사진 촬영 · 30분"></label>' +
            "</div>" +

            '<div class="write-reward" id="wmReward" hidden>' +
              '<div class="write-paymode" role="radiogroup" aria-label="보상 방식">' +
                '<label class="write-pay-option"><input type="radio" name="payMode" value="points" checked>' +
                  '<span>포인트 지급 <small>(원하는 만큼 자유 설정)</small></span></label>' +
                '<label class="write-pay-option"><input type="radio" name="payMode" value="free">' +
                  '<span>무료 품앗이 <small>(0P)</small></span></label>' +
              "</div>" +
              '<div id="wmRewardInputWrap">' +
                '<label class="auth-field"><span>지급 포인트 <small>0P ~ 100,000P · 100P 단위 권장</small></span>' +
                  '<input type="number" name="reward" min="0" max="100000" step="100" value="0" placeholder="예: 500" inputmode="numeric"></label>' +
                '<p class="write-hint">빨리 구하고 싶으면 포인트를 올려 보세요! 0P면 무료 품앗이로 표시돼요. ' + TOGETHER_ESCROW_HINT + '</p>' +
              "</div>" +
              '<p class="write-hint" id="wmFreeHint" hidden>무료 품앗이는 포인트 없이 서로의 촬영·동행을 돕는 글이에요. 포인트를 걸고 싶으면 <strong>포인트 지급</strong>을 선택해 보세요.</p>' +
            "</div>" +

            '<div class="write-swap" id="wmSwap" hidden>' +
              '<div class="write-swap-region" id="wmSwapRegion">' +
                '<label class="auth-field"><span>지역 <small>선택</small></span>' +
                  '<input type="text" name="swapLocation" id="wmSwapLocation" maxlength="40" placeholder="예: 성수·홍대·강남" autocomplete="off"></label>' +
                '<div class="write-region-chips" id="wmSwapRegionChips" role="group" aria-label="추천 지역">' +
                  TOGETHER_REGIONS.map(function (r) {
                    return '<button type="button" class="region-chip" data-swap-region="' + esc(r) + '">' + esc(r) + "</button>";
                  }).join("") +
                "</div>" +
                '<p class="write-hint">성수·홍대·강남처럼 만날 수 있는 동네를 함께 올려요. 비워 두어도 돼요.</p>' +
              "</div>" +
              '<label class="write-check"><input type="checkbox" name="swapAck">' +
                "<span>교환은 당사자 간 책임임을 확인합니다.</span></label>" +
              '<div class="write-images" id="wmImages">' +
                '<div class="write-images-head">' +
                  '<span class="write-images-title">사진 첨부 <small>최대 ' + MAX_IMAGES + '장</small></span>' +
                  '<span class="write-images-count" id="wmImageCount">0 / ' + MAX_IMAGES + "</span>" +
                "</div>" +
                '<div class="write-images-grid" id="wmImagePreview"></div>' +
                '<label class="write-images-add" id="wmImageAdd">' +
                  '<input type="file" id="wmImageInput" name="images" accept="image/*" multiple hidden>' +
                  '<span class="write-images-plus" aria-hidden="true">＋</span><span>사진 추가</span>' +
                "</label>" +
                '<p class="write-hint" id="wmImageHint">' + (imagesReady()
                  ? "선택한 사진은 최대 " + MAX_IMAGE_SIDE + "px JPEG로 자동 압축돼요."
                  : "사진 저장소 오픈 준비 중 — 지금은 미리보기·압축까지만 돼요.") + "</p>" +
              "</div>" +
              '<div class="write-row">' +
                '<label class="auth-field"><span>제품 상태 <small>선택</small></span>' +
                  '<select name="itemState"><option value="">선택해 주세요</option><option>미개봉</option><option>미사용</option><option>사용감 적음</option><option>사용감 있음</option></select></label>' +
                '<label class="auth-field"><span>유지 기간 종료일 <small>선택</small></span><input type="date" name="keepUntil"></label>' +
              "</div>" +
              '<label class="auth-field"><span>확인 메모 <small>선택</small></span><input type="text" name="swapNote" maxlength="200" placeholder="예: 유지 기간 종료 후 교환 가능"></label>' +
            "</div>" +

            '<div class="write-rules" id="wmRules" hidden>' +
              "<strong>단순 홍보·맞팔 글은 금지돼요.</strong> 라운지 톡 글은 <strong id=\"wmRulesFee\">10P</strong>가 차감되고, 신고가 누적된 글은 숨김 처리돼요." +
            "</div>" +

            '<label class="auth-field" id="wmLocationWrap"><span>지역 <small>선택</small></span><input type="text" name="location" maxlength="40" placeholder="예: 서울 성수"></label>' +
            '<div class="write-contact" id="wmContact">' +
              '<div class="write-contact-head"><span>연락 방법</span><strong>브레터 1:1 채팅</strong></div>' +
              '<p class="write-hint">대화는 브레터 안에서 안전하게 진행돼요 · 새 메시지 알림 지원</p>' +
            "</div>" +

            '<div class="write-fee" id="wmFee">' +
              '<span>글 작성 수수료 <strong id="wmFeeVal">0P</strong></span>' +
              '<span>보상 에스크로 <strong id="wmEscrowVal">0P</strong></span>' +
              '<span>보유 포인트 <strong id="wmBalanceVal">-</strong></span>' +
              '<span>등록 후 남는 포인트 <strong id="wmAfterVal">-</strong></span>' +
            "</div>" +
            '<p class="auth-msg" id="wmMsg" role="alert" hidden></p>' +
            '<div class="write-actions">' +
              '<button type="button" class="btn-ghost" data-lm-close>취소</button>' +
              '<button type="submit" class="auth-submit write-submit" id="wmSubmit">등록하기</button>' +
            "</div>" +
          "</form>" +
        "</div>" +
      "</div>"
    );
  }

  /* ------------------------------------------- 이미지 첨부 (최대 4장 · canvas 압축) */
  var writeImages = [];

  function loadImageFromFile(file) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () { URL.revokeObjectURL(url); resolve(img); };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error("image_load_failed")); };
      img.src = url;
    });
  }

  /* 업로드 전 canvas 리사이즈 — 최대 1280px JPEG 압축 헬퍼 */
  function resizeImageToJpeg(file, maxSide, quality) {
    maxSide = maxSide || MAX_IMAGE_SIDE;
    quality = quality || JPEG_QUALITY;
    return loadImageFromFile(file).then(function (img) {
      var w = img.naturalWidth || img.width || 0;
      var h = img.naturalHeight || img.height || 0;
      if (!w || !h) throw new Error("image_empty");
      var scale = Math.min(1, maxSide / Math.max(w, h));
      var tw = Math.max(1, Math.round(w * scale));
      var th = Math.max(1, Math.round(h * scale));
      var canvas = document.createElement("canvas");
      canvas.width = tw;
      canvas.height = th;
      var ctx = canvas.getContext("2d");
      ctx.fillStyle = "#FFFFFF";
      ctx.fillRect(0, 0, tw, th);
      ctx.drawImage(img, 0, 0, tw, th);
      return new Promise(function (resolve, reject) {
        canvas.toBlob(function (blob) {
          if (!blob) { reject(new Error("image_compress_failed")); return; }
          var reader = new FileReader();
          reader.onload = function () {
            resolve({
              blob: blob,
              dataUrl: String(reader.result || ""),
              width: tw,
              height: th,
              name: String(file.name || "photo").replace(/\.[^.]+$/, "") + ".jpg"
            });
          };
          reader.onerror = function () { reject(new Error("image_read_failed")); };
          reader.readAsDataURL(blob);
        }, "image/jpeg", quality);
      });
    });
  }

  function renderWriteImages() {
    var grid = $("#wmImagePreview");
    if (grid) {
      grid.innerHTML = writeImages.map(function (im, i) {
        return '<div class="write-image-item">' +
          '<img src="' + esc(im.dataUrl) + '" alt="첨부 사진 ' + (i + 1) + '">' +
          '<button type="button" class="write-image-x" data-img-remove="' + i + '" aria-label="사진 삭제">×</button>' +
        "</div>";
      }).join("");
    }
    var count = $("#wmImageCount");
    if (count) count.textContent = writeImages.length + " / " + MAX_IMAGES;
    var add = $("#wmImageAdd");
    if (add) add.classList.toggle("is-full", writeImages.length >= MAX_IMAGES);
    var input = $("#wmImageInput");
    if (input) input.disabled = writeImages.length >= MAX_IMAGES;
    updateFee();
  }

  function onPickImages() {
    var input = $("#wmImageInput");
    if (!input) return;
    var files = Array.prototype.slice.call(input.files || []);
    input.value = "";
    if (!files.length) return;
    var room = MAX_IMAGES - writeImages.length;
    if (room <= 0) { showWriteMsg("사진은 최대 " + MAX_IMAGES + "장까지 첨부할 수 있어요.", true); return; }
    var images = files.filter(function (f) { return /^image\//.test(f.type || ""); });
    if (!images.length) { showWriteMsg("이미지 파일만 첨부할 수 있어요. (JPG · PNG · WebP)", true); return; }
    var accepted = images.slice(0, room);
    if (images.length > room) showWriteMsg("사진은 최대 " + MAX_IMAGES + "장까지 첨부할 수 있어요. " + room + "장만 추가했어요.", true);
    Promise.all(accepted.map(function (f) {
      return resizeImageToJpeg(f, MAX_IMAGE_SIDE, JPEG_QUALITY).catch(function (err) { pushErr(err); return null; });
    })).then(function (list) {
      list.forEach(function (im) { if (im && writeImages.length < MAX_IMAGES) writeImages.push(im); });
      renderWriteImages();
    });
  }

  function uploadLoungeImages(profile, postId) {
    var bucket = CFG_RT.bucket || "lounge-images";
    var tasks = writeImages.map(function (im, i) {
      var path = profile.id + "/" + postId + "/" + i + "-" + Date.now().toString(36) + "-" +
        Math.random().toString(36).slice(2, 8) + ".jpg";
      return sb.storage.from(bucket)
        .upload(path, im.blob, { contentType: "image/jpeg", upsert: false, cacheControl: "31536000" })
        .then(function (res) {
          if (res.error) throw res.error;
          var pub = sb.storage.from(bucket).getPublicUrl(path);
          return {
            path: path,
            url: (pub && pub.data && pub.data.publicUrl) || "",
            width: im.width,
            height: im.height,
            sort_order: i
          };
        });
    });
    return Promise.all(tasks);
  }

  function syncSwapRegionChips() {
    var input = $("#wmSwapLocation");
    if (!input) return;
    var val = String(input.value || "").trim();
    $$(".region-chip", louOverlay).forEach(function (c) {
      c.classList.toggle("is-active", c.getAttribute("data-swap-region") === val);
    });
  }

  function setWriteGroup(group) {
    writeGroup = group;
    $$(".write-cat", louOverlay).forEach(function (b) {
      var on = b.getAttribute("data-wcat") === group;
      b.classList.toggle("is-active", on);
      b.setAttribute("aria-selected", on ? "true" : "false");
    });
    var sub = $("#wmSubcat"), rew = $("#wmReward"), sw = $("#wmSwap"), ru = $("#wmRules"), tw = $("#wmTogether");
    if (sub) sub.hidden = group !== "daily_talk";
    if (rew) rew.hidden = group !== "together";
    if (tw) tw.hidden = group !== "together";
    if (sw) sw.hidden = group !== "swap";
    if (ru) ru.hidden = group !== "daily_talk";
    var locWrap = $("#wmLocationWrap");
    if (locWrap) locWrap.hidden = group !== "daily_talk";
    updateFee();
  }

  function togetherPayMode(form) {
    var r = document.querySelector('#writeForm input[name="payMode"]:checked');
    return (r && r.value) || "points";
  }

  function updateFee() {
    var form = $("#writeForm");
    if (!form) return;
    var cat = writeCat();
    var fee = feeFor(cat);
    var reward = 0;
    var minInvalid = false;
    if (cat === "together") {
      var isFree = togetherPayMode(form) === "free";
      var rwWrap = $("#wmRewardInputWrap"), freeHint = $("#wmFreeHint");
      if (rwWrap) rwWrap.hidden = isFree;
      if (freeHint) freeHint.hidden = !isFree;
      $$(".write-pay-option", form).forEach(function (opt) {
        var inp = opt.querySelector('input[name="payMode"]');
        opt.classList.toggle("is-on", !!(inp && inp.checked));
      });
      if (isFree) {
        reward = 0;
      } else {
        var rewardRaw = String(form.reward.value == null ? "" : form.reward.value).trim();
        reward = parseInt(rewardRaw, 10);
        if (rewardRaw === "" || !isFinite(reward) || reward < 0 || reward > TOGETHER_MAX_POINTS) minInvalid = true;
        if (!isFinite(reward) || reward < 0) reward = 0;
        if (reward > TOGETHER_MAX_POINTS) reward = TOGETHER_MAX_POINTS;
      }
    }
    var escrow = reward;
    var profile = A && A.getProfile ? A.getProfile() : null;
    var bal = profile ? Number(profile.points || 0) : null;
    function setText(sel, t) { var el = $(sel); if (el) el.textContent = t; }
    setText("#wmFeeVal", fmtNum(fee) + "P");
    setText("#wmEscrowVal", fmtNum(escrow) + "P");
    setText("#wmBalanceVal", bal == null ? "-" : fmtNum(bal) + "P");
    var after = bal == null ? null : bal - fee - escrow;
    setText("#wmAfterVal", after == null ? "-" : fmtNum(after) + "P");
    var afterEl = $("#wmAfterVal");
    if (afterEl) afterEl.classList.toggle("is-short", after != null && after < 0);
    var rf = $("#wmRulesFee");
    if (rf) rf.textContent = fmtNum(feeFor(cat)) + "P";

    var submit = $("#wmSubmit");
    var ack = form.swapAck ? form.swapAck.checked : true;
    var needAck = cat === "swap" && !ack;
    var imgsBlocked = cat === "swap" && writeImages.length > 0 && !imagesReady();
    var short = after != null && after < 0;
    if (submit) {
      submit.disabled = needAck || short || imgsBlocked || minInvalid;
      submit.title = needAck ? "교환은 당사자 간 책임임을 확인합니다.에 체크해 주세요."
        : (imgsBlocked ? "사진 저장소 오픈 준비 중이에요. 사진을 빼면 지금 바로 등록할 수 있어요."
        : (minInvalid ? TOGETHER_REWARD_MSG
        : (short ? "포인트가 부족해요." : "")));
    }
    if (needAck) showWriteMsg("교환·쉐어 글은 ‘교환은 당사자 간 책임임을 확인합니다.’에 체크해야 등록할 수 있어요.", false);
    else if (imgsBlocked) showWriteMsg("사진 저장소가 아직 연결되지 않았어요. 사진을 빼고 등록하거나 저장소 연결 후 다시 시도해 주세요.", true);
    else if (minInvalid) showWriteMsg(TOGETHER_REWARD_MSG, true);
    else if (short) showWriteMsg("포인트가 부족해요. 필요 " + fmtNum(fee + escrow) + "P · 보유 " + fmtNum(bal) + "P", true);
    else showWriteMsg("", false);
  }

  function showWriteMsg(msg, isErr) {
    var el = $("#wmMsg");
    if (!el) return;
    el.hidden = !msg;
    el.textContent = msg || "";
    el.classList.toggle("is-ok", !!msg && !isErr);
    el.classList.toggle("is-error", !!msg && !!isErr);
  }

  function openWriteModal(prefixGroup) {
    if (!A || !A.isLoggedIn()) {
      pendingWrite = "together";
      if (A) A.openAuthModal("login", "글을 쓰려면 로그인이 필요해요. 로그인하면 1,000P가 들어와요.");
      return;
    }
    ensureLouOverlay();
    writeImages = [];
    openLouModal(writeModalHTML());
    var form = $("#writeForm");
    if (!form) return;

    var group = "together";
    if (prefixGroup === "swap") group = "swap";
    else if (prefixGroup === "daily_talk" || prefixGroup === "daily" || prefixGroup === "talk") group = "daily_talk";
    if (state.tab === "swap") group = "swap";
    else if (state.tab === "daily_talk") group = "daily_talk";
    else if (state.tab === "together" && !prefixGroup) group = "together";

    $$(".write-cat", louOverlay).forEach(function (b) {
      b.addEventListener("click", function () { setWriteGroup(b.getAttribute("data-wcat")); });
    });
    $$('#writeForm input[name="subcat"]', louOverlay).forEach(function (r) {
      r.addEventListener("change", updateFee);
    });
    if (form.reward) form.reward.addEventListener("input", updateFee);
    if (form.swapAck) form.swapAck.addEventListener("change", updateFee);
    $$('#writeForm input[name="payMode"]', louOverlay).forEach(function (r) {
      r.addEventListener("change", updateFee);
    });

    var swapLocInput = $("#wmSwapLocation");
    var swapChips = $("#wmSwapRegionChips");
    if (swapChips) swapChips.addEventListener("click", function (e) {
      var chip = e.target.closest ? e.target.closest("[data-swap-region]") : null;
      if (!chip || !swapLocInput) return;
      var val = chip.getAttribute("data-swap-region");
      swapLocInput.value = String(swapLocInput.value || "").trim() === val ? "" : val;
      syncSwapRegionChips();
    });
    if (swapLocInput) swapLocInput.addEventListener("input", syncSwapRegionChips);
    var imgInput = $("#wmImageInput");
    if (imgInput) imgInput.addEventListener("change", onPickImages);
    var imgPreview = $("#wmImagePreview");
    if (imgPreview) imgPreview.addEventListener("click", function (e) {
      var rm = e.target.closest ? e.target.closest("[data-img-remove]") : null;
      if (!rm) return;
      var idx = Number(rm.getAttribute("data-img-remove"));
      if (isFinite(idx) && idx >= 0) { writeImages.splice(idx, 1); renderWriteImages(); }
    });

    syncSwapRegionChips();
    renderWriteImages();
    setWriteGroup(group);
    if (A.refreshProfile) {
      A.refreshProfile().then(function () { updateFee(); }).catch(function (e) { pushErr(e); });
    }

    form.addEventListener("submit", function (e) {
      e.preventDefault();
      showWriteMsg("", false);
      var profile = A.getProfile();
      if (!profile) { showWriteMsg("계정 정보를 불러오는 중이에요. 잠시 후 다시 시도해 주세요.", true); return; }
      var cat = writeCat();
      var title = (form.title.value || "").trim();
      var body = (form.body.value || "").trim();
      var loc = "";
      var togetherHeader = "";
      // 연락 방법은 브레터 1:1 채팅 전용 — 외부 DM·오픈채팅·이메일 입력을 받지 않습니다.
      var contact = composeContact("chat", "");
      var reward = 0;
      if (title.length < 2 || title.length > 80) return showWriteMsg("제목은 2~80자로 입력해 주세요.", true);
      if (body.length < 2) return showWriteMsg("본문을 2자 이상 입력해 주세요.", true);
      if (cat === "together") {
        var tRegion = (form.tRegion && form.tRegion.value || "").trim();
        var tPlace = (form.tPlace && form.tPlace.value || "").trim();
        var tDate = (form.tDate && form.tDate.value || "").trim();
        var tTime = (form.tTime && form.tTime.value || "").trim();
        var tRequest = (form.tRequest && form.tRequest.value || "").trim();
        if (!tRegion) return showWriteMsg("지역을 선택해 주세요.", true);
        if (tPlace.length > 80) return showWriteMsg("상세 장소는 80자 이내로 입력해 주세요.", true);
        if (tRequest.length > 100) return showWriteMsg("요청 내용은 100자 이내로 입력해 주세요.", true);
        var when = (tDate + (tTime ? " " + tTime : "")).trim();
        togetherHeader = composeTogetherInfo({ region: tRegion, place: tPlace, when: when, request: tRequest });
        loc = tRegion;
        if (togetherPayMode(form) === "free") {
          reward = 0;
        } else {
          var rewardRaw = String(form.reward.value == null ? "" : form.reward.value).trim();
          reward = parseInt(rewardRaw, 10);
          if (rewardRaw === "" || !isFinite(reward) || reward < 0 || reward > TOGETHER_MAX_POINTS) return showWriteMsg(TOGETHER_REWARD_MSG, true);
        }
      } else if (cat === "swap") {
        loc = String((form.swapLocation && form.swapLocation.value) || "").trim();
      } else {
        loc = String((form.location && form.location.value) || "").trim();
      }
      if (loc.length > 40) return showWriteMsg("지역은 40자 이내로 입력해 주세요.", true);
      if (cat === "swap" && !(form.swapAck && form.swapAck.checked)) {
        return showWriteMsg("교환·쉐어 글은 ‘교환은 당사자 간 책임임을 확인합니다.’에 체크해야 등록할 수 있어요.", true);
      }
      if (cat === "swap" && writeImages.length > 0 && !imagesReady()) {
        return showWriteMsg("사진 저장소가 아직 연결되지 않았어요. 사진을 빼고 등록하거나 저장소 연결 후 다시 시도해 주세요.", true);
      }
      var fullBody = (togetherHeader ? togetherHeader + "\n\n" : "") + body + CONTACT_MARK + contact;
      if (fullBody.length > 3000) return showWriteMsg("본문과 연락 방법을 합쳐 3,000자 이내로 입력해 주세요.", true);
      var fee = feeFor(cat);
      if (Number(profile.points || 0) < fee + reward) {
        return showWriteMsg("포인트가 부족해요. 필요 " + fmtNum(fee + reward) + "P · 보유 " + fmtNum(profile.points) + "P", true);
      }

      var payload = {
        author_id: profile.id,
        category: cat,
        title: title,
        body: fullBody,
        location: loc || null,
        reward_points: cat === "together" ? reward : 0,
        swap_allowed: cat === "swap" ? true : false
      };
      payload.contact_method = "chat";
      if (cat === "swap") {
        payload.swap_item_state = (form.itemState.value || "").trim() || null;
        payload.swap_keep_until = (form.keepUntil.value || "").trim() || null;
        payload.swap_allowed_note = (form.swapAllowedNote ? form.swapAllowedNote.value : (form.swapNote ? form.swapNote.value : "")).trim() || null;
      }

      var submit = $("#wmSubmit");
      var oldLabel = submit ? submit.textContent : "";
      if (submit) { submit.disabled = true; submit.textContent = "등록 중…"; }
      sb.from("lounge_posts").insert(payload).select("id").single().then(function (res) {
        if (res.error) {
          if (submit) { submit.disabled = false; submit.textContent = oldLabel; }
          showWriteMsg(mapDbError(res.error), true);
          return;
        }
        var postId = res.data && res.data.id;
        var pendingImages = writeImages.slice();
        var imageStep = Promise.resolve({ count: 0, ok: true });
        if (imagesReady() && pendingImages.length > 0 && postId) {
          imageStep = uploadLoungeImages(profile, postId).then(function (rows) {
            return sb.from("lounge_images").insert(rows.map(function (r) {
              return {
                post_id: postId, author_id: profile.id, path: r.path, url: r.url,
                width: r.width, height: r.height, sort_order: r.sort_order
              };
            })).then(function (ins) {
              if (ins.error) return { count: 0, ok: false, error: ins.error };
              return { count: rows.length, ok: true };
            });
          }).catch(function (imgErr) {
            return { count: 0, ok: false, error: imgErr };
          });
        }
        return imageStep.then(function (imgRes) {
          if (imgRes && imgRes.ok === false && imgRes.error) pushErr(imgRes.error);
          closeLouModal();
          writeImages = [];
          if (A.refreshProfile) A.refreshProfile().catch(function () {});
          return loadPosts().then(function () {
            var costText = fee + reward > 0 ? " (" + fmtNum(fee + reward) + "P 사용)" : "";
            if (imgRes && imgRes.count > 0) toast("사진 " + imgRes.count + "장과 함께 글이 등록됐어요!" + costText);
            else if (imgRes && imgRes.ok === false) toast("글은 등록됐어요. 사진은 저장소 연결 후 다시 첨부해 주세요.");
            else toast("글이 등록됐어요!" + costText);
          });
        });
      }).catch(function (err) {
        if (submit) { submit.disabled = false; submit.textContent = oldLabel; }
        showWriteMsg(mapDbError(err), true);
      });
    });
  }

  /* ------------------------------------------------------------- events */
  var pendingWrite = null;

  function bindUI() {
    $$("[data-open-chat]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        if (window.BletterChat && window.BletterChat.open) window.BletterChat.open();
        else toast(SOON_MSG);
      });
    });
    $$("[data-notify-chat]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        if (window.BletterChat && window.BletterChat.enablePush) window.BletterChat.enablePush();
        else toast(SOON_MSG);
      });
    });

    var envelope = $("#letterEnvelope");
    if (envelope) envelope.addEventListener("click", openDaily);

    var heroWrite = $("#heroWriteBtn");
    if (heroWrite) heroWrite.addEventListener("click", function () {
      if (!A || !A.isLoggedIn()) {
        pendingWrite = "together";
        if (A) A.openAuthModal("login", "글을 쓰려면 로그인이 필요해요. 로그인하면 1,000P가 들어와요.");
      } else {
        openWriteModal(state.tab === "all" ? "together" : state.tab);
      }
    });

    var writeBtn = $("#boardWriteBtn");
    if (writeBtn) writeBtn.addEventListener("click", function () {
      if (!A || !A.isLoggedIn()) {
        pendingWrite = state.tab === "all" ? "together" : state.tab;
        if (A) A.openAuthModal("login", "글을 쓰려면 로그인이 필요해요. 로그인하면 1,000P가 들어와요.");
      } else {
        openWriteModal(state.tab === "all" ? "together" : state.tab);
      }
    });
    var emptyWrite = $("#boardEmptyWriteBtn");
    if (emptyWrite) emptyWrite.addEventListener("click", function () { if (writeBtn) writeBtn.click(); });

    $$(".board-tab").forEach(function (tabBtn) {
      tabBtn.addEventListener("click", function () {
        state.tab = tabBtn.getAttribute("data-cat") || "all";
        $$(".board-tab").forEach(function (b) {
          var on = b === tabBtn;
          b.classList.toggle("is-active", on);
          b.setAttribute("aria-selected", on ? "true" : "false");
        });
        renderBoard();
      });
    });

    var filterRegion = $("#filterRegion");
    if (filterRegion) filterRegion.addEventListener("change", function () {
      state.region = filterRegion.value || "all";
      renderBoard();
    });
    var filterSort = $("#filterSort");
    if (filterSort) filterSort.addEventListener("change", function () {
      state.sort = filterSort.value || "latest";
      renderBoard();
    });
    var filterPointsOnly = $("#filterPointsOnly");
    if (filterPointsOnly) filterPointsOnly.addEventListener("change", function () {
      state.pointsOnly = !!filterPointsOnly.checked;
      renderBoard();
    });

    var refreshBtn = $("#boardRefresh");
    if (refreshBtn) refreshBtn.addEventListener("click", function () {
      if (refreshBtn.classList.contains("is-spinning")) return;
      refreshBtn.classList.add("is-spinning");
      loadPosts().then(function () { refreshBtn.classList.remove("is-spinning"); });
    });

    var list = $("#boardList");
    if (list) list.addEventListener("click", function (e) {
      var card = e.target.closest ? e.target.closest("[data-post-id]") : null;
      if (card) openDetail(card.getAttribute("data-post-id"));
    });

    var ledgerBtn = $("#openLedgerBtn");
    if (ledgerBtn) ledgerBtn.addEventListener("click", function () {
      if (!A) return;
      if (!A.isLoggedIn()) { A.openAuthModal("login", "포인트 내역은 로그인 후에 볼 수 있어요."); return; }
      A.openAccountModal();
    });

    document.addEventListener("bletter-auth", function (e) {
      var d = e.detail || {};
      refreshLetterUI();
      updateHeroStatus();
      if (!d.loggedIn) {
        // 로그아웃되면 열려 있던 글쓰기·상세 모달 닫기
        if (louOverlay && !louOverlay.hidden) closeLouModal();
      }
    });

    document.addEventListener("bletter-auth-success", function () {
      if (pendingWrite) {
        var g = pendingWrite;
        pendingWrite = null;
        openWriteModal(g);
      }
    });
  }

  function updateHeroStatus() {
    var el = $("#heroStatus");
    if (!el) return;
    if (A && A.isLoggedIn()) {
      var p = A.getProfile();
      if (!p) { el.textContent = "로그인됐어요. 오늘의 레터를 열어 보세요."; return; }
      var nick = p.nickname || "크리에이터";
      el.textContent = p.last_checkin_date === kstTodayStr()
        ? nick + "님 · 오늘의 레터를 열었어요. 게시판에서 인사해 보세요."
        : nick + "님 · 오늘의 레터를 열어 보세요.";
    } else {
      el.textContent = "로그인하면 포인트가 쌓이고 글을 올릴 수 있어요.";
    }
  }

  /* ---------------------------------------------------------------- init */
  function init() {
    if (window.BletterContact && window.BletterContact.apply) window.BletterContact.apply();
    var dateEl = $("#letterDate");
    if (dateEl) dateEl.textContent = kstDateLabel();
    bindUI();
    renderStreak(0);
    updateHeroStatus();
    refreshLetterUI();
    applyRuleText();
    loadRules();
    loadPosts();

    if (window.__letterAutoCheck && (location.hash === "#daily" || location.hash === "#today")) {
      /* hash로 들어오면 강조만 (자동 출석은 아님) */
    }
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();

  window.BletterLounge = {
    openDaily: openDaily,
    openWriteModal: openWriteModal,
    openDetail: openDetail,
    reload: loadPosts,
    getState: function () { return state; },
    getRules: function () { return rules; }
  };
})();
