/* =========================================================
   브레터 인증 (Supabase Auth) — 전 페이지 공통
   - config.js 의 SITE_CONFIG.supabase { url, publishableKey, oauth } 만 사용
     (publishableKey 는 공개용 키 — 비밀키는 절대 여기 넣지 않습니다)
   - 상단 인증 칩: 비로그인 "로그인" / 로그인 "닉네임 · 1,000P"
   - 로그인·회원가입 모달 (이메일 직접 가입/로그인, Google·카카오는 oauth 설정 시에만 동작)
   - 계정 모달: 로그인 이메일 표시 · 비밀번호 변경 · 닉네임 변경(중복 불가 · 90일 1회, 서버 RPC update_nickname) ·
     보유 포인트 · 연속 출석 · 포인트 내역(point_ledger) · 내 소셜 채널 7종(비공개 creator_social_profiles) · 로그아웃
   - 비밀번호 찾기: 로그인 모달에서 재설정 메일 발송(resetPasswordForEmail)
   - 비밀번호 재설정 링크(PASSWORD_RECOVERY)로 접속하면 계정 모달의 새 비밀번호 설정으로 자동 이동
   - 휴대폰 미리보기·토스트 헬퍼 제공 (window.BletterAuth)
   ========================================================= */
(function () {
  "use strict";

  window.__APP_ERRORS__ = window.__APP_ERRORS__ || [];
  if (!window.__APP_ERRORS_HOOKED__) {
    window.__APP_ERRORS_HOOKED__ = true;
    window.addEventListener("error", function (e) {
      window.__APP_ERRORS__.push(String((e && e.message) || e));
    });
    window.addEventListener("unhandledrejection", function (e) {
      var r = e && e.reason;
      window.__APP_ERRORS__.push(String((r && (r.message || r)) || r));
    });
  }

  function pushErr(err) {
    var msg = err && err.message ? err.message : String(err || "");
    if (msg) window.__APP_ERRORS__.push(msg);
  }

  var cfg = (window.SITE_CONFIG || {}).supabase || {};
  var oauthCfg = cfg.oauth || {};
  var sb = null;
  if (window.supabase && cfg.url && cfg.publishableKey) {
    try {
      sb = window.supabase.createClient(cfg.url, cfg.publishableKey);
    } catch (err) {
      pushErr(err);
    }
  }

  var state = {
    user: null,
    profile: null,
    session: null,
    ready: false,
    referralChecked: false,
    chatUnread: 0
  };

  var PENDING_REF_KEY = "bletter_pending_ref";

  // 재설정 링크(PASSWORD_RECOVERY)와 만료 링크 오류 해시는 supabase-js가 주소를 정리하기 전에 미리 읽어 둡니다.
  var initialRecoveryUrl = false;
  var initialAuthError = null;
  (function readAuthUrl() {
    try {
      var h = location.hash || "";
      var s = location.search || "";
      initialRecoveryUrl = /(?:^|[#&?])type=recovery(?:&|$)/.test(h) || /(?:^|[?&])type=recovery(?:&|$)/.test(s);
      if (h.indexOf("error_code=") !== -1 || h.indexOf("error_description=") !== -1) {
        var m = /(?:^|[#&])error_code=([^&]+)/.exec(h);
        var d = /(?:^|[#&])error_description=([^&]+)/.exec(h);
        initialAuthError = {
          code: m ? decodeURIComponent(m[1].replace(/\+/g, " ")) : "",
          description: d ? decodeURIComponent(d[1].replace(/\+/g, " ")) : ""
        };
      }
    } catch (e) { /* noop */ }
  })();

  var REASON_LABELS = {
    signup_bonus: "가입 웰컴 포인트",
    referral_bonus: "친구 초대 보상",
    daily_checkin: "오늘의 레터 열기",
    streak_bonus: "연속 출석 보너스",
    report_reward: "제보 보상",
    helper_reward: "동행·촬영 보상",
    tip_shared: "협업 팁 공유",
    admin_grant: "운영자 지급",
    admin_adjust: "운영자 조정",
    post_fee: "라운지 글 작성 수수료",
    post_bump: "글 끌어올리기",
    reward_escrow: "보상 에스크로",
    reward_refund: "보상 반환",
    reward_payout: "보상 지급",
    reward_shop: "리워드샵",
    popular_campaign_early: "인기 캠페인 선공개"
  };

  // 내 소셜 채널 7종 — creator_social_profiles (본인·관리자/광고주만 열람, 다른 회원 비공개)
  var SOCIAL_FIELDS = [
    { key: "instagram", label: "인스타그램", ph: "@아이디" },
    { key: "youtube", label: "유튜브", ph: "https://www.youtube.com/@채널아이디" },
    { key: "tiktok", label: "틱톡", ph: "@아이디" },
    { key: "blog", label: "네이버 블로그", ph: "https://blog.naver.com/아이디" },
    { key: "threads", label: "스레드", ph: "https://www.threads.net/@아이디" },
    { key: "xiaohongshu", label: "샤오홍슈", ph: "@아이디 또는 프로필 주소" },
    { key: "naver_clip", label: "네이버 클립", ph: "https://clip.naver.com/@아이디" }
  ];
  var NICK_COOLDOWN_DAYS = 90;

  // 브랜드 협업 제안 받기 — creator_brand_profiles (본인만 조회·수정 · 실명·전화번호·이메일 컬럼 없음)
  var BRAND_CATEGORIES = [
    { key: "beauty", label: "뷰티" },
    { key: "fashion", label: "패션" },
    { key: "food", label: "푸드" },
    { key: "lifestyle", label: "라이프" },
    { key: "tech", label: "테크" },
    { key: "travel", label: "여행" }
  ];
  var BRAND_REGIONS = [
    { key: "seoul", label: "서울" },
    { key: "gyeonggi", label: "경기" },
    { key: "incheon", label: "인천" },
    { key: "nationwide", label: "전국" },
    { key: "online", label: "온라인" }
  ];
  var BRAND_RATES = [
    { key: "", label: "선택 안 함" },
    { key: "negotiable", label: "협의" },
    { key: "under_100k", label: "10만 원 이하" },
    { key: "100k_300k", label: "10~30만 원" },
    { key: "300k_500k", label: "30~50만 원" },
    { key: "over_500k", label: "50만 원 이상" }
  ];
  var BRAND_SAFE_TEXT = "실명·전화번호·이메일은 절대 공개되지 않으며, 제안을 수락했을 때만 1:1 대화방이 열려요.";
  var BRAND_LOAD_FAIL_MSG = "브랜드 협업 제안 설정을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.";
  var BRAND_SAVE_FAIL_MSG = "브랜드 협업 제안 설정을 저장하지 못했어요. 잠시 후 다시 시도해 주세요.";

  // 비밀번호 재설정 메일 요청 가드(클라이언트 보강) — 기기(localStorage) + 정규화 이메일 기준
  //   · 재발송 60초 쿨다운 (버튼에 남은 초 실시간 표시 · 쿨다운 중 비활성)
  //   · 같은 이메일로 1시간에 최대 3회
  //   · Supabase 서버 측 rate limit 오류 매핑(translateError)은 그대로 유지
  var PW_RESET_COOLDOWN_MS = 60 * 1000;
  var PW_RESET_HOURLY_MAX = 3;
  var PW_RESET_HOURLY_WINDOW_MS = 60 * 60 * 1000;
  var PW_RESET_STORE_PREFIX = "bletter_pwreset_v1:";
  var PW_RESET_HOURLY_MSG = "보안을 위해 비밀번호 재설정 메일은 1시간에 최대 3회까지 요청할 수 있어요. 잠시 후 다시 시도해 주세요.";
  var resetTimer = null;
  var resetBusy = false;

  function pwResetKey(email) {
    var norm = String(email || "").trim().toLowerCase();
    return norm ? PW_RESET_STORE_PREFIX + norm : "";
  }

  function pwResetWindowHits(hits, now) {
    return (Array.isArray(hits) ? hits : []).filter(function (t) {
      return typeof t === "number" && isFinite(t) && now - t >= 0 && now - t < PW_RESET_HOURLY_WINDOW_MS;
    }).sort(function (a, b) { return a - b; });
  }

  function pwResetState(email) {
    var st = { cooldownMs: 0, hourlyBlocked: false, hourWaitMs: 0, hits: 0 };
    var key = pwResetKey(email);
    if (!key) return st;
    try {
      var data = JSON.parse(localStorage.getItem(key) || "null") || {};
      var now = Date.now();
      var hits = pwResetWindowHits(data.hits, now);
      var last = typeof data.last === "number" && isFinite(data.last) ? data.last : 0;
      st.hits = hits.length;
      if (last && now - last < PW_RESET_COOLDOWN_MS) st.cooldownMs = PW_RESET_COOLDOWN_MS - (now - last);
      if (hits.length >= PW_RESET_HOURLY_MAX) {
        st.hourlyBlocked = true;
        st.hourWaitMs = Math.max(0, hits[hits.length - PW_RESET_HOURLY_MAX] + PW_RESET_HOURLY_WINDOW_MS - now);
      }
    } catch (e) { /* localStorage 차단·손상 시 서버 측 rate limit에 맡김 */ }
    return st;
  }

  function pwResetRecord(email) {
    var key = pwResetKey(email);
    if (!key) return;
    try {
      var now = Date.now();
      var prev = JSON.parse(localStorage.getItem(key) || "null") || {};
      var hits = pwResetWindowHits(prev.hits, now);
      hits.push(now);
      localStorage.setItem(key, JSON.stringify({ last: now, hits: hits }));
    } catch (e) { /* 저장 실패 시 서버 측 rate limit에 맡김 */ }
  }

  function stopResetTimer() {
    if (resetTimer) { clearInterval(resetTimer); resetTimer = null; }
  }

  function refreshResetControls() {
    var form = overlay ? $("#authResetForm", overlay) : null;
    if (!form || form.hidden) { stopResetTimer(); return; }
    var btn = form.querySelector('button[type="submit"]');
    if (!btn) return;
    if (resetBusy) return;
    var email = (form.email && form.email.value ? form.email.value : "").trim();
    var st = email.indexOf("@") !== -1 ? pwResetState(email) : { cooldownMs: 0, hourlyBlocked: false, hourWaitMs: 0, hits: 0 };
    if (st.cooldownMs > 0) {
      btn.disabled = true;
      btn.textContent = "재설정 메일 보내기 (" + Math.ceil(st.cooldownMs / 1000) + "초 후)";
      if (!resetTimer) resetTimer = setInterval(refreshResetControls, 500);
      return;
    }
    stopResetTimer();
    if (st.hourlyBlocked) {
      btn.disabled = true;
      btn.textContent = "재설정 메일 보내기";
      showAuthMsg("authResetMsg", PW_RESET_HOURLY_MSG);
      return;
    }
    btn.disabled = false;
    btn.textContent = "재설정 메일 보내기";
    var msgEl = $("#authResetMsg", overlay);
    if (msgEl && !msgEl.hidden && msgEl.textContent.indexOf("재발송은 60초에") === 0) showAuthMsg("authResetMsg", "");
  }

  /* ------------------------------------------------------------ helpers */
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
  function fmtPoints(n) { return fmtNum(n) + "P"; }
  function fmtDateTime(iso) {
    try {
      var d = new Date(iso);
      if (isNaN(d.getTime())) return "";
      return d.toLocaleString("ko-KR", {
        timeZone: "Asia/Seoul", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false
      });
    } catch (e) { return ""; }
  }
  function toast(msg, ms) {
    var el = $("#authToast");
    if (!el) {
      el = document.createElement("div");
      el.id = "authToast";
      el.className = "auth-toast";
      el.setAttribute("role", "status");
      el.setAttribute("aria-live", "polite");
      document.body.appendChild(el);
    }
    el.textContent = msg;
    el.classList.add("is-show");
    clearTimeout(toast._t);
    var dur = Number(ms) > 0 ? Number(ms) : 2600;
    toast._t = setTimeout(function () { el.classList.remove("is-show"); }, dur);
  }

  function translateError(err) {
    var m = String((err && (err.message || err.error_description)) || err || "");
    var code = String((err && err.code) || "");
    var low = m.toLowerCase();
    if (low.indexOf("invalid login credentials") !== -1) return "이메일 또는 비밀번호가 맞지 않아요.";
    if (code === "email_not_confirmed" || low.indexOf("email not confirmed") !== -1) return "아직 이메일 인증이 안 됐어요. 가입 확인 메일의 인증 링크를 먼저 눌러 주세요.";
    if (low.indexOf("user already registered") !== -1 || low.indexOf("already been registered") !== -1) return "이미 가입된 이메일이에요. 로그인 탭에서 로그인해 주세요.";
    if (low.indexOf("password should be at least") !== -1 || low.indexOf("weak_password") !== -1 || code === "weak_password") return "비밀번호는 6자 이상이어야 해요.";
    if (code === "same_password" || low.indexOf("should be different from the old password") !== -1) return "지금 쓰고 있는 비밀번호와 다른 비밀번호로 바꿔 주세요.";
    if (code === "reauthentication_needed" || low.indexOf("reauthenticate") !== -1 || low.indexOf("requires reauthentication") !== -1) return "보안을 위해 로그아웃 후 다시 로그인해서 비밀번호를 변경해 주세요.";
    if (code === "otp_expired" || low.indexOf("link is invalid or has expired") !== -1) return "링크가 만료됐거나 올바르지 않아요. 처음부터 다시 요청해 주세요.";
    if (low.indexOf("unable to validate email") !== -1 || low.indexOf("invalid email") !== -1 || code === "email_address_invalid") return "이메일 주소를 다시 확인해 주세요.";
    if (low.indexOf("only request this after") !== -1 || low.indexOf("rate limit") !== -1 || low.indexOf("too many") !== -1 || low.indexOf("security purposes") !== -1 || code === "over_email_send_rate_limit" || code === "over_request_rate_limit") return "요청이 너무 잦아요. 잠시 후 다시 시도해 주세요.";
    if (low.indexOf("signups not allowed") !== -1 || low.indexOf("signup is disabled") !== -1) return "지금은 새 가입을 받고 있지 않아요. 잠시 후 다시 시도해 주세요.";
    if (low.indexOf("failed to fetch") !== -1 || low.indexOf("networkerror") !== -1) return "인터넷 연결을 확인하고 다시 시도해 주세요.";
    if (low.indexOf("not_authenticated") !== -1 || code === "session_not_found" || low.indexOf("auth session missing") !== -1) return "로그인이 필요해요. 다시 로그인해 주세요.";
    if (low.indexOf("insufficient_points") !== -1) return "포인트가 부족해요.";
    return m || "잠시 후 다시 시도해 주세요.";
  }

  function translateNickError(err) {
    var m = String((err && (err.message || err.error_description)) || err || "");
    var code = String((err && (err.code || err.error_code)) || "");
    var low = m.toLowerCase();
    if (low.indexOf("duplicate_nickname") !== -1 || code === "23505"
        || low.indexOf("profiles_nickname_unique_idx") !== -1 || low.indexOf("duplicate key value") !== -1) {
      return "이미 다른 회원이 쓰고 있는 닉네임이에요. 다른 닉네임으로 바꿔 주세요.";
    }
    var cd = m.match(/cooldown_90d\|(\d{4}-\d{2}-\d{2})/);
    if (cd) return "닉네임은 3개월(90일)에 1번만 바꿀 수 있어요. 다음 변경 가능일: " + cd[1];
    if (low.indexOf("cooldown_90d") !== -1) return "닉네임은 3개월(90일)에 1번만 바꿀 수 있어요.";
    if (low.indexOf("invalid_nickname") !== -1) return "닉네임은 2~20자로 입력해 주세요.";
    if (low.indexOf("protected_column") !== -1) return "닉네임 외 항목은 여기서 바꿀 수 없어요.";
    return translateError(err);
  }

  function fmtKstDate(ms) {
    try {
      return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(ms));
    } catch (e) {
      var d = new Date(ms);
      var mm = String(d.getMonth() + 1); var dd = String(d.getDate());
      return d.getFullYear() + "-" + (mm.length < 2 ? "0" + mm : mm) + "-" + (dd.length < 2 ? "0" + dd : dd);
    }
  }

  function nickNextChangeMs(profile) {
    if (!profile || !profile.nickname_changed_at) return null;
    var t = Date.parse(profile.nickname_changed_at);
    if (!isFinite(t)) return null;
    return t + NICK_COOLDOWN_DAYS * 24 * 60 * 60 * 1000;
  }

  function nickHintText(profile) {
    var next = nickNextChangeMs(profile);
    if (next && next > Date.now()) {
      return "중복 불가 · 변경 후 90일간 재변경 불가 · 다음 변경 가능: " + fmtKstDate(next);
    }
    return "중복 불가 · 변경 후 90일간 재변경 불가";
  }

  function nickCooldownMsg(nextMs) {
    return "닉네임은 3개월(90일)에 1번만 바꿀 수 있어요. 다음 변경 가능일: " + fmtKstDate(nextMs);
  }

  /* ------------------------------------------------------- auth session */
  function loadProfile() {
    if (!sb || !state.user) { state.profile = null; return Promise.resolve(null); }
    return sb.from("profiles").select("*").eq("id", state.user.id).maybeSingle()
      .then(function (res) {
        if (res.error) { pushErr(res.error); return null; }
        state.profile = res.data || null;
        return state.profile;
      })
      .catch(function (e) { pushErr(e); return null; });
  }

  function applySession(session) {
    state.session = session || null;
    state.user = session && session.user ? session.user : null;
    state.referralChecked = false;
    if (!state.user) {
      state.profile = null;
      state.chatUnread = 0;
      appliedReset();
      return Promise.resolve(null);
    }
    appliedLoad(true);
    return loadProfile().then(function (profile) {
      return maybeApplyPendingReferral(profile);
    });
  }

  // 이메일 인증을 거쳐 처음 로그인했을 때, 가입 때 적어 둔 초대 코드를 자동 반영
  function maybeApplyPendingReferral(profile) {
    if (!sb || !state.user || state.referralChecked) return Promise.resolve(profile);
    state.referralChecked = true;
    var code = "";
    try { code = localStorage.getItem(PENDING_REF_KEY) || ""; } catch (e) { code = ""; }
    if (!profile || !code || profile.referred_by) {
      if (code) { try { localStorage.removeItem(PENDING_REF_KEY); } catch (e2) {} }
      return Promise.resolve(profile);
    }
    return sb.rpc("apply_referral", { p_code: code })
      .then(function (res) {
        try { localStorage.removeItem(PENDING_REF_KEY); } catch (e) {}
        if (res && res.data && res.data.ok) {
          return loadProfile();
        }
        return profile;
      })
      .catch(function () { return profile; });
  }

  function emit() {
    updateChip();
    var detail = {
      loggedIn: !!state.user,
      user: state.user,
      profile: state.profile
    };
    try {
      document.dispatchEvent(new CustomEvent("bletter-auth", { detail: detail }));
    } catch (e) { /* noop */ }
  }

  /* ------------------------------------ 지원 완료(목록 숨김 + 기록) 저장소
     public.user_campaign_states — 본인 행만(RLS)
     · status 'applied' : 지원 완료로 기록 + 협업 목록에서 숨김 (기본)
     · status 'hidden'  : 숨김 해제 — 기록은 남기고 협업 목록에는 다시 표시
     · 변경은 먼저 화면에 반영(낙관적)한 뒤 DB에 저장, 실패하면 되돌리고 오류를 돌려줍니다.
     · 상태가 바뀔 때마다 document 에 'bletter-applied' 이벤트(reason)를 보냅니다. */
  var APPLIED_TABLE = "user_campaign_states";
  var APPLIED_MEMO_MAX = 200;
  var APPLIED_CHANNEL_LABEL = { "인스타그램": "인스타 피드", "릴스": "인스타 릴스", "클립": "네이버 클립" };
  var appliedState = { loaded: false, loading: false, userId: null, rows: {}, waiters: [] };
  var appliedChains = {};
  var accountAppliedSite = "";

  function appliedEmit(reason) {
    try {
      document.dispatchEvent(new CustomEvent("bletter-applied", {
        detail: { reason: reason || "change", count: appliedCount(), rows: appliedList() }
      }));
    } catch (e) { /* noop */ }
  }
  function appliedList() {
    return Object.keys(appliedState.rows).map(function (k) { return appliedState.rows[k]; })
      .sort(function (a, b) {
        var ta = Date.parse(a.created_at || "") || 0, tb = Date.parse(b.created_at || "") || 0;
        if (ta !== tb) return tb - ta;
        return String(a.campaign_id).localeCompare(String(b.campaign_id));
      });
  }
  function appliedCount() { return Object.keys(appliedState.rows).length; }
  function appliedGet(id) { return appliedState.rows[String(id)] || null; }
  function appliedIsHidden(id) {
    var r = appliedState.rows[String(id)];
    return !!(r && r.status !== "hidden");
  }
  function appliedFlushWaiters() {
    var w = appliedState.waiters; appliedState.waiters = [];
    w.forEach(function (fn) { try { fn(); } catch (e) { /* noop */ } });
  }
  function appliedReset() {
    appliedState = { loaded: true, loading: false, userId: null, rows: {}, waiters: [] };
    appliedFlushWaiters();
    appliedEmit("reset");
  }
  function appliedLoad(force) {
    if (!sb || !state.user) {
      if (appliedState.userId || appliedCount()) appliedReset();
      return Promise.resolve([]);
    }
    var uid = state.user.id;
    if (appliedState.userId === uid && appliedState.loaded && !force) return Promise.resolve(appliedList());
    if (appliedState.loading && appliedState.userId === uid) {
      return new Promise(function (resolve) { appliedState.waiters.push(function () { resolve(appliedList()); }); });
    }
    if (appliedState.userId !== uid) { appliedState.rows = {}; appliedState.loaded = false; }
    appliedState.userId = uid; appliedState.loading = true;
    return sb.from(APPLIED_TABLE)
      .select("campaign_id,status,campaign_snapshot,memo,created_at,updated_at")
      .eq("user_id", uid)
      .order("updated_at", { ascending: false })
      .then(function (res) {
        appliedState.loading = false;
        if (res && res.error) {
          if (String(res.error.code || "") !== "42P01") pushErr(res.error);
          if (state.user && state.user.id === uid) { appliedState.rows = {}; appliedState.loaded = true; }
          appliedFlushWaiters(); appliedEmit("load");
          return appliedList();
        }
        var rows = {};
        ((res && res.data) || []).forEach(function (r) { if (r && r.campaign_id != null) rows[String(r.campaign_id)] = r; });
        if (state.user && state.user.id === uid) { appliedState.rows = rows; appliedState.loaded = true; }
        appliedFlushWaiters(); appliedEmit("load");
        return appliedList();
      })
      .catch(function (e) {
        appliedState.loading = false; pushErr(e); appliedFlushWaiters(); appliedEmit("load"); return appliedList();
      });
  }
  // 같은 캠페인의 저장·삭제를 호출 순서대로 처리 (빠른 실행 취소로 upsert/delete가 뒤바뀌지 않게)
  function appliedRun(id, op) {
    var prev = appliedChains[id] || Promise.resolve();
    var next = prev.then(op, op);
    appliedChains[id] = next.then(function () { /* keep chain */ }, function () { /* swallow for chain */ });
    return next;
  }
  function appliedUpsert(patch, reason) {
    if (!sb || !state.user) return Promise.reject(new Error("not_authenticated"));
    var uid = state.user.id;
    var id = String((patch && patch.campaign_id) || "");
    if (!id) return Promise.reject(new Error("invalid_campaign"));
    var prev = appliedState.rows[id] ? Object.assign({}, appliedState.rows[id]) : null;
    var nowIso = new Date().toISOString();
    var base = prev || { user_id: uid, campaign_id: id, status: "applied", campaign_snapshot: {}, memo: "", created_at: nowIso };
    var next = Object.assign({}, base, patch, { user_id: uid, campaign_id: id, updated_at: nowIso });
    if (next.status !== "hidden") next.status = "applied";
    if (!next.campaign_snapshot || typeof next.campaign_snapshot !== "object") next.campaign_snapshot = {};
    next.memo = String(next.memo == null ? "" : next.memo).slice(0, APPLIED_MEMO_MAX);
    appliedState.rows[id] = next;
    appliedEmit(reason || "upsert");
    var payload = { user_id: uid, campaign_id: id, status: next.status, campaign_snapshot: next.campaign_snapshot, memo: next.memo };
    return appliedRun(id, function () {
      return sb.from(APPLIED_TABLE)
        .upsert(payload, { onConflict: "user_id,campaign_id" })
        .then(function (res) { if (res && res.error) throw res.error; return next; });
    }).catch(function (err) {
      if (state.user && state.user.id === uid && appliedState.rows[id] === next) {
        if (prev) appliedState.rows[id] = prev; else delete appliedState.rows[id];
        appliedEmit("rollback");
      }
      throw err;
    });
  }
  function appliedRemove(id) {
    if (!sb || !state.user) return Promise.reject(new Error("not_authenticated"));
    var uid = state.user.id; id = String(id);
    var prev = appliedState.rows[id] || null;
    if (!prev) return Promise.resolve(null);
    delete appliedState.rows[id];
    appliedEmit("remove");
    return appliedRun(id, function () {
      return sb.from(APPLIED_TABLE)
        .delete()
        .eq("user_id", uid)
        .eq("campaign_id", id)
        .then(function (res) { if (res && res.error) throw res.error; return prev; });
    }).catch(function (err) {
      if (state.user && state.user.id === uid && !appliedState.rows[id]) {
        appliedState.rows[id] = prev;
        appliedEmit("rollback");
      }
      throw err;
    });
  }

  /* ------------------------------ 마이페이지 '내 지원 내역' 렌더 ------------------------------ */
  // 캠페인 번호 — campaign_id('reviewnote-1611856' · 'ddok-D-2612-0343' · 'brandazine-슬러그-60ca7993')에서
  //   앞의 source- 를 떼고 짧은 번호만 '#1611856' 처럼 표시한다. (app.js 의 shortCampaignId 와 같은 규칙)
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
  function legacyCopyPlain(text) {
    var ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed"; ta.style.top = "0"; ta.style.left = "-9999px";
    document.body.appendChild(ta);
    ta.focus(); ta.select();
    var ok = false;
    try { ok = document.execCommand("copy"); } catch (e) { ok = false; }
    document.body.removeChild(ta);
    return ok;
  }
  function copyPlain(text) {
    if (navigator.clipboard && window.isSecureContext) {
      return navigator.clipboard.writeText(text).then(function () { return true; }, function () { return legacyCopyPlain(text); });
    }
    return Promise.resolve(legacyCopyPlain(text));
  }
  function fmtDotDate(iso) {
    try {
      var d = new Date(iso);
      if (isNaN(d.getTime())) return "";
      var parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit" }).format(d).split("-");
      return parts[0] + ". " + Number(parts[1]) + ". " + Number(parts[2]) + ".";
    } catch (e) { return ""; }
  }
  function appliedSiteOf(row) {
    var s = (row && row.campaign_snapshot) || {};
    return String(s.site || s.source || "기타");
  }
  function appliedRewardText(s) {
    s = s || {};
    var r = Number(s.reward) || 0;
    var unit = s.rewardUnit || "";
    if (r > 0 && (unit === "원" || unit === "P")) return unit === "P" ? fmtNum(r) + "P" : "₩" + fmtNum(r);
    var rt = String(s.rewardText || "").trim();
    if (rt && rt !== "0P" && rt !== "0원" && rt !== "0") return rt;
    if (s.rewardKind === "원고료 제안 가능") return "제안 가능";
    return "제공형";
  }
  function appliedItemHTML(row) {
    var s = (row && row.campaign_snapshot) || {};
    var title = s.title || "제목 없는 캠페인";
    var url = String(s.url || "");
    var site = appliedSiteOf(row);
    var chs = Array.isArray(s.channels) ? s.channels : [];
    var chText = chs.map(function (c) { return APPLIED_CHANNEL_LABEL[c] || c; }).slice(0, 3).join(" · ");
    var reward = appliedRewardText(s);
    var date = fmtDotDate(row.created_at);
    var hidden = row.status !== "hidden";
    var shortId = shortCampaignId(row.campaign_id);
    return (
      '<li class="applied-item" data-campaign="' + esc(row.campaign_id) + '">' +
        '<div class="applied-item-top">' +
          (url
            ? '<a class="applied-item-title" href="' + esc(url) + '" target="_blank" rel="noopener noreferrer">' + esc(title) + "</a>"
            : '<strong class="applied-item-title">' + esc(title) + "</strong>") +
          '<span class="applied-item-state ' + (hidden ? "is-hidden" : "is-shown") + '">' + (hidden ? "목록 숨김 중" : "목록에 표시 중") + "</span>" +
        "</div>" +
        '<div class="applied-item-meta">' +
          '<span class="applied-item-site">' + esc(site) + "</span>" +
          (shortId ? '<button type="button" class="applied-item-id" data-copy="' + esc(shortId) + '" title="캠페인 번호 복사" aria-label="캠페인 번호 복사">' + esc(shortId) + "</button>" : "") +
          (chText ? "<span>" + esc(chText) + "</span>" : "") +
          '<span class="applied-item-reward">' + esc(reward) + "</span>" +
        "</div>" +
        '<div class="applied-item-date">' +
          '<span>신청일 ' + esc(date) + "</span>" +
          (url ? '<a class="applied-item-origin" href="' + esc(url) + '" target="_blank" rel="noopener noreferrer">원본 보기 ↗</a>' : "") +
        "</div>" +
        '<div class="applied-item-memo">' +
          '<label class="applied-item-memo-field"><span class="sr-only">메모</span>' +
            '<input type="text" class="applied-memo-input" data-memo-input maxlength="200" value="' + esc(row.memo || "") + '" placeholder="한 줄 메모 (예: 발표일 12/30, 제출 링크 확인)" autocomplete="off">' +
          "</label>" +
          '<button type="button" class="applied-memo-save" data-memo-save>메모 저장</button>' +
        "</div>" +
        '<div class="applied-item-actions">' +
          (hidden
            ? '<button type="button" class="applied-act" data-action="unhide">숨김 해제</button>'
            : '<button type="button" class="applied-act" data-action="hide">다시 숨기기</button>') +
          '<button type="button" class="applied-act applied-act-danger" data-action="delete">기록 삭제</button>' +
        "</div>" +
      "</li>"
    );
  }
  function renderAccountApplied() {
    var root = overlay && modalKind === "account" ? $("#accountApplied", overlay) : null;
    if (!root) return;
    var rows = appliedList();
    var countEl = $("#accountAppliedCount", overlay);
    if (countEl) countEl.textContent = "(" + fmtNum(rows.length) + "건)";
    var chipsEl = $("#accountAppliedChips", overlay);
    var listEl = $("#accountAppliedList", overlay);
    var sites = {};
    rows.forEach(function (r) { var s = appliedSiteOf(r); sites[s] = (sites[s] || 0) + 1; });
    var siteList = Object.keys(sites).sort(function (a, b) { return (sites[b] - sites[a]) || a.localeCompare(b); });
    if (accountAppliedSite && siteList.indexOf(accountAppliedSite) === -1) accountAppliedSite = "";
    if (chipsEl) {
      if (!rows.length) { chipsEl.innerHTML = ""; chipsEl.hidden = true; }
      else {
        chipsEl.hidden = false;
        var html = '<button type="button" class="applied-chip" role="button" data-site="" aria-pressed="' + (accountAppliedSite === "" ? "true" : "false") + '">전체 <span class="count">' + fmtNum(rows.length) + "</span></button>";
        siteList.forEach(function (s) {
          html += '<button type="button" class="applied-chip" data-site="' + esc(s) + '" aria-pressed="' + (accountAppliedSite === s ? "true" : "false") + '">' + esc(s) + ' <span class="count">' + fmtNum(sites[s]) + "</span></button>";
        });
        chipsEl.innerHTML = html;
      }
    }
    if (!listEl) return;
    if (!rows.length) {
      listEl.innerHTML = '<li class="applied-empty">아직 지원 완료로 기록한 캠페인이 없어요. 협업 목록에서 카드의 ‘지원 완료’를 누르면 여기에 차곡차곡 모여요.</li>';
      return;
    }
    var shown = accountAppliedSite ? rows.filter(function (r) { return appliedSiteOf(r) === accountAppliedSite; }) : rows;
    listEl.innerHTML = shown.map(appliedItemHTML).join("");
  }
  function setAccountAppliedMsg(text, ok) {
    var el = overlay ? $("#accountAppliedMsg", overlay) : null;
    if (!el) return;
    el.textContent = text || "";
    el.className = "applied-msg" + (text ? (ok ? " is-ok" : " is-error") : "");
  }
  function bindAccountApplied() {
    var root = overlay ? $("#accountApplied", overlay) : null;
    if (!root) return;
    root.addEventListener("click", function (e) {
      var idBtn = e.target.closest ? e.target.closest(".applied-item-id") : null;
      if (idBtn) {
        var val = idBtn.getAttribute("data-copy") || idBtn.textContent || "";
        copyPlain(val).then(function (ok) {
          toast(ok ? "캠페인 번호를 복사했어요." : "자동 복사가 안 됐어요. 번호를 길게 눌러 복사해 주세요.");
        });
        return;
      }
      var chip = e.target.closest ? e.target.closest(".applied-chip") : null;
      if (chip) {
        accountAppliedSite = chip.getAttribute("data-site") || "";
        setAccountAppliedMsg("", true);
        renderAccountApplied();
        return;
      }
      var memoBtn = e.target.closest ? e.target.closest("[data-memo-save]") : null;
      if (memoBtn) {
        var item = memoBtn.closest(".applied-item");
        if (!item) return;
        var id = item.getAttribute("data-campaign") || "";
        var input = item.querySelector("[data-memo-input]");
        var memo = input ? String(input.value || "").trim().slice(0, APPLIED_MEMO_MAX) : "";
        memoBtn.disabled = true;
        var oldLabel = memoBtn.textContent;
        appliedUpsert({ campaign_id: id, memo: memo }, "memo").then(function () {
          memoBtn.disabled = false;
          memoBtn.textContent = "저장됨";
          setAccountAppliedMsg("메모를 저장했어요.", true);
          setTimeout(function () { if (memoBtn.isConnected) memoBtn.textContent = oldLabel; }, 1400);
        }).catch(function () {
          memoBtn.disabled = false;
          memoBtn.textContent = oldLabel;
          setAccountAppliedMsg("메모를 저장하지 못했어요. 잠시 후 다시 시도해 주세요.", false);
        });
        return;
      }
      var act = e.target.closest ? e.target.closest("[data-action]") : null;
      if (!act) return;
      var rowEl = act.closest(".applied-item");
      if (!rowEl) return;
      var cid = rowEl.getAttribute("data-campaign") || "";
      var action = act.getAttribute("data-action");
      if (!cid || !appliedGet(cid)) return;
      act.disabled = true;
      if (action === "unhide") {
        appliedUpsert({ campaign_id: cid, status: "hidden" }, "status").then(function () {
          setAccountAppliedMsg("숨김을 해제했어요. 협업 목록에 다시 보여요.", true);
          toast("숨김을 해제했어요. 협업 목록에 다시 보여요.");
        }).catch(function () {
          act.disabled = false;
          setAccountAppliedMsg("숨김을 해제하지 못했어요. 잠시 후 다시 시도해 주세요.", false);
        });
      } else if (action === "hide") {
        appliedUpsert({ campaign_id: cid, status: "applied" }, "status").then(function () {
          setAccountAppliedMsg("다시 숨겼어요. 협업 목록에서 빠져요.", true);
          toast("다시 숨겼어요. 협업 목록에서 빠져요.");
        }).catch(function () {
          act.disabled = false;
          setAccountAppliedMsg("다시 숨기지 못했어요. 잠시 후 다시 시도해 주세요.", false);
        });
      } else if (action === "delete") {
        appliedRemove(cid).then(function () {
          setAccountAppliedMsg("기록을 삭제했어요. 협업 목록에 다시 보여요.", true);
          toast("기록을 삭제했어요. 협업 목록에 다시 보여요.");
        }).catch(function () {
          act.disabled = false;
          setAccountAppliedMsg("기록을 삭제하지 못했어요. 잠시 후 다시 시도해 주세요.", false);
        });
      }
    });
    root.addEventListener("keydown", function (e) {
      if (e.key !== "Enter") return;
      var input = e.target && e.target.matches && e.target.matches("[data-memo-input]") ? e.target : null;
      if (!input) return;
      e.preventDefault();
      var item = input.closest(".applied-item");
      var btn = item ? item.querySelector("[data-memo-save]") : null;
      if (btn) btn.click();
    });
  }

  /* ----------------------------------------------------------- auth chip */
  var chipEl = null;
  function mountChip() {
    var nav = $(".header-nav");
    if (!nav) return;
    if ($("#authChip")) { chipEl = $("#authChip"); return; }
    chipEl = document.createElement("button");
    chipEl.type = "button";
    chipEl.id = "authChip";
    chipEl.className = "auth-chip";
    chipEl.setAttribute("aria-haspopup", "dialog");
    chipEl.addEventListener("click", function () {
      if (state.user) openAccountModal();
      else openAuthModal("login");
    });
    nav.appendChild(chipEl);
    updateChip();
  }

  function updateChip() {
    if (!chipEl) return;
    if (state.user) {
      var p = state.profile || {};
      var nick = p.nickname || (state.user.email ? state.user.email.split("@")[0] : "회원");
      var pts = fmtPoints(p.points || 0);
      var unread = Number(state.chatUnread || 0);
      chipEl.classList.add("is-logged-in");
      chipEl.setAttribute("aria-label", nick + " 님의 계정 · " + pts + (unread > 0 ? " · 안 읽은 메시지 " + unread + "개" : "") + " · 계정 열기");
      chipEl.title = nick + " · " + pts + (unread > 0 ? " · 새 메시지 " + unread + "개" : "");
      chipEl.innerHTML =
        '<span class="auth-chip-dot" aria-hidden="true"></span>' +
        '<span class="auth-chip-name">' + esc(nick) + '</span>' +
        '<span class="auth-chip-sep" aria-hidden="true"> · </span>' +
        '<span class="auth-chip-pts">' + esc(pts) + "</span>" +
        (unread > 0 ? '<span class="chat-badge auth-chip-badge" aria-hidden="true">' + esc(unread > 99 ? "99+" : String(unread)) + "</span>" : "");
    } else {
      chipEl.classList.remove("is-logged-in");
      chipEl.setAttribute("aria-label", "로그인 또는 회원가입");
      chipEl.removeAttribute("title");
      chipEl.innerHTML = "로그인";
    }
  }

  /* ------------------------------------------- 1:1 채팅 안 읽음 배지 */
  function setChatUnread(n) {
    var v = Math.max(0, Number(n) || 0);
    if (v === state.chatUnread) return;
    state.chatUnread = v;
    updateChip();
  }

  /* --------------------------------------------------------- modal infra */
  var overlay = null;
  var modalKind = null; // "auth" | "account"
  var lastFocus = null;

  function ensureOverlay() {
    if (overlay) return overlay;
    overlay = document.createElement("div");
    overlay.id = "authOverlay";
    overlay.className = "modal-backdrop auth-backdrop";
    overlay.hidden = true;
    document.body.appendChild(overlay);
    overlay.addEventListener("click", function (e) {
      if (e.target === overlay) closeModal();
      var t = e.target.closest ? e.target.closest("[data-auth-close]") : null;
      if (t) closeModal();
    });
    document.addEventListener("keydown", function (e) {
      if (!overlay || overlay.hidden) return;
      if (e.key === "Escape") closeModal();
    });
    return overlay;
  }

  function openModalShell(kind) {
    ensureOverlay();
    modalKind = kind;
    if (!lastFocus) lastFocus = document.activeElement;
    overlay.hidden = false;
    document.body.classList.add("modal-open");
  }

  function closeModal() {
    if (!overlay || overlay.hidden) return;
    stopResetTimer();
    resetBusy = false;
    overlay.hidden = true;
    overlay.innerHTML = "";
    if (modalKind === "account") recoveryFlow.active = false;
    modalKind = null;
    document.body.classList.remove("modal-open");
    if (lastFocus && lastFocus.focus) {
      try { lastFocus.focus(); } catch (e) { /* noop */ }
    }
    lastFocus = null;
  }

  /* --------------------------------------------------------- auth modal */
  function authModalHTML(mode) {
    var cfgOauth = oauthCfg || {};
    function badge(provider) {
      return cfgOauth[provider] ? "" : '<span class="auth-soon">연결 준비 중</span>';
    }
    return (
      '<div class="modal auth-modal" role="dialog" aria-modal="true" aria-labelledby="authModalTitle" tabindex="-1">' +
        '<button type="button" class="modal-close" data-auth-close aria-label="닫기">×</button>' +
        '<div class="modal-body auth-body">' +
          '<p class="auth-eyebrow">BLETTER ACCOUNT</p>' +
          '<h2 class="auth-title" id="authModalTitle">브레터 시작하기</h2>' +
          '<p class="auth-lead" id="authLead">가입하면 <strong>1,000P</strong>가 바로 들어와요. 가입 즉시 로그인돼요 — 이메일로 10초면 충분해요.</p>' +

          '<div class="auth-social">' +
            '<button type="button" class="auth-social-btn" data-oauth="google">' +
              '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="#18181B" d="M21.6 12.2c0-.7-.1-1.4-.2-2H12v3.9h5.4a4.6 4.6 0 0 1-2 3v2.5h3.2c1.9-1.7 3-4.3 3-7.4z"/><path fill="#52525B" d="M12 22c2.7 0 5-.9 6.6-2.4l-3.2-2.5c-.9.6-2 1-3.4 1-2.6 0-4.8-1.8-5.6-4.1H3.1v2.6A10 10 0 0 0 12 22z"/><path fill="#A1A1AA" d="M6.4 14c-.2-.6-.3-1.3-.3-2s.1-1.4.3-2V7.4H3.1a10 10 0 0 0 0 9.2L6.4 14z"/><path fill="#D4D4D8" d="M12 5.9c1.5 0 2.8.5 3.8 1.5l2.9-2.9C17 2.9 14.7 2 12 2a10 10 0 0 0-8.9 5.4L6.4 10c.8-2.3 3-4.1 5.6-4.1z"/></svg>' +
              "<span>Google로 계속하기</span>" + badge("google") +
            "</button>" +
            '<button type="button" class="auth-social-btn" data-oauth="kakao">' +
              '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="#18181B" d="M12 3C6.9 3 2.8 6.1 2.8 10c0 2.4 1.5 4.5 3.8 5.9l-.9 3.3c-.1.3.2.6.5.4l3.9-2.5c.6.1 1.2.1 1.9.1 5.1 0 9.2-3.1 9.2-7.1S17.1 3 12 3z"/></svg>' +
              "<span>카카오로 계속하기</span>" + badge("kakao") +
            "</button>" +
          "</div>" +
          '<p class="auth-notice" id="authOauthNotice" role="status" aria-live="polite" hidden></p>' +

          '<div class="auth-divider"><span>또는 이메일로</span></div>' +

          '<div class="auth-tabs" role="tablist" aria-label="로그인 또는 회원가입">' +
            '<button type="button" class="auth-tab" role="tab" data-auth-tab="login" aria-selected="' + (mode === "signup" ? "false" : "true") + '">로그인</button>' +
            '<button type="button" class="auth-tab" role="tab" data-auth-tab="signup" aria-selected="' + (mode === "signup" ? "true" : "false") + '">회원가입</button>' +
          "</div>" +

          '<form class="auth-form" id="authLoginForm" novalidate' + (mode === "signup" ? " hidden" : "") + ">" +
            '<label class="auth-field"><span>이메일</span><input type="email" name="email" autocomplete="email" inputmode="email" placeholder="you@example.com" required></label>' +
            '<label class="auth-field"><span>비밀번호</span><input type="password" name="password" autocomplete="current-password" placeholder="비밀번호" required></label>' +
            '<p class="auth-msg" id="authLoginMsg" role="alert" hidden></p>' +
            '<button type="submit" class="auth-submit">로그인</button>' +
            '<button type="button" class="auth-forgot" id="authForgotBtn">비밀번호를 잊으셨나요?</button>' +
          "</form>" +

          '<form class="auth-form" id="authSignupForm" novalidate' + (mode === "signup" ? "" : " hidden") + ">" +
            '<label class="auth-field"><span>닉네임 <small>2~20자</small></span><input type="text" name="nickname" maxlength="20" autocomplete="nickname" placeholder="브레터에서 보일 이름" required></label>' +
            '<label class="auth-field"><span>이메일</span><input type="email" name="email" autocomplete="email" inputmode="email" placeholder="you@example.com" required></label>' +
            '<label class="auth-field"><span>비밀번호 <small>6자 이상</small></span><input type="password" name="password" autocomplete="new-password" placeholder="6자 이상" minlength="6" required></label>' +
            '<label class="auth-field"><span>친구 초대 코드 <small>선택</small></span><input type="text" name="referral" maxlength="12" placeholder="초대 코드가 있으면 입력해 주세요" autocapitalize="characters"></label>' +
            '<p class="auth-msg" id="authSignupMsg" role="alert" hidden></p>' +
            '<button type="submit" class="auth-submit">회원가입</button>' +
            '<p class="auth-terms">가입하면 <a href="./terms.html" target="_blank" rel="noopener">이용약관</a>과 <a href="./privacy.html" target="_blank" rel="noopener">개인정보처리방침</a>에 동의하는 것으로 봅니다.</p>' +
          "</form>" +

          '<form class="auth-form" id="authResetForm" novalidate hidden>' +
            '<label class="auth-field"><span>이메일</span><input type="email" name="email" autocomplete="email" inputmode="email" placeholder="you@example.com" required></label>' +
            '<p class="auth-msg" id="authResetMsg" role="alert" hidden></p>' +
            '<button type="submit" class="auth-submit">재설정 메일 보내기</button>' +
            '<button type="button" class="auth-reset-back" id="authResetBack">로그인으로 돌아가기</button>' +
          "</form>" +

          '<div class="auth-done" id="authDone" hidden>' +
            '<p class="auth-done-mark" aria-hidden="true">✓</p>' +
            '<p class="auth-done-title">가입 확인 메일을 보냈어요</p>' +
            '<p class="auth-done-text">이메일함을 열어 <strong>인증 링크</strong>를 눌러 주세요. 인증을 마치면 로그인되어 <strong>1,000P</strong>가 들어와요.</p>' +
            '<p class="auth-done-sub">메일이 보이지 않으면 스팸함도 함께 확인해 주세요.</p>' +
            '<button type="button" class="auth-submit" data-auth-tab="login">로그인 화면으로</button>' +
          "</div>" +
        "</div>" +
        '<div class="modal-foot auth-foot">브레터는 이메일 계정으로 안전하게 로그인해요 · 문의 <a href="mailto:ad@bletter.kr">ad@bletter.kr</a></div>' +
      "</div>"
    );
  }

  function setAuthTab(tab) {
    var root = overlay;
    if (!root) return;
    stopResetTimer();
    var isSignup = tab === "signup";
    $$("[data-auth-tab]", root).forEach(function (b) {
      if (b.classList.contains("auth-tab")) {
        b.classList.toggle("is-active", b.getAttribute("data-auth-tab") === tab);
        b.setAttribute("aria-selected", b.getAttribute("data-auth-tab") === tab ? "true" : "false");
      }
    });
    var done = $("#authDone", root);
    var login = $("#authLoginForm", root);
    var signup = $("#authSignupForm", root);
    var reset = $("#authResetForm", root);
    if (done) done.hidden = true;
    if (reset) reset.hidden = true;
    if (login) login.hidden = isSignup;
    if (signup) signup.hidden = !isSignup;
    var social = $(".auth-social", root);
    var divider = $(".auth-divider", root);
    var tabs = $(".auth-tabs", root);
    if (social) social.hidden = false;
    if (divider) divider.hidden = false;
    if (tabs) tabs.hidden = false;
    var lead = $("#authLead", root);
    if (lead) {
      lead.hidden = false;
      lead.innerHTML = isSignup
        ? "가입하면 <strong>1,000P</strong>가 바로 들어와요. 가입 즉시 로그인돼요 — 이메일로 10초면 충분해요."
        : "다시 만나서 반가워요. 이메일과 비밀번호로 로그인해 주세요.";
    }
    var title = $("#authModalTitle", root);
    if (title) title.textContent = isSignup ? "브레터 시작하기" : "다시 만나서 반가워요";
  }

  // 로그인 모달 안 "비밀번호 찾기" 전환 — 이메일 입력·재설정 메일 발송만 남긴 컴팩트 화면
  function showResetView(prefillEmail) {
    var root = overlay;
    if (!root) return;
    var social = $(".auth-social", root);
    var notice = $("#authOauthNotice", root);
    var divider = $(".auth-divider", root);
    var tabs = $(".auth-tabs", root);
    var login = $("#authLoginForm", root);
    var signup = $("#authSignupForm", root);
    var done = $("#authDone", root);
    var reset = $("#authResetForm", root);
    if (social) social.hidden = true;
    if (notice) { notice.hidden = true; notice.textContent = ""; }
    if (divider) divider.hidden = true;
    if (tabs) tabs.hidden = true;
    if (login) login.hidden = true;
    if (signup) signup.hidden = true;
    if (done) done.hidden = true;
    if (reset) reset.hidden = false;
    var lead = $("#authLead", root);
    if (lead) {
      lead.hidden = false;
      lead.textContent = "가입한 이메일을 입력하면 비밀번호를 새로 설정할 수 있는 링크를 보내 드려요.";
    }
    var title = $("#authModalTitle", root);
    if (title) title.textContent = "비밀번호 찾기";
    showAuthMsg("authResetMsg", "");
    if (reset && reset.email) {
      if (prefillEmail) reset.email.value = prefillEmail;
      try { reset.email.focus(); } catch (e) { /* noop */ }
    }
    refreshResetControls();
  }

  function showAuthMsg(id, msg, ok) {
    var el = $("#" + id);
    if (!el) return;
    if (!msg) { el.hidden = true; el.textContent = ""; el.className = "auth-msg"; return; }
    el.hidden = false;
    el.className = "auth-msg" + (ok ? " is-ok" : "");
    el.textContent = msg;
  }

  function setBusy(btn, busy, busyText) {
    if (!btn) return;
    if (busy) {
      btn.dataset.label = btn.textContent;
      btn.textContent = busyText || "잠시만요…";
      btn.disabled = true;
    } else {
      if (btn.dataset.label) btn.textContent = btn.dataset.label;
      btn.disabled = false;
    }
  }

  function openAuthModal(mode, notice) {
    if (!sb) {
      toast("로그인 연결을 불러오지 못했어요. 새로고침 후 다시 시도해 주세요.");
      return;
    }
    openModalShell("auth");
    stopResetTimer();
    resetBusy = false;
    overlay.innerHTML = authModalHTML(mode === "signup" ? "signup" : "login");
    setAuthTab(mode === "signup" ? "signup" : "login");
    if (notice) {
      var n = $("#authOauthNotice", overlay);
      if (n) { n.hidden = false; n.textContent = notice; }
    }

    // 탭 전환
    $$("[data-auth-tab]", overlay).forEach(function (btn) {
      btn.addEventListener("click", function (e) {
        e.preventDefault();
        setAuthTab(btn.getAttribute("data-auth-tab"));
        var noticeEl = $("#authOauthNotice", overlay);
        if (noticeEl) { noticeEl.hidden = true; noticeEl.textContent = ""; }
      });
    });

    // 소셜 로그인 (설정 전에는 안내만)
    $$("[data-oauth]", overlay).forEach(function (btn) {
      btn.addEventListener("click", function () {
        var provider = btn.getAttribute("data-oauth");
        var enabled = !!oauthCfg[provider];
        var name = provider === "google" ? "Google" : "카카오";
        var noticeEl = $("#authOauthNotice", overlay);
        if (!enabled) {
          if (noticeEl) {
            noticeEl.hidden = false;
            noticeEl.textContent = name + " 로그인은 곧 연결됩니다. 지금은 이메일로 10초 만에 가입해 주세요!";
          }
          return;
        }
        if (!sb) return;
        sb.auth.signInWithOAuth({
          provider: provider,
          options: { redirectTo: location.origin + "/lounge.html" }
        }).catch(function (err) {
          if (noticeEl) { noticeEl.hidden = false; noticeEl.textContent = translateError(err); }
        });
      });
    });

    // 로그인 제출
    var loginForm = $("#authLoginForm", overlay);
    if (loginForm) {
      loginForm.addEventListener("submit", function (e) {
        e.preventDefault();
        showAuthMsg("authLoginMsg", "");
        var email = (loginForm.email.value || "").trim();
        var password = loginForm.password.value || "";
        if (!email || email.indexOf("@") === -1) return showAuthMsg("authLoginMsg", "이메일 주소를 입력해 주세요.");
        if (!password) return showAuthMsg("authLoginMsg", "비밀번호를 입력해 주세요.");
        var btn = loginForm.querySelector('button[type="submit"]');
        setBusy(btn, true, "로그인 중…");
        sb.auth.signInWithPassword({ email: email, password: password })
          .then(function (res) {
            setBusy(btn, false);
            if (res.error) return showAuthMsg("authLoginMsg", translateError(res.error));
            return applySession(res.data ? res.data.session : null).then(function () {
              emit();
              closeModal();
              toast("어서 오세요, " + ((state.profile && state.profile.nickname) || "크리에이터") + "님!");
              afterAuthSuccess();
            });
          })
          .catch(function (err) { setBusy(btn, false); showAuthMsg("authLoginMsg", translateError(err)); });
      });
    }

    // 회원가입 제출
    var signupForm = $("#authSignupForm", overlay);
    if (signupForm) {
      signupForm.addEventListener("submit", function (e) {
        e.preventDefault();
        showAuthMsg("authSignupMsg", "");
        var nickname = (signupForm.nickname.value || "").trim();
        var email = (signupForm.email.value || "").trim();
        var password = signupForm.password.value || "";
        var referral = (signupForm.referral.value || "").trim().toUpperCase();
        if (nickname.length < 2 || nickname.length > 20) return showAuthMsg("authSignupMsg", "닉네임은 2~20자로 입력해 주세요.");
        if (!email || email.indexOf("@") === -1) return showAuthMsg("authSignupMsg", "이메일 주소를 입력해 주세요.");
        if (password.length < 6) return showAuthMsg("authSignupMsg", "비밀번호는 6자 이상이어야 해요.");
        var btn = signupForm.querySelector('button[type="submit"]');
        setBusy(btn, true, "가입 중…");
        sb.auth.signUp({
          email: email,
          password: password,
          options: {
            data: { nickname: nickname },
            emailRedirectTo: location.origin + "/lounge.html"
          }
        }).then(function (res) {
          setBusy(btn, false);
          if (res.error) return showAuthMsg("authSignupMsg", translateError(res.error));
          var data = res.data || {};
          var user = data.user;
          var session = data.session;
          if (referral) {
            try { localStorage.setItem(PENDING_REF_KEY, referral); } catch (e) {}
          }
          // 이미 가입된 이메일(확인 메일 재발송 방지용 익명 사용자 반환)
          if (user && Array.isArray(user.identities) && user.identities.length === 0 && !session) {
            showAuthMsg("authSignupMsg", "이미 가입된 이메일이에요. 로그인 탭에서 로그인해 주세요.");
            setAuthTab("login");
            var lf = $("#authLoginForm", overlay);
            if (lf && lf.email) lf.email.value = email;
            return;
          }
          if (session) {
            // Confirm email 이 꺼져 있어 바로 로그인된 경우 (현재 운영 설정)
            return applySession(session).then(function (profile) {
              emit();
              closeModal();
              toast("가입 완료! 바로 로그인됐어요 · 가입 축하 1,000P가 들어왔어요.");
              afterAuthSuccess();
            });
          }
          // Confirm email 이 켜져 있어 인증 메일을 기다리는 경우
          var done = $("#authDone", overlay);
          var lead = $("#authLead", overlay);
          if (loginForm) loginForm.hidden = true;
          if (signupForm) signupForm.hidden = true;
          if (lead) lead.hidden = true;
          if (done) done.hidden = false;
          var title = $("#authModalTitle", overlay);
          if (title) title.textContent = "메일함을 확인해 주세요";
        }).catch(function (err) {
          setBusy(btn, false);
          showAuthMsg("authSignupMsg", translateError(err));
        });
      });
    }

    // 비밀번호 찾기 — 로그인 모달을 컴팩트 재설정 화면으로 전환
    var forgotBtn = $("#authForgotBtn", overlay);
    if (forgotBtn) {
      forgotBtn.addEventListener("click", function () {
        var typed = loginForm && loginForm.email ? (loginForm.email.value || "").trim() : "";
        showResetView(typed && typed.indexOf("@") !== -1 ? typed : "");
      });
    }
    var resetBack = $("#authResetBack", overlay);
    if (resetBack) {
      resetBack.addEventListener("click", function () {
        stopResetTimer();
        setAuthTab("login");
        var lf = $("#authLoginForm", overlay);
        if (lf && lf.email) { try { lf.email.focus(); } catch (e) { /* noop */ } }
      });
    }
    var resetForm = $("#authResetForm", overlay);
    if (resetForm) {
      if (resetForm.email) {
        resetForm.email.addEventListener("input", function () {
          if (resetBusy) return;
          showAuthMsg("authResetMsg", "");
          refreshResetControls();
        });
      }
      resetForm.addEventListener("submit", function (e) {
        e.preventDefault();
        if (resetBusy) return;
        showAuthMsg("authResetMsg", "");
        var email = (resetForm.email.value || "").trim();
        if (!email || email.indexOf("@") === -1) return showAuthMsg("authResetMsg", "이메일 주소를 입력해 주세요.");
        var guard = pwResetState(email);
        if (guard.hourlyBlocked) return showAuthMsg("authResetMsg", PW_RESET_HOURLY_MSG);
        if (guard.cooldownMs > 0) {
          refreshResetControls();
          return showAuthMsg("authResetMsg", "재발송은 60초에 한 번만 요청할 수 있어요. " + Math.ceil(guard.cooldownMs / 1000) + "초 후 다시 시도해 주세요.");
        }
        var btn = resetForm.querySelector('button[type="submit"]');
        resetBusy = true;
        stopResetTimer();
        setBusy(btn, true, "보내는 중…");
        sb.auth.resetPasswordForEmail(email, {
          redirectTo: window.location.origin + window.location.pathname
        }).then(function (res) {
          resetBusy = false;
          setBusy(btn, false);
          if (res && res.error) {
            refreshResetControls();
            return showAuthMsg("authResetMsg", translateError(res.error));
          }
          pwResetRecord(email);
          refreshResetControls();
          // 가입 여부를 노출하지 않는 동일한 안내 문구
          showAuthMsg("authResetMsg", "입력하신 이메일로 비밀번호 재설정 링크를 보냈어요. 메일함(스팸함 포함)을 확인해 주세요.", true);
        }).catch(function (err) {
          resetBusy = false;
          setBusy(btn, false);
          refreshResetControls();
          showAuthMsg("authResetMsg", translateError(err));
        });
      });
    }

    var modal = $(".modal", overlay);
    if (modal && modal.focus) modal.focus();
  }

  /* ------------------------------------------------------ account modal */
  // 브랜드 협업 제안 받기 섹션 — 토글(ON/OFF) + 선택 입력 항목 + 안심 문구(필수)
  function brandProfileHTML() {
    function chips(list, attr) {
      return list.map(function (c) {
        return '<label class="brand-chip"><input type="checkbox" ' + attr + ' value="' + esc(c.key) + '"><span>' + esc(c.label) + '</span></label>';
      }).join("");
    }
    return (
      '<div class="account-brand" id="accountBrand">' +
        '<div class="account-brand-head">' +
          '<div class="account-brand-heading">' +
            '<h3 class="account-brand-title">브랜드 협업 제안 받기</h3>' +
            "<p class=\"account-brand-desc\">켜 두면 브랜드가 보낸 협업 제안이 1:1 채팅의 '협업 제안' 탭에 따로 도착해요.</p>" +
          '</div>' +
          '<label class="account-brand-switch" for="accountBrandToggle">' +
            '<input type="checkbox" id="accountBrandToggle" class="board-toggle-input" role="switch" aria-checked="false" aria-label="브랜드 협업 제안 받기">' +
            '<span class="board-toggle-track" aria-hidden="true"><span class="board-toggle-thumb"></span></span>' +
            '<span class="board-toggle-text" id="accountBrandToggleText">OFF</span>' +
          '</label>' +
        '</div>' +
        '<p class="account-brand-safe" id="accountBrandSafe">' + esc(BRAND_SAFE_TEXT) + '</p>' +
        '<div class="account-brand-fields" id="accountBrandFields" hidden>' +
          '<div class="account-brand-group">' +
            '<span class="account-brand-label">주력 카테고리 <small>복수 선택 가능</small></span>' +
            '<div class="account-brand-chips" role="group" aria-label="주력 카테고리">' + chips(BRAND_CATEGORIES, "data-brand-category") + '</div>' +
          '</div>' +
          '<div class="account-brand-group">' +
            '<span class="account-brand-label">활동 가능 지역 <small>복수 선택 가능</small></span>' +
            '<div class="account-brand-chips" role="group" aria-label="활동 가능 지역">' + chips(BRAND_REGIONS, "data-brand-region") + '</div>' +
          '</div>' +
          '<div class="account-brand-group">' +
            '<span class="account-brand-label">대표 포트폴리오 링크 <small>최대 2개 · 선택</small></span>' +
            '<input type="url" id="accountBrandUrl1" class="account-brand-input" data-brand-url="0" maxlength="300" inputmode="url" autocomplete="off" spellcheck="false" placeholder="https://...">' +
            '<input type="url" id="accountBrandUrl2" class="account-brand-input" data-brand-url="1" maxlength="300" inputmode="url" autocomplete="off" spellcheck="false" placeholder="https://...">' +
          '</div>' +
          '<label class="account-brand-group" for="accountBrandRate">' +
            '<span class="account-brand-label">희망 원고료 구간 <small>선택</small></span>' +
            '<select id="accountBrandRate" class="account-brand-select">' +
              BRAND_RATES.map(function (r) { return '<option value="' + esc(r.key) + '">' + esc(r.label) + '</option>'; }).join("") +
            '</select>' +
          '</label>' +
          '<div class="account-brand-foot">' +
            '<p class="account-msg" id="accountBrandMsg" role="status" aria-live="polite"></p>' +
            '<button type="button" class="account-mini-btn account-brand-save" id="accountBrandSave">저장</button>' +
          '</div>' +
        '</div>' +
      '</div>'
    );
  }

  function syncBrandFields(on) {
    var fields = $("#accountBrandFields", overlay);
    var txt = $("#accountBrandToggleText", overlay);
    var tg = $("#accountBrandToggle", overlay);
    if (fields) fields.hidden = !on;
    if (txt) txt.textContent = on ? "ON" : "OFF";
    if (tg) tg.setAttribute("aria-checked", on ? "true" : "false");
  }

  function brandSetMsg(text, ok) {
    var msg = $("#accountBrandMsg", overlay);
    if (!msg) return;
    msg.textContent = text || "";
    msg.className = "account-msg" + (text ? (ok ? " is-ok" : " is-error") : "");
  }

  function readBrandForm() {
    var cats = $$("[data-brand-category]", overlay).filter(function (el) { return el.checked; }).map(function (el) { return el.value; });
    var regs = $$("[data-brand-region]", overlay).filter(function (el) { return el.checked; }).map(function (el) { return el.value; });
    var urls = $$("[data-brand-url]", overlay).map(function (el) { return (el.value || "").trim(); }).filter(function (v) { return !!v; });
    var rate = $("#accountBrandRate", overlay);
    var tg = $("#accountBrandToggle", overlay);
    return {
      accept_brand_proposals: !!(tg && tg.checked),
      categories: cats,
      regions: regs,
      portfolio_urls: urls,
      rate_range: rate ? (rate.value || "") : ""
    };
  }

  function loadBrandProfile() {
    if (!sb || !state.user) return;
    sb.from("creator_brand_profiles")
      .select("accept_brand_proposals,categories,regions,portfolio_urls,rate_range")
      .eq("user_id", state.user.id)
      .maybeSingle()
      .then(function (res) {
        if (modalKind !== "account") return;
        if (res.error) {
          if (String(res.error.code || "") !== "42P01") pushErr(res.error);
          brandSetMsg(BRAND_LOAD_FAIL_MSG, false);
          return;
        }
        var row = res.data || {};
        var on = !!row.accept_brand_proposals;
        var tg = $("#accountBrandToggle", overlay);
        if (tg) tg.checked = on;
        syncBrandFields(on);
        var cats = Array.isArray(row.categories) ? row.categories : [];
        $$("[data-brand-category]", overlay).forEach(function (el) { el.checked = cats.indexOf(el.value) !== -1; });
        var regs = Array.isArray(row.regions) ? row.regions : [];
        $$("[data-brand-region]", overlay).forEach(function (el) { el.checked = regs.indexOf(el.value) !== -1; });
        var urls = Array.isArray(row.portfolio_urls) ? row.portfolio_urls : [];
        $$("[data-brand-url]", overlay).forEach(function (el, i) { if (document.activeElement !== el) el.value = urls[i] || ""; });
        var rate = $("#accountBrandRate", overlay);
        if (rate) rate.value = row.rate_range || "";
      })
      .catch(function (e) { pushErr(e); });
  }

  // 토글은 누르는 즉시 저장 (ON/OFF)
  function saveBrandToggle(on) {
    if (!sb || !state.user) return;
    var tg = $("#accountBrandToggle", overlay);
    if (tg) tg.disabled = true;
    brandSetMsg("저장 중…", true);
    sb.from("creator_brand_profiles")
      .upsert({ user_id: state.user.id, accept_brand_proposals: on }, { onConflict: "user_id" })
      .then(function (res) {
        if (tg) tg.disabled = false;
        if (res && res.error) {
          pushErr(res.error);
          if (tg) tg.checked = !on;
          syncBrandFields(!on);
          brandSetMsg(BRAND_SAVE_FAIL_MSG, false);
          return;
        }
        if (on) {
          brandSetMsg("브랜드 협업 제안 받기를 켰어요.", true);
          toast("브랜드 협업 제안 받기를 켰어요. 받은 제안은 1:1 채팅의 '협업 제안' 탭에 도착해요.");
        } else {
          brandSetMsg("브랜드 협업 제안 받기를 껐어요.", true);
          toast("브랜드 협업 제안 받기를 껐어요.");
        }
      })
      .catch(function (e) {
        if (tg) tg.disabled = false;
        pushErr(e);
        if (tg) tg.checked = !on;
        syncBrandFields(!on);
        brandSetMsg(BRAND_SAVE_FAIL_MSG, false);
      });
  }

  function saveBrand() {
    if (!sb || !state.user) return;
    var btn = $("#accountBrandSave", overlay);
    var form = readBrandForm();
    for (var i = 0; i < form.portfolio_urls.length; i++) {
      var u = form.portfolio_urls[i];
      if (!/^https?:\/\/[^\s]+$/i.test(u) || u.length > 300) {
        brandSetMsg("포트폴리오 링크는 https://로 시작하는 주소를 입력해 주세요.", false);
        return;
      }
    }
    if (btn) btn.disabled = true;
    brandSetMsg("저장 중…", true);
    form.user_id = state.user.id;
    sb.from("creator_brand_profiles")
      .upsert(form, { onConflict: "user_id" })
      .then(function (res) {
        if (btn) btn.disabled = false;
        if (res && res.error) {
          pushErr(res.error);
          brandSetMsg(BRAND_SAVE_FAIL_MSG, false);
          return;
        }
        brandSetMsg("저장했어요.", true);
        toast("브랜드 협업 제안 설정을 저장했어요.");
      })
      .catch(function (e) {
        if (btn) btn.disabled = false;
        pushErr(e);
        brandSetMsg(BRAND_SAVE_FAIL_MSG, false);
      });
  }

  function accountModalHTML() {
    var p = state.profile || {};
    var nick = p.nickname || "크리에이터";
    var email = state.user && state.user.email ? state.user.email : "";
    var initial = nick.slice(0, 1).toUpperCase();
    var unread = Number(state.chatUnread || 0);
    return (
      '<div class="modal account-modal" role="dialog" aria-modal="true" aria-labelledby="accountModalTitle" tabindex="-1">' +
        '<button type="button" class="modal-close" data-auth-close aria-label="닫기">×</button>' +
        '<div class="modal-body account-body">' +
          '<p class="auth-eyebrow">MY BLETTER</p>' +
          '<div class="account-head">' +
            '<span class="account-avatar" aria-hidden="true">' + esc(initial) + "</span>" +
            '<div class="account-head-text">' +
              '<h2 class="account-name" id="accountModalTitle">' + esc(nick) + "</h2>" +
            "</div>" +
          "</div>" +
          '<div class="account-email-row" id="accountEmailRow">' +
            '<span>로그인 이메일</span>' +
            '<strong id="accountEmail">' + esc(email || "등록된 이메일 없음") + "</strong>" +
          "</div>" +
          '<div class="account-stats">' +
            '<div class="account-stat"><span>브레터 포인트</span><strong id="accountPoints">' + esc(fmtPoints(p.points || 0)) + "</strong></div>" +
            '<div class="account-stat"><span>연속 출석</span><strong id="accountStreak">' + esc((p.streak_count || 0) + "일") + "</strong></div>" +
          "</div>" +
          '<button type="button" class="account-checkin" id="accountCheckinBtn">오늘의 레터 열기 <span aria-hidden="true">→</span></button>' +
          '<div class="account-applied" id="accountApplied">' +
            '<div class="account-applied-head">' +
              '<h3 class="account-applied-title">내 지원 내역 <span class="account-applied-count" id="accountAppliedCount">(0건)</span></h3>' +
              '<a class="account-applied-open" id="accountAppliedOpen" href="./?applied=1">협업 목록에서 보기 →</a>' +
            "</div>" +
            '<div class="applied-chips" id="accountAppliedChips" role="group" aria-label="플랫폼별 지원 건수" hidden></div>' +
            '<p class="applied-msg" id="accountAppliedMsg" role="status" aria-live="polite"></p>' +
            '<ul class="applied-list" id="accountAppliedList"><li class="applied-empty">불러오는 중…</li></ul>' +
          "</div>" +
          '<div class="account-recovery-banner" id="accountRecoveryBanner" role="status" aria-live="polite" hidden>재설정 링크로 접속했어요. 아래에서 새 비밀번호를 입력해 주세요.</div>' +
          '<div class="account-pw" id="accountPassword">' +
            '<h3 class="account-pw-title" id="accountPwTitle">비밀번호 변경</h3>' +
            '<p class="account-pw-desc">새 비밀번호를 입력하면 다음 로그인부터 새 비밀번호를 사용해요.</p>' +
            '<form class="account-pw-form" id="accountPasswordForm" novalidate>' +
              '<label class="account-pw-field"><span>새 비밀번호 <small>6자 이상</small></span>' +
                '<input type="password" id="accountNewPassword" name="new_password" minlength="6" autocomplete="new-password" placeholder="새 비밀번호">' +
              "</label>" +
              '<label class="account-pw-field"><span>새 비밀번호 확인</span>' +
                '<input type="password" id="accountNewPasswordConfirm" name="confirm_password" minlength="6" autocomplete="new-password" placeholder="같은 비밀번호 한 번 더">' +
              "</label>" +
              '<p class="account-msg" id="accountPasswordMsg" role="status" aria-live="polite"></p>' +
              '<button type="submit" class="account-pw-submit" id="accountPasswordSave">비밀번호 변경</button>' +
            "</form>" +
          "</div>" +
          '<div class="account-nick">' +
            '<label class="account-nick-label" for="accountNickInput">닉네임 변경</label>' +
            '<div class="account-nick-row">' +
              '<input type="text" id="accountNickInput" maxlength="20" value="' + esc(nick) + '" autocomplete="nickname">' +
              '<button type="button" class="account-mini-btn" id="accountNickSave">변경</button>' +
            "</div>" +
            '<p class="account-nick-hint" id="accountNickHint">' + esc(nickHintText(p)) + "</p>" +
            '<p class="account-msg" id="accountNickMsg" role="status" aria-live="polite"></p>' +
          "</div>" +
          '<div class="account-social" id="accountSocial">' +
            '<div class="account-social-head">' +
              '<h3 class="account-social-title">내 소셜 채널 <span class="account-social-badge">비공개</span></h3>' +
              '<p class="account-social-desc">다른 회원에게 보이지 않고, 브랜드 제안 시 관리자·광고주만 확인해요.</p>' +
            "</div>" +
            '<div class="account-social-grid">' +
              SOCIAL_FIELDS.map(function (f) {
                return '<label class="account-social-field" for="accountSocial_' + f.key + '">' +
                  "<span>" + esc(f.label) + "</span>" +
                  '<input type="text" id="accountSocial_' + f.key + '" data-social-key="' + f.key + '" maxlength="300" placeholder="' + esc(f.ph) + '" autocomplete="off" autocapitalize="off" spellcheck="false">' +
                "</label>";
              }).join("") +
            "</div>" +
            '<div class="account-social-foot">' +
              '<p class="account-msg" id="accountSocialMsg" role="status" aria-live="polite"></p>' +
              '<button type="button" class="account-mini-btn account-social-save" id="accountSocialSave">저장</button>' +
            "</div>" +
          "</div>" +
          brandProfileHTML() +
          (p.referral_code
            ? '<div class="account-ref"><span>내 초대 코드</span><strong id="accountRefCode">' + esc(p.referral_code) + "</strong>" +
              '<button type="button" class="account-mini-btn" id="accountRefCopy">복사</button></div>'
            : "") +
          '<div class="account-ledger">' +
            '<h3 class="account-ledger-title">포인트 내역</h3>' +
            '<ul class="account-ledger-list" id="accountLedgerList"><li class="account-ledger-empty">불러오는 중…</li></ul>' +
          "</div>" +
          '<button type="button" class="account-logout" id="accountLogout">로그아웃</button>' +
        "</div>" +
      "</div>"
    );
  }

  function renderLedger(rows) {
    var list = $("#accountLedgerList");
    if (!list) return;
    if (!rows || !rows.length) {
      list.innerHTML = '<li class="account-ledger-empty">아직 포인트 내역이 없어요.</li>';
      return;
    }
    list.innerHTML = rows.map(function (r) {
      var amt = Number(r.amount || 0);
      var label = REASON_LABELS[r.reason] || r.reason || "포인트";
      var memo = r.memo && r.memo !== label ? r.memo : "";
      return (
        '<li class="account-ledger-item">' +
          '<span class="account-ledger-info">' +
            '<strong>' + esc(label) + "</strong>" +
            (memo ? "<small>" + esc(memo) + "</small>" : "") +
            '<small class="account-ledger-date">' + esc(fmtDateTime(r.created_at)) + " · 잔액 " + esc(fmtNum(r.balance_after)) + "P</small>" +
          "</span>" +
          '<span class="account-ledger-amt' + (amt < 0 ? " is-minus" : " is-plus") + '">' + (amt > 0 ? "+" : "") + esc(fmtNum(amt)) + "P</span>" +
        "</li>"
      );
    }).join("");
  }

  function loadLedger() {
    if (!sb || !state.user) return;
    // '내 포인트 내역'은 항상 본인 원장만 — 관리자(role='admin') 계정은 RLS(point_ledger_select_own_or_admin)가
    // 모든 회원 행을 허용하므로 user_id 필터를 빼면 다른 계정 원장이 섞여 보인다.
    sb.from("point_ledger")
      .select("id,amount,balance_after,reason,memo,created_at")
      .eq("user_id", state.user.id)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(20)
      .then(function (res) {
        if (res.error) { pushErr(res.error); renderLedger([]); return; }
        renderLedger(res.data || []);
      })
      .catch(function (e) { pushErr(e); renderLedger([]); });
  }

  function loadSocial() {
    if (!sb || !state.user) return;
    sb.from("creator_social_profiles")
      .select("instagram,youtube,tiktok,blog,threads,xiaohongshu,naver_clip")
      .eq("user_id", state.user.id)
      .maybeSingle()
      .then(function (res) {
        if (modalKind !== "account") return;
        if (res.error) {
          if (String(res.error.code || "") !== "42P01") pushErr(res.error);
          var msg = $("#accountSocialMsg");
          if (msg) { msg.textContent = "소셜 채널을 불러오지 못했어요. 잠시 후 다시 시도해 주세요."; msg.className = "account-msg is-error"; }
          return;
        }
        var row = res.data || {};
        SOCIAL_FIELDS.forEach(function (f) {
          var el = document.getElementById("accountSocial_" + f.key);
          if (el && document.activeElement !== el) el.value = row[f.key] || "";
        });
      })
      .catch(function (e) { pushErr(e); });
  }

  function saveSocial() {
    if (!sb || !state.user) return;
    var btn = $("#accountSocialSave");
    var msg = $("#accountSocialMsg");
    var row = { user_id: state.user.id };
    SOCIAL_FIELDS.forEach(function (f) {
      var el = document.getElementById("accountSocial_" + f.key);
      row[f.key] = el ? (el.value || "").trim() : "";
    });
    if (btn) btn.disabled = true;
    sb.from("creator_social_profiles")
      .upsert(row, { onConflict: "user_id" })
      .then(function (res) {
        if (btn) btn.disabled = false;
        if (res.error) {
          pushErr(res.error);
          if (msg) { msg.textContent = "저장하지 못했어요. 잠시 후 다시 시도해 주세요."; msg.className = "account-msg is-error"; }
          return;
        }
        if (msg) { msg.textContent = "저장했어요."; msg.className = "account-msg is-ok"; }
        toast("내 소셜 채널을 저장했어요. 다른 회원에게는 보이지 않아요.");
      })
      .catch(function (e) {
        if (btn) btn.disabled = false;
        pushErr(e);
        if (msg) { msg.textContent = "저장하지 못했어요. 인터넷 연결을 확인해 주세요."; msg.className = "account-msg is-error"; }
      });
  }

  function openAccountModal(opts) {
    if (!state.user) { openAuthModal("login"); return; }
    var recovery = !!(opts && opts.recovery);
    var focusBrand = !!(opts && opts.brand);
    accountAppliedSite = "";
    openModalShell("account");
    overlay.innerHTML = accountModalHTML();
    renderAccountApplied();
    bindAccountApplied();
    appliedLoad(false).then(function () {
      if (modalKind !== "account") return;
      renderAccountApplied();
    });
    var appliedOpen = $("#accountAppliedOpen", overlay);
    if (appliedOpen) {
      appliedOpen.addEventListener("click", function (e) {
        // 협업 목록(index.html)에 이미 있으면 페이지 이동 없이 모달만 닫고 '지원 완료 포함'을 켭니다.
        if (document.getElementById("cardGrid")) {
          e.preventDefault();
          closeModal();
          var tg = document.getElementById("showAppliedToggle");
          if (tg && !tg.hidden && tg.getAttribute("aria-pressed") !== "true") tg.click();
          var grid = document.getElementById("cardGrid");
          if (grid && grid.scrollIntoView) grid.scrollIntoView({ behavior: "smooth", block: "start" });
        }
      });
    }
    if (opts && opts.applied) {
      setTimeout(function () {
        var sec = overlay && modalKind === "account" ? $("#accountApplied", overlay) : null;
        if (sec && sec.scrollIntoView) sec.scrollIntoView({ block: "start" });
      }, 60);
    }
    if (recovery) {
      var rb = $("#accountRecoveryBanner", overlay);
      if (rb) rb.hidden = false;
      var pwt = $("#accountPwTitle", overlay);
      if (pwt) pwt.textContent = "새 비밀번호 설정";
    }

    loadProfile().then(function (p) {
      if (modalKind !== "account") return;
      var pts = $("#accountPoints");
      var streak = $("#accountStreak");
      var nameEl = $("#accountModalTitle");
      var input = $("#accountNickInput");
      var hint = $("#accountNickHint");
      if (pts) pts.textContent = fmtPoints((p && p.points) || 0);
      if (streak) streak.textContent = ((p && p.streak_count) || 0) + "일";
      if (nameEl && p && p.nickname) nameEl.textContent = p.nickname;
      if (input && p && p.nickname && document.activeElement !== input) input.value = p.nickname;
      if (hint) hint.textContent = nickHintText(p || state.profile);
      updateChip();
    });

    loadLedger();
    loadSocial();
    loadBrandProfile();

    // 계정 모달을 열 때 안 읽은 메시지를 한 번 더 최신으로 맞춥니다. (헤더 말풍선 배지 반영)
    if (window.BletterChat && typeof window.BletterChat.refreshUnread === "function") {
      try { window.BletterChat.refreshUnread(); } catch (e) { /* noop */ }
    }

    var checkin = $("#accountCheckinBtn");
    if (checkin) {
      checkin.addEventListener("click", function () {
        closeModal();
        if (window.BletterLounge && typeof window.BletterLounge.openDaily === "function") {
          window.BletterLounge.openDaily();
        } else {
          location.href = "./lounge.html#today";
        }
      });
    }

    // 비밀번호 변경 — 새 비밀번호·확인 일치·6자 이상 검증 후 updateUser
    var pwForm = $("#accountPasswordForm", overlay);
    if (pwForm) {
      pwForm.addEventListener("submit", function (e) {
        e.preventDefault();
        var msg = $("#accountPasswordMsg", overlay);
        function showPwMsg(text, ok) {
          if (!msg) return;
          msg.textContent = text;
          msg.className = "account-msg " + (ok ? "is-ok" : "is-error");
        }
        var np = $("#accountNewPassword", overlay);
        var cf = $("#accountNewPasswordConfirm", overlay);
        var v1 = (np && np.value) || "";
        var v2 = (cf && cf.value) || "";
        if (v1.length < 6) { showPwMsg("비밀번호는 6자 이상이어야 해요.", false); if (np && np.focus) np.focus(); return; }
        if (v1 !== v2) { showPwMsg("새 비밀번호가 서로 달라요. 다시 확인해 주세요.", false); if (cf && cf.focus) cf.focus(); return; }
        var btn = pwForm.querySelector('button[type="submit"]');
        showPwMsg("", false);
        setBusy(btn, true, "변경 중…");
        sb.auth.updateUser({ password: v1 }).then(function (res) {
          setBusy(btn, false);
          if (res && res.error) { showPwMsg(translateError(res.error), false); return; }
          if (np) np.value = "";
          if (cf) cf.value = "";
          showPwMsg("비밀번호를 변경했어요.", true);
          var banner = $("#accountRecoveryBanner", overlay);
          if (banner) banner.hidden = true;
          var title = $("#accountPwTitle", overlay);
          if (title) title.textContent = "비밀번호 변경";
          recoveryFlow.active = false;
          toast("비밀번호를 변경했어요. 다음 로그인부터 새 비밀번호를 사용해 주세요.");
        }).catch(function (err) {
          setBusy(btn, false);
          showPwMsg(translateError(err), false);
        });
      });
    }

    var save = $("#accountNickSave");
    if (save) {
      save.addEventListener("click", function () {
        var input = $("#accountNickInput");
        var msg = $("#accountNickMsg");
        var nick = (input.value || "").trim();
        if (nick.length < 2 || nick.length > 20) { msg.textContent = "닉네임은 2~20자로 입력해 주세요."; msg.className = "account-msg is-error"; return; }
        var cur = (state.profile && state.profile.nickname) || "";
        if (nick === cur) { msg.textContent = "지금 쓰고 있는 닉네임과 같아요."; msg.className = "account-msg is-ok"; return; }
        var nextMs = nickNextChangeMs(state.profile);
        if (nextMs && nextMs > Date.now()) {
          msg.textContent = nickCooldownMsg(nextMs);
          msg.className = "account-msg is-error";
          return;
        }
        save.disabled = true;
        sb.rpc("update_nickname", { p_nickname: nick }).then(function (res) {
          save.disabled = false;
          if (res.error) { msg.textContent = translateNickError(res.error); msg.className = "account-msg is-error"; return; }
          var data = res.data || {};
          var changed = data.changed !== false;
          return loadProfile().then(function (p) {
            emit();
            var fresh = p || state.profile || {};
            msg.textContent = changed ? "닉네임을 바꿨어요." : "지금 쓰고 있는 닉네임과 같아요.";
            msg.className = "account-msg is-ok";
            var nameEl = $("#accountModalTitle");
            if (nameEl && fresh.nickname) nameEl.textContent = fresh.nickname;
            if (input && fresh.nickname) input.value = fresh.nickname;
            var hint = $("#accountNickHint");
            if (hint) hint.textContent = nickHintText(fresh);
            if (changed) toast("닉네임을 \"" + nick + "\"(으)로 바꿨어요. 90일 후에 다시 바꿀 수 있어요.");
          });
        }).catch(function (e) { save.disabled = false; msg.textContent = translateNickError(e); msg.className = "account-msg is-error"; });
      });
    }

    var socialSave = $("#accountSocialSave");
    if (socialSave) socialSave.addEventListener("click", saveSocial);

    // 브랜드 협업 제안 받기 — 토글(즉시 저장) · 입력 항목 저장
    var brandToggle = $("#accountBrandToggle");
    if (brandToggle) {
      brandToggle.addEventListener("change", function () {
        var on = !!brandToggle.checked;
        syncBrandFields(on);
        saveBrandToggle(on);
      });
    }
    var brandSave = $("#accountBrandSave");
    if (brandSave) brandSave.addEventListener("click", saveBrand);

    var copyBtn = $("#accountRefCopy");
    if (copyBtn) {
      copyBtn.addEventListener("click", function () {
        var code = ($("#accountRefCode") || {}).textContent || "";
        function done() { copyBtn.textContent = "복사됨!"; setTimeout(function () { copyBtn.textContent = "복사"; }, 1800); }
        if (navigator.clipboard && window.isSecureContext) {
          navigator.clipboard.writeText(code).then(done, done);
        } else { done(); }
      });
    }

    var logout = $("#accountLogout");
    if (logout) {
      logout.addEventListener("click", function () {
        logout.disabled = true;
        sb.auth.signOut().then(function () {
          return applySession(null).then(function () {
            emit();
            closeModal();
            toast("로그아웃했어요.");
          });
        }).catch(function (e) { logout.disabled = false; pushErr(e); toast("로그아웃에 실패했어요. 다시 시도해 주세요."); });
      });
    }

    if (focusBrand) {
      // 1:1 채팅 '협업 제안' 빈 상태에서 넘어오면 브랜드 협업 제안 받기 섹션으로 바로 이동
      setTimeout(function () {
        if (modalKind !== "account") return;
        var sec = $("#accountBrand", overlay);
        if (sec && sec.scrollIntoView) { try { sec.scrollIntoView({ block: "center" }); } catch (e) { /* noop */ } }
        var btg = $("#accountBrandToggle", overlay);
        if (btg && btg.focus) { try { btg.focus({ preventScroll: true }); } catch (e2) { btg.focus(); } }
      }, 140);
    }

    if (recovery) {
      // 재설정 링크로 들어오면 새 비밀번호 입력칸으로 바로 이동·포커스
      setTimeout(function () {
        if (modalKind !== "account") return;
        var sec = $("#accountPassword", overlay);
        if (sec && sec.scrollIntoView) {
          try { sec.scrollIntoView({ block: "center" }); } catch (e) { /* noop */ }
        }
        var np = $("#accountNewPassword", overlay);
        if (np && np.focus) { try { np.focus({ preventScroll: true }); } catch (e2) { np.focus(); } }
      }, 80);
    } else {
      var modal = $(".modal", overlay);
      if (modal && modal.focus) modal.focus();
    }
  }

  /* --------------------------------------------- password recovery flow */
  var recoveryFlow = { active: false, timer: null };

  function handlePasswordRecovery(session) {
    if (!sb) return;
    if (recoveryFlow.timer) { clearTimeout(recoveryFlow.timer); recoveryFlow.timer = null; }
    if (recoveryFlow.active) return;
    recoveryFlow.active = true;
    var p = session && session.user ? applySession(session) : Promise.resolve(null);
    Promise.resolve(p).then(function () {
      emit();
      openAccountModal({ recovery: true });
    });
  }

  /* --------------------------------------------------- after-auth hook */
  // 로그인 직후 이전에 눌렀던 작업(있다면)을 이어서 실행하도록 페이지에 알림
  function afterAuthSuccess() {
    try {
      document.dispatchEvent(new CustomEvent("bletter-auth-success"));
    } catch (e) { /* noop */ }
  }

  /* -------------------------------------------------------------- public */
  var api = {
    client: sb,
    isReady: function () { return state.ready; },
    isLoggedIn: function () { return !!state.user; },
    getUser: function () { return state.user; },
    getProfile: function () { return state.profile; },
    refreshProfile: function () {
      if (!state.user) return Promise.resolve(null);
      return loadProfile().then(function (p) { updateChip(); return p; });
    },
    openAuthModal: openAuthModal,
    openAccountModal: openAccountModal,
    closeModal: closeModal,
    requireLogin: function (notice) {
      if (state.user) return true;
      openAuthModal("login", notice || "로그인이 필요해요. 이메일로 10초 만에 로그인해 주세요.");
      return false;
    },
    toast: toast,
    translateError: translateError,
    fmtNum: fmtNum,
    fmtPoints: fmtPoints,
    setChatUnread: setChatUnread,
    getChatUnread: function () { return state.chatUnread; },
    dailyCheckin: function () {
      if (!sb) return Promise.reject(new Error("not_ready"));
      return sb.rpc("daily_checkin");
    },
    ledger: loadLedger,
    reasonLabels: REASON_LABELS,
    applied: {
      list: appliedList,
      count: appliedCount,
      get: appliedGet,
      has: function (id) { return !!appliedGet(id); },
      isHidden: appliedIsHidden,
      load: appliedLoad,
      markApplied: function (campaignId, snapshot) {
        return appliedUpsert({ campaign_id: String(campaignId), status: "applied", campaign_snapshot: snapshot || {} }, "upsert");
      },
      remove: appliedRemove,
      setStatus: function (id, status) {
        return appliedUpsert({ campaign_id: String(id), status: status === "hidden" ? "hidden" : "applied" }, "status");
      },
      saveMemo: function (id, memo) {
        return appliedUpsert({ campaign_id: String(id), memo: String(memo == null ? "" : memo).trim().slice(0, APPLIED_MEMO_MAX) }, "memo");
      }
    }
  };
  window.BletterAuth = api;

  /* ----------------------------------------------------------------- init */
  function init() {
    mountChip();
    // '내 지원 내역'은 지원 완료 기록이 바뀔 때마다(다른 페이지의 카드 조작 포함) 다시 그립니다.
    document.addEventListener("bletter-applied", function (e) {
      if (modalKind !== "account") return;
      var reason = e && e.detail && e.detail.reason;
      if (reason === "memo") return; // 메모 입력 중 포커스가 풀리지 않도록 목록을 다시 그리지 않음
      renderAccountApplied();
    });
    if (!sb) {
      state.ready = true;
      emit();
      return;
    }
    sb.auth.getSession().then(function (res) {
      var session = res && res.data ? res.data.session : null;
      return applySession(session);
    }).catch(function (e) {
      pushErr(e);
    }).then(function () {
      state.ready = true;
      emit();
      if (initialAuthError) {
        toast(translateError({ code: initialAuthError.code, message: initialAuthError.description }), 5200);
        try {
          if (window.history && history.replaceState) history.replaceState(null, "", location.pathname + location.search);
        } catch (e) { /* noop */ }
      }
      try {
        sb.auth.onAuthStateChange(function (event, session) {
          // 콜백 안에서 다른 supabase 호출을 바로 하지 않도록 다음 틱으로 미룸
          setTimeout(function () {
            if (event === "PASSWORD_RECOVERY") {
              handlePasswordRecovery(session);
              return;
            }
            if (event === "SIGNED_OUT") {
              recoveryFlow.active = false;
              applySession(null).then(emit);
            } else if (session && session.user) {
              var changed = !state.user || state.user.id !== session.user.id || event === "TOKEN_REFRESHED";
              state.session = session;
              state.user = session.user;
              if (changed) {
                appliedLoad(true);
                loadProfile().then(function () { emit(); });
              } else {
                emit();
              }
            }
          }, 0);
        });
      } catch (e) { pushErr(e); }
      // PASSWORD_RECOVERY 이벤트를 구독 전에 놓쳤을 때를 대비해 URL 해시(type=recovery)로 한 번 더 확인
      if (initialRecoveryUrl && state.user) {
        recoveryFlow.timer = setTimeout(function () {
          recoveryFlow.timer = null;
          if (!recoveryFlow.active) handlePasswordRecovery(state.session);
        }, 700);
      }
    });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
