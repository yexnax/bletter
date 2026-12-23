/* =========================================================
   브레터 1:1 채팅 어댑터 + 드로어 UI (chat.js)
   - 설정: supabase-config.js 의 window.BLETTER_SUPABASE { enabled, url, anonKey, vapidPublicKey … }
   - enabled:false 동안에는 가짜 대화·가짜 저장을 절대 만들지 않고
     버튼을 누르면 "실시간 채팅 · 알림 오픈 준비 중이에요" 안내(토스트)만 띄웁니다.
   - enabled:true + supabase/schema.sql 적용 시 바로 동작:
       · chat_rooms / chat_messages (RLS: 참여자만 읽고 쓰기)
       · supabase Realtime postgres_changes 구독으로 새 메시지 실시간 수신
       · push_subscriptions + Web Push(service worker push) 구독
       · 라운지 글의 contactMethod 기준: 'chat' 이면 글 상세의 [1:1 채팅] 으로 방 생성
   - 라우터 연동: lounge.html?chat=<room_id> 로 열면 해당 채팅방을 바로 엽니다.
     (service worker notificationclick → clients.openWindow/postMessage 로 전달)
   ========================================================= */
(function () {
  "use strict";

  var CFG = window.BLETTER_SUPABASE || {};
  var SOON_MSG = "실시간 채팅 · 알림 오픈 준비 중이에요";
  var ROOM_LIMIT = 50;
  var MSG_LIMIT = 200;

  function $(s, r) { return (r || document).querySelector(s); }
  function $$(s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); }
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c];
    });
  }
  function pushErr(e) {
    var msg = e && e.message ? e.message : String(e || "");
    if (msg && window.__APP_ERRORS__) window.__APP_ERRORS__.push(msg);
  }
  function clearToastClick() {
    var el = $("#authToast");
    if (!el) return;
    el.classList.remove("is-clickable");
    el.onclick = null;
    el.onkeydown = null;
    el.removeAttribute("tabindex");
    el.removeAttribute("title");
  }
  function toast(msg, ms) {
    clearToastClick();
    var dur = Number(ms) > 0 ? Number(ms) : 2600;
    var A = window.BletterAuth;
    if (A && A.toast) { A.toast(msg, dur); return; }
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
    toast._t = setTimeout(function () { el.classList.remove("is-show"); }, dur);
  }
  // 새 메시지 토스트 — 누르면 그 자리에서 해당 1:1 채팅방 드로어를 엽니다.
  function toastOpenChat(msg, roomId) {
    toast(msg, 5200);
    var el = $("#authToast");
    if (!el) return;
    el.classList.add("is-clickable");
    el.setAttribute("tabindex", "0");
    el.setAttribute("title", "눌러서 1:1 채팅 열기");
    var done = function () {
      clearTimeout(toastOpenChat._t);
      clearToastClick();
    };
    var go = function (e) {
      if (e && e.stopPropagation) e.stopPropagation();
      done();
      el.classList.remove("is-show");
      open({ roomId: roomId });
    };
    el.onclick = go;
    el.onkeydown = function (e) {
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); go(e); }
    };
    clearTimeout(toastOpenChat._t);
    toastOpenChat._t = setTimeout(function () {
      clearToastClick();
      el.classList.remove("is-show");
    }, 5200);
  }
  function fmtTime(iso) {
    try {
      var d = new Date(iso);
      if (isNaN(d.getTime())) return "";
      return d.toLocaleTimeString("ko-KR", { timeZone: "Asia/Seoul", hour: "2-digit", minute: "2-digit", hour12: false });
    } catch (e) { return ""; }
  }
  function fmtDay(iso) {
    try {
      return new Date(iso).toLocaleDateString("ko-KR", { timeZone: "Asia/Seoul", year: "numeric", month: "long", day: "numeric", weekday: "short" });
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
      return new Date(iso).toLocaleDateString("ko-KR", { timeZone: "Asia/Seoul", month: "numeric", day: "numeric" });
    } catch (e) { return ""; }
  }

  /* --------------------------------------------------------- config/client */
  function isEnabled() {
    return !!(CFG.enabled && CFG.url && CFG.anonKey && window.supabase && window.supabase.createClient);
  }

  var _sb = null;
  function client() {
    if (!isEnabled()) return null;
    if (_sb) return _sb;
    // 로그인(auth.js)과 같은 Supabase 프로젝트라면 같은 클라이언트(세션)를 공유합니다.
    try {
      var siteSb = (window.SITE_CONFIG && window.SITE_CONFIG.supabase) || {};
      var A = window.BletterAuth;
      if (A && A.client && siteSb.url && siteSb.url === CFG.url) {
        _sb = A.client;
        return _sb;
      }
      _sb = window.supabase.createClient(CFG.url, CFG.anonKey, {
        auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
      });
    } catch (e) { pushErr(e); _sb = null; }
    return _sb;
  }

  function currentUser() {
    var A = window.BletterAuth;
    if (A && A.getUser && A.getUser()) return A.getUser();
    var sb = client();
    if (!sb) return null;
    return null;
  }
  function resolveUser() {
    var u = currentUser();
    if (u) return Promise.resolve(u);
    var sb = client();
    if (!sb) return Promise.resolve(null);
    return sb.auth.getUser().then(function (res) {
      return (res && res.data && res.data.user) || null;
    }).catch(function (e) { pushErr(e); return null; });
  }
  function requireLogin(notice) {
    var A = window.BletterAuth;
    if (!A) return false;
    if (A.isLoggedIn && A.isLoggedIn()) return true;
    if (A.openAuthModal) A.openAuthModal("login", notice || "1:1 채팅은 로그인 후에 이용할 수 있어요.");
    return false;
  }

  /* ----------------------------------------------------------- disabled UI */
  function notifySoon() {
    toast(SOON_MSG);
  }

  /* -------------------------------------------------------- drawer markup */
  var drawerEl = null, backdropEl = null;
  var state = {
    view: "rooms",          // rooms | thread
    tab: "lounge",          // rooms 탭: lounge(라운지) | brand_proposal(협업 제안)
    rooms: [],              // chat_rooms rows
    profiles: {},           // id -> profile
    posts: {},              // id -> {title, category}
    room: null,             // active room
    peer: null,             // active peer profile
    peerName: "크리에이터",
    messages: [],
    rendered: {},           // message id -> true (realtime + insert 중복 방지)
    channel: null,          // 현재 열린 대화방 실시간 구독
    globalChannel: null,    // 로그인 중 전체 새 메시지 감시 (토스트 · 배지 · 브라우저 알림)
    unreadTotal: 0,
    loading: false,
    pendingRoomId: null,
    lastLoadedAt: 0
  };

  /* ------------------------------------------------- 알림 권한 · 안 읽음 배지 */
  function notifSupported() {
    return ("Notification" in window);
  }
  function notifPermission() {
    if (!notifSupported()) return "unsupported";
    try { return Notification.permission; } catch (e) { return "unsupported"; }
  }
  function pushSupported() {
    return !!(CFG.vapidPublicKey && ("PushManager" in window) && ("serviceWorker" in navigator));
  }

  function renderUnreadBadges(total) {
    state.unreadTotal = Number(total || 0);
    var n = state.unreadTotal;
    $$("[data-open-chat], #headerChatBtn").forEach(function (btn) {
      var b = btn.querySelector(".chat-badge");
      if (n > 0) {
        if (!b) {
          b = document.createElement("span");
          b.className = "chat-badge";
          b.setAttribute("aria-label", "안 읽은 메시지 " + n + "개");
          btn.appendChild(b);
        }
        b.textContent = n > 99 ? "99+" : String(n);
      } else if (b) {
        b.remove();
      }
      if (btn.id === "headerChatBtn") {
        btn.setAttribute("aria-label", "1:1 채팅 열기" + (n > 0 ? " · 안 읽은 메시지 " + n + "개" : ""));
      }
    });
    // 헤더 내 계정 칩 · 마이페이지(계정 모달) 안 1:1 채팅 버튼에도 같은 숫자 배지 동기화
    var A = window.BletterAuth;
    if (A && typeof A.setChatUnread === "function") {
      try { A.setChatUnread(n); } catch (e) { /* noop */ }
    }
  }

  function refreshUnread() {
    var sb = client();
    var me = currentUser();
    var uid = me && me.id;
    if (!sb || !uid) { renderUnreadBadges(0); return Promise.resolve(0); }
    return sb.from("chat_rooms")
      .select("id,buyer_id,seller_id,buyer_unread,seller_unread")
      .or("buyer_id.eq." + uid + ",seller_id.eq." + uid)
      .then(function (res) {
        if (res && res.error) return 0;
        var total = 0;
        (res && res.data || []).forEach(function (r) {
          total += Number(r.buyer_id === uid ? r.buyer_unread : r.seller_unread) || 0;
        });
        renderUnreadBadges(total);
        return total;
      }).catch(function () { return 0; });
  }

  function refreshNotice() {
    if (drawerEl && !drawerEl.hidden && state.view === "rooms") renderRooms();
  }

  // 브레터를 열어 둔 동안 새 메시지가 오면: 토스트 + 안 읽음 배지 + (권한 허용 시) 브라우저 알림
  function showBrowserNotification(name, preview, roomId) {
    if (notifPermission() !== "granted") return;
    if (!document.hidden) return; // 화면을 보고 있으면 토스트·배지로 충분
    try {
      var n = new Notification(name + "님의 새 메시지", {
        body: preview,
        icon: "./icons/icon-192.png",
        badge: "./icons/favicon-32.png",
        tag: "bletter-chat-" + roomId
      });
      n.onclick = function () {
        try { window.focus(); n.close(); open({ roomId: roomId }); } catch (e) { /* noop */ }
      };
    } catch (e) { /* 모바일 등 Notification 생성 불가 환경은 토스트만 */ }
  }

  function handleIncoming(m) {
    if (!m) return;
    var me = currentUser();
    var uid = me && me.id;
    if (!uid) return;
    if (m.sender_id === uid) return; // 내가 보낸 메시지
    var threadOpen = (state.view === "thread" && state.room && state.room.id === m.room_id && drawerEl && !drawerEl.hidden);
    if (threadOpen) return; // 열려 있는 대화방은 subscribeRoom 이 바로 표시 + 읽음 처리
    if (drawerEl && !drawerEl.hidden && state.view === "rooms") loadRooms();
    refreshUnread();
    var preview = String(m.body || "").replace(/\s+/g, " ").trim();
    if (preview.length > 80) preview = preview.slice(0, 79) + "…";
    var senderId = m.sender_id;
    var known = state.profiles[senderId];
    function show(name) {
      toastOpenChat("새 메시지" + (name ? " · " + name : "") + ": " + preview, m.room_id);
      showBrowserNotification(name || "브레터", preview, m.room_id);
    }
    if (known && known.nickname) { show(known.nickname); return; }
    var sb2 = client();
    if (!sb2) { show(""); return; }
    sb2.from("public_profiles").select("id,nickname").eq("id", senderId).maybeSingle().then(function (res) {
      if (res && res.data) state.profiles[senderId] = res.data;
      show(res && res.data ? res.data.nickname : "");
    }).catch(function () { show(""); });
  }

  function startGlobalWatch() {
    if (!isEnabled()) return;
    resolveUser().then(function (u) {
      var uid = u && u.id;
      var sb = client();
      if (!sb || !uid || state.globalChannel) return;
      refreshUnread();
      try {
        // 필터 없이 chat_messages INSERT 구독 — RLS 로 내가 참여한 대화방의 메시지만 받습니다.
        state.globalChannel = sb.channel("bletter-chat-global-" + uid)
          .on("postgres_changes", { event: "INSERT", schema: "public", table: "chat_messages" }, function (payload) {
            handleIncoming(payload && payload.new);
          })
          .subscribe();
      } catch (e) { pushErr(e); state.globalChannel = null; }
    }).catch(function (e) { pushErr(e); });
  }

  function stopGlobalWatch() {
    var sb = client();
    if (sb && state.globalChannel) {
      try { sb.removeChannel(state.globalChannel); } catch (e) { /* noop */ }
    }
    state.globalChannel = null;
    renderUnreadBadges(0);
  }

  // 전 페이지 헤더 우측(내 계정 버튼 바로 왼쪽)에 미니멀한 1:1 채팅 버튼을 붙입니다.
  function mountHeaderChatBtn() {
    if ($("#headerChatBtn")) return;
    var nav = $(".header-nav");
    if (!nav) return;
    var btn = document.createElement("button");
    btn.type = "button";
    btn.id = "headerChatBtn";
    btn.className = "header-chat-btn";
    btn.setAttribute("aria-label", "1:1 채팅 열기");
    btn.setAttribute("title", "1:1 채팅");
    btn.innerHTML = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M21 15a2 2 0 0 1-2 2H8l-5 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>';
    btn.addEventListener("click", function () { open(); });
    var chip = $("#authChip");
    if (chip && chip.parentNode === nav) nav.insertBefore(btn, chip);
    else nav.appendChild(btn);
  }

  function bootAuthWatch() {
    mountHeaderChatBtn();
    document.addEventListener("bletter-auth", function (e) {
      var d = (e && e.detail) || {};
      if (d.loggedIn) setTimeout(startGlobalWatch, 0);
      else stopGlobalWatch();
    });
    var A = window.BletterAuth;
    if (A && A.isLoggedIn && A.isLoggedIn()) setTimeout(startGlobalWatch, 0);
    // 정적 페이지에서 auth.js 세션 준비가 늦게 끝나는 경우를 대비해 몇 번 더 확인 (startGlobalWatch 는 중복 실행 안 됨)
    [400, 1200, 2500].forEach(function (ms) {
      setTimeout(function () {
        var B = window.BletterAuth;
        if (B && B.isLoggedIn && B.isLoggedIn()) startGlobalWatch();
      }, ms);
    });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", bootAuthWatch);
  else bootAuthWatch();

  // 다른 탭/앱에서 읽거나 새 메시지가 쌓인 상태를 탭에 돌아올 때 다시 반영
  document.addEventListener("visibilitychange", function () {
    if (!document.hidden && state.globalChannel) refreshUnread();
  });
  window.addEventListener("focus", function () {
    if (state.globalChannel) refreshUnread();
  });

  function ensureDrawer() {
    if (drawerEl) return;
    backdropEl = document.createElement("div");
    backdropEl.id = "chatBackdrop";
    backdropEl.className = "chat-backdrop";
    backdropEl.hidden = true;
    backdropEl.addEventListener("click", close);

    drawerEl = document.createElement("aside");
    drawerEl.id = "chatDrawer";
    drawerEl.className = "chat-drawer";
    drawerEl.setAttribute("role", "dialog");
    drawerEl.setAttribute("aria-modal", "true");
    drawerEl.setAttribute("aria-labelledby", "chatDrawerTitle");
    drawerEl.hidden = true;
    drawerEl.innerHTML =
      '<header class="chat-drawer-head">' +
        '<div class="chat-drawer-heading">' +
          '<p class="chat-eyebrow">BLETTER DM</p>' +
          '<h2 class="chat-title" id="chatDrawerTitle">1:1 채팅</h2>' +
        '</div>' +
        '<div class="chat-head-actions">' +
          '<button type="button" class="chat-icon-btn" id="chatBellBtn" aria-label="새 메시지 알림 받기" title="새 메시지 알림 받기">' +
            '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.7 21a2 2 0 0 1-3.4 0"/></svg>' +
          '</button>' +
          '<button type="button" class="chat-icon-btn" id="chatCloseBtn" aria-label="채팅 닫기">×</button>' +
        '</div>' +
      '</header>' +
      '<div class="chat-drawer-body" id="chatDrawerBody"></div>';
    document.body.appendChild(backdropEl);
    document.body.appendChild(drawerEl);

    $("#chatCloseBtn", drawerEl).addEventListener("click", close);
    $("#chatBellBtn", drawerEl).addEventListener("click", function () { enablePush(); });
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && drawerEl && !drawerEl.hidden) close();
    });
  }

  function openDrawerShell() {
    ensureDrawer();
    backdropEl.hidden = false;
    drawerEl.hidden = false;
    document.body.classList.add("chat-open");
  }

  function close() {
    if (!drawerEl || drawerEl.hidden) return;
    unsubscribeRoom();
    drawerEl.hidden = true;
    backdropEl.hidden = true;
    document.body.classList.remove("chat-open");
    state.view = "rooms";
    state.room = null;
    state.peer = null;
    state.rendered = {};
  }

  /* ------------------------------------------------------------- room list */
  function notifNotice() {
    if (!isEnabled()) return { ready: false, text: "새 메시지 알림은 오픈 준비 중이에요.", btn: "", showBtn: false };
    var perm = notifPermission();
    if (perm === "unsupported") {
      return { ready: false, text: "이 브라우저는 알림을 지원하지 않아요. 안 읽은 메시지는 1:1 채팅 버튼 배지로 알려 드려요.", btn: "", showBtn: false };
    }
    if (perm === "granted") {
      return { ready: true, text: "새 메시지가 오면 알림으로 알려 드려요.", btn: "알림 켜짐 ✓", showBtn: true };
    }
    if (perm === "denied") {
      return { ready: false, text: "브라우저 알림이 꺼져 있어요. 주소창 옆 자물쇠 → 알림 허용에서 켤 수 있어요.", btn: "다시 확인", showBtn: true };
    }
    return { ready: false, text: "새 메시지가 오면 알림으로 알려 드려요. (사이트를 열어 둔 동안)", btn: "알림 켜기", showBtn: true };
  }

  /* ------------------------------------------- 채팅 탭: 라운지 | 협업 제안 */
  var ROOM_TABS = [
    { key: "lounge", label: "라운지" },
    { key: "brand_proposal", label: "협업 제안" }
  ];
  function roomBucket(r) {
    return r && r.room_type === "brand_proposal" ? "brand_proposal" : "lounge";
  }
  function roomUnread(r) {
    var uid = currentUser() && currentUser().id;
    return Number(r.buyer_id === uid ? r.buyer_unread : r.seller_unread) || 0;
  }
  function roomsOfTab(tab) {
    return state.rooms.filter(function (r) { return roomBucket(r) === tab; });
  }
  function unreadOfTab(tab) {
    var total = 0;
    roomsOfTab(tab).forEach(function (r) { total += roomUnread(r); });
    return total;
  }

  function renderRooms() {
    var body = $("#chatDrawerBody");
    if (!body) return;
    var notice = notifNotice();
    var tab = state.tab === "brand_proposal" ? "brand_proposal" : "lounge";
    state.tab = tab;
    var list = roomsOfTab(tab);
    var tabsHtml =
      '<div class="chat-tabs" role="tablist" aria-label="1:1 채팅 분류">' +
        ROOM_TABS.map(function (t) {
          var on = t.key === tab;
          var n = unreadOfTab(t.key);
          return '<button type="button" class="chat-tab' + (on ? " is-active" : "") + '" role="tab" id="chatTab_' + t.key + '" data-chat-tab="' + t.key + '" aria-selected="' + (on ? "true" : "false") + '" aria-label="' + esc(t.label + (n > 0 ? " · 안 읽은 메시지 " + n + "개" : "")) + '">' +
            '<span class="chat-tab-label">' + esc(t.label) + '</span>' +
            '<span class="chat-tab-badge" data-chat-tab-badge="' + t.key + '"' + (n > 0 ? "" : " hidden") + ' aria-hidden="true">' + esc(n > 99 ? "99+" : String(n || 0)) + '</span>' +
          '</button>';
        }).join("") +
      '</div>';
    var listHtml;
    if (state.loading) {
      listHtml = '<p class="chat-empty">대화 목록을 불러오는 중…</p>';
    } else if (list.length) {
      listHtml = list.map(roomItemHTML).join("");
    } else if (tab === "brand_proposal") {
      listHtml =
        '<div class="chat-empty-box chat-empty-brand"><span class="chat-empty-mark" aria-hidden="true">B</span>' +
          '<strong>아직 받은 브랜드 협업 제안이 없어요</strong>' +
          '<p>계정 설정에서 \'브랜드 협업 제안 받기\'를 켜 두면 제안이 여기로 따로 도착해요.</p>' +
          '<button type="button" class="chat-mini-btn chat-brand-settings-btn" id="chatBrandSettingsBtn">계정 설정에서 켜기</button>' +
        '</div>';
    } else {
      listHtml =
        '<div class="chat-empty-box"><span class="chat-empty-mark" aria-hidden="true">B</span>' +
          '<strong>아직 대화가 없어요</strong>' +
          '<p>라운지 글 상세의 <b>1:1 채팅</b> 버튼을 누르면<br>작성자와 바로 대화를 시작할 수 있어요.</p></div>';
    }
    body.innerHTML =
      '<div class="chat-view chat-view-rooms">' +
        '<div class="chat-notice' + (notice.ready ? " is-ready" : "") + '" id="chatPushNotice">' +
          '<span>' + esc(notice.text) + '</span>' +
          (notice.showBtn ? '<button type="button" class="chat-mini-btn" id="chatPushBtn">' + esc(notice.btn) + '</button>' : "") +
        '</div>' +
        tabsHtml +
        '<div class="chat-rooms" id="chatRoomList" role="tabpanel" aria-labelledby="chatTab_' + tab + '">' +
          listHtml +
        '</div>' +
      '</div>';
    var pushBtn = $("#chatPushBtn", body);
    if (pushBtn) pushBtn.addEventListener("click", function () { enablePush(); });
    $$("[data-chat-tab]", body).forEach(function (btn) {
      btn.addEventListener("click", function () {
        var next = btn.getAttribute("data-chat-tab");
        if (next === state.tab) return;
        state.tab = next === "brand_proposal" ? "brand_proposal" : "lounge";
        renderRooms();
      });
    });
    var brandBtn = $("#chatBrandSettingsBtn", body);
    if (brandBtn) {
      brandBtn.addEventListener("click", function () {
        var A = window.BletterAuth;
        if (!A || typeof A.openAccountModal !== "function") { toast("계정 설정을 열지 못했어요. 잠시 후 다시 시도해 주세요."); return; }
        close();
        setTimeout(function () { A.openAccountModal({ brand: true }); }, 0);
      });
    }
    $$("[data-room-id]", body).forEach(function (btn) {
      btn.addEventListener("click", function () {
        var id = btn.getAttribute("data-room-id");
        var room = state.rooms.filter(function (r) { return r.id === id; })[0];
        if (room) openThread(room);
      });
    });
  }

  function roomItemHTML(r) {
    var uid = currentUser() && currentUser().id;
    var otherId = r.buyer_id === uid ? r.seller_id : r.buyer_id;
    var prof = state.profiles[otherId] || {};
    var nick = prof.nickname || "크리에이터";
    var post = state.posts[r.post_id] || null;
    var unread = r.buyer_id === uid ? Number(r.buyer_unread || 0) : Number(r.seller_unread || 0);
    var when = r.last_message_at || r.created_at;
    return (
      '<button type="button" class="chat-room-item" data-room-id="' + esc(r.id) + '">' +
        '<span class="chat-avatar" aria-hidden="true">' + esc(String(nick).charAt(0) || "B") + '</span>' +
        '<span class="chat-room-text">' +
          '<span class="chat-room-top">' +
            '<strong class="chat-room-name">' + esc(nick) + '</strong>' +
            '<small class="chat-room-time">' + esc(timeAgo(when)) + '</small>' +
          '</span>' +
          (post ? '<span class="chat-room-post">' + esc(post.title || "라운지 글") + '</span>' : "") +
          '<span class="chat-room-last">' + esc(r.last_message || "새 대화를 시작해 보세요.") + '</span>' +
        '</span>' +
        (unread > 0 ? '<span class="chat-unread">' + esc(unread > 99 ? "99+" : unread) + '</span>' : "") +
      '</button>'
    );
  }

  function loadRooms() {
    var sb = client();
    var uid = currentUser() && currentUser().id;
    if (!sb || !uid) return Promise.resolve();
    state.loading = true;
    renderRooms();
    return sb.from("chat_rooms")
      .select("id,post_id,room_type,buyer_id,seller_id,last_message,last_message_at,buyer_unread,seller_unread,created_at")
      .or("buyer_id.eq." + uid + ",seller_id.eq." + uid)
      .order("last_message_at", { ascending: false, nullsFirst: false })
      .limit(ROOM_LIMIT)
      .then(function (res) {
        state.loading = false;
        if (res.error) { pushErr(res.error); state.rooms = []; renderRooms(); return; }
        state.rooms = res.data || [];
        (function () {
          var total = 0;
          state.rooms.forEach(function (r) { total += Number(r.buyer_id === uid ? r.buyer_unread : r.seller_unread) || 0; });
          renderUnreadBadges(total);
        })();
        var otherIds = {};
        var postIds = {};
        state.rooms.forEach(function (r) {
          otherIds[r.buyer_id === uid ? r.seller_id : r.buyer_id] = true;
          if (r.post_id) postIds[r.post_id] = true;
        });
        var p1 = Object.keys(otherIds).length
          ? sb.from("public_profiles").select("id,nickname,avatar_url").in("id", Object.keys(otherIds)).then(function (r2) {
              if (!r2.error) (r2.data || []).forEach(function (p) { state.profiles[p.id] = p; });
            }).catch(pushErr)
          : Promise.resolve();
        var p2 = Object.keys(postIds).length
          ? sb.from("lounge_posts").select("id,title,category").in("id", Object.keys(postIds)).then(function (r3) {
              if (!r3.error) (r3.data || []).forEach(function (p) { state.posts[p.id] = p; });
            }).catch(pushErr)
          : Promise.resolve();
        return Promise.all([p1, p2]).then(function () { renderRooms(); });
      })
      .catch(function (e) { state.loading = false; pushErr(e); state.rooms = []; renderRooms(); });
  }

  /* ---------------------------------------------------------------- thread */
  function otherProfileOf(room) {
    var uid = currentUser() && currentUser().id;
    var otherId = room.buyer_id === uid ? room.seller_id : room.buyer_id;
    return state.profiles[otherId] || { id: otherId, nickname: "크리에이터" };
  }

  function renderThread() {
    var body = $("#chatDrawerBody");
    if (!body || !state.room) return;
    var room = state.room;
    var prof = state.peer || otherProfileOf(room);
    var post = state.posts[room.post_id] || null;
    var isBrand = roomBucket(room) === "brand_proposal";
    body.innerHTML =
      '<div class="chat-view chat-view-thread">' +
        '<div class="chat-thread-head">' +
          '<button type="button" class="chat-back-btn" id="chatBackBtn" aria-label="대화 목록으로">←</button>' +
          '<span class="chat-avatar" aria-hidden="true">' + esc(String(prof.nickname || "B").charAt(0)) + '</span>' +
          '<div class="chat-thread-who">' +
            '<strong>' + esc(prof.nickname || "크리에이터") + '</strong>' +
            (post ? '<small>' + esc(post.title || "") + '</small>' : '<small>' + (isBrand ? "브랜드 협업 제안" : "1:1 채팅") + '</small>') +
          '</div>' +
        '</div>' +
        '<div class="chat-messages" id="chatMessages" aria-live="polite"></div>' +
        '<form class="chat-composer" id="chatComposer">' +
          '<textarea id="chatInput" rows="1" maxlength="2000" placeholder="메시지를 입력해 주세요" aria-label="메시지 입력"></textarea>' +
          '<button type="submit" class="chat-send-btn" id="chatSendBtn">보내기</button>' +
        '</form>' +
      '</div>';
    $("#chatBackBtn", body).addEventListener("click", function () {
      unsubscribeRoom();
      state.tab = roomBucket(room);
      state.view = "rooms";
      state.room = null;
      renderRooms();
      loadRooms();
    });
    var form = $("#chatComposer", body);
    var input = $("#chatInput", body);
    if (input) {
      input.addEventListener("input", function () {
        input.style.height = "auto";
        input.style.height = Math.min(input.scrollHeight, 96) + "px";
      });
      input.addEventListener("keydown", function (e) {
        if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); sendMessage(); }
      });
    }
    if (form) form.addEventListener("submit", function (e) { e.preventDefault(); sendMessage(); });
    renderMessages();
  }

  function renderMessages() {
    var box = $("#chatMessages");
    if (!box) return;
    var uid = currentUser() && currentUser().id;
    if (!state.messages.length) {
      box.innerHTML = '<div class="chat-thread-empty"><strong>첫 메시지를 보내 보세요</strong><p>대화 내용은 두 참여자만 볼 수 있어요.</p></div>';
      return;
    }
    var html = "";
    var lastDay = "";
    state.messages.forEach(function (m) {
      var day = fmtDay(m.created_at);
      if (day && day !== lastDay) { html += '<div class="chat-day"><span>' + esc(day) + '</span></div>'; lastDay = day; }
      var mine = m.sender_id === uid;
      html +=
        '<div class="chat-msg' + (mine ? " is-mine" : "") + '" data-msg-id="' + esc(m.id) + '">' +
          '<div class="chat-bubble">' + esc(m.body).replace(/\n/g, "<br>") + '</div>' +
          '<time class="chat-msg-time">' + esc(fmtTime(m.created_at)) + '</time>' +
        '</div>';
    });
    box.innerHTML = html;
    box.scrollTop = box.scrollHeight;
  }

  function appendMessage(m) {
    if (!m) return;
    var key = String(m.id != null ? m.id : (m.created_at + "|" + m.sender_id + "|" + m.body));
    if (state.rendered[key]) return;
    state.rendered[key] = true;
    state.messages.push(m);
    state.messages.sort(function (a, b) { return new Date(a.created_at) - new Date(b.created_at); });
    renderMessages();
  }

  function openThread(room) {
    if (!room) return;
    var sb = client();
    var uid = currentUser() && currentUser().id;
    if (!sb || !uid) return;
    openDrawerShell();
    state.view = "thread";
    state.tab = roomBucket(room);
    state.room = room;
    state.messages = [];
    state.rendered = {};
    state.peer = otherProfileOf(room);
    var otherId = state.peer.id;
    if (!state.profiles[otherId] && otherId) {
      sb.from("public_profiles").select("id,nickname,avatar_url").eq("id", otherId).maybeSingle().then(function (res) {
        if (res && res.data) {
          state.peer = res.data;
          state.profiles[otherId] = res.data;
          if (state.room && state.room.id === room.id && state.view === "thread") renderThread();
        }
      }).catch(function () {});
    }
    renderThread();
    loadMessages(room.id);
    subscribeRoom(room.id);
  }

  function loadMessages(roomId) {
    var sb = client();
    if (!sb) return Promise.resolve();
    return sb.from("chat_messages")
      .select("id,room_id,sender_id,body,read_at,created_at")
      .eq("room_id", roomId)
      .order("created_at", { ascending: true })
      .limit(MSG_LIMIT)
      .then(function (res) {
        if (res.error) { pushErr(res.error); return; }
        state.messages = [];
        state.rendered = {};
        (res.data || []).forEach(function (m) {
          state.rendered[String(m.id)] = true;
          state.messages.push(m);
        });
        renderMessages();
        markRead(roomId);
      }).catch(pushErr);
  }

  function markRead(roomId) {
    var sb = client();
    var uid = currentUser() && currentUser().id;
    var room = state.room;
    if (!sb || !uid || !room) return;
    var patch = room.buyer_id === uid ? { buyer_unread: 0 } : { seller_unread: 0 };
    sb.from("chat_rooms").update(patch).eq("id", roomId).then(function (res) {
      if (res && res.error) return;
      if (state.room && state.room.id === roomId) {
        if (room.buyer_id === uid) room.buyer_unread = 0; else room.seller_unread = 0;
      }
      state.rooms.forEach(function (r) {
        if (r.id !== roomId) return;
        if (r.buyer_id === uid) r.buyer_unread = 0; else r.seller_unread = 0;
      });
      refreshUnread();
    }).catch(function () {});
  }

  function unsubscribeRoom() {
    var sb = client();
    if (sb && state.channel) {
      try { sb.removeChannel(state.channel); } catch (e) { /* noop */ }
    }
    state.channel = null;
  }

  function subscribeRoom(roomId) {
    var sb = client();
    if (!sb) return;
    unsubscribeRoom();
    try {
      state.channel = sb.channel("bletter-chat-" + roomId + "-" + Date.now())
        .on("postgres_changes", { event: "INSERT", schema: "public", table: "chat_messages", filter: "room_id=eq." + roomId }, function (payload) {
          if (payload && payload.new) { appendMessage(payload.new); markRead(roomId); }
        })
        .subscribe();
    } catch (e) { pushErr(e); }
  }

  function sendMessage() {
    var sb = client();
    var uid = currentUser() && currentUser().id;
    var room = state.room;
    var input = $("#chatInput");
    var btn = $("#chatSendBtn");
    if (!sb || !uid || !room || !input) return;
    var text = (input.value || "").trim();
    if (!text) return;
    input.value = "";
    input.style.height = "auto";
    if (btn) btn.disabled = true;
    sb.from("chat_messages").insert({ room_id: room.id, sender_id: uid, body: text }).select("id,room_id,sender_id,body,read_at,created_at").single()
      .then(function (res) {
        if (btn) btn.disabled = false;
        if (res.error) { pushErr(res.error); toast("메시지를 보내지 못했어요. 잠시 후 다시 시도해 주세요."); input.value = text; return; }
        appendMessage(res.data);
        return sb.from("chat_rooms").update({ last_message: text.slice(0, 120), last_message_at: new Date().toISOString() }).eq("id", room.id);
      }).catch(function (e) {
        if (btn) btn.disabled = false;
        pushErr(e);
        toast("메시지를 보내지 못했어요. 인터넷 연결을 확인해 주세요.");
        input.value = text;
      });
  }

  /* ------------------------------------------------------- room resolution */
  function getOrCreateRoom(post, method) {
    var sb = client();
    var uid = currentUser() && currentUser().id;
    if (!sb || !uid) return Promise.reject(new Error("not_authenticated"));
    if (post.author_id === uid) return Promise.reject(new Error("own_post"));
    return sb.from("chat_rooms")
      .select("id,post_id,room_type,buyer_id,seller_id,last_message,last_message_at,buyer_unread,seller_unread,created_at")
      .eq("post_id", post.id).eq("buyer_id", uid).eq("seller_id", post.author_id)
      .maybeSingle()
      .then(function (res) {
        if (res.error) throw res.error;
        if (res.data) return res.data;
        return sb.from("chat_rooms")
          .insert({ post_id: post.id, room_type: "lounge", buyer_id: uid, seller_id: post.author_id, contact_method: "chat" })
          .select("id,post_id,room_type,buyer_id,seller_id,last_message,last_message_at,buyer_unread,seller_unread,created_at")
          .single()
          .then(function (ins) {
            if (!ins.error) return ins.data;
            // 동시에 두 번 눌러 unique 충돌(23505)이 나면 기존 방을 다시 읽어요.
            return sb.from("chat_rooms")
              .select("id,post_id,room_type,buyer_id,seller_id,last_message,last_message_at,buyer_unread,seller_unread,created_at")
              .eq("post_id", post.id).eq("buyer_id", uid).eq("seller_id", post.author_id)
              .maybeSingle()
              .then(function (r2) { if (r2.error) throw r2.error; return r2.data; });
          });
      });
  }

  function openForPost(post) {
    if (!post) return;
    if (!isEnabled()) { notifySoon(); return; }
    if (!requireLogin("1:1 채팅은 로그인 후에 이용할 수 있어요.")) return;
    resolveUser().then(function (u) {
      if (!u) return;
      if (post.author_id === u.id) { toast("내 글에는 1:1 채팅을 열 수 없어요."); return; }
      if (!state.posts[post.id]) state.posts[post.id] = { id: post.id, title: post.title, category: post.category };
      getOrCreateRoom(post, "chat").then(function (room) {
        if (!room) return;
        state.rooms.unshift(room);
        openThread(room);
      }).catch(function (e) {
        pushErr(e);
        var m = String((e && e.message) || e || "");
        if (/not_authenticated|jwt/i.test(m)) toast("로그인이 만료됐어요. 다시 로그인해 주세요.");
        else if (/own_post/) toast("내 글에는 1:1 채팅을 열 수 없어요.");
        else if (e && (e.code === "42P01" || e.code === "PGRST205")) toast("채팅 저장소가 아직 준비되지 않았어요. (schema.sql 적용 필요)");
        else toast("채팅방을 열지 못했어요. 잠시 후 다시 시도해 주세요.");
      });
    });
  }

  function open(opts) {
    if (!isEnabled()) { notifySoon(); return; }
    if (!requireLogin("1:1 채팅은 로그인 후에 이용할 수 있어요.")) return;
    var roomId = opts && opts.roomId ? String(opts.roomId) : "";
    resolveUser().then(function (u) {
      if (!u) return;
      openDrawerShell();
      if (roomId) { openRoomById(roomId); return; }
      state.view = "rooms";
      state.room = null;
      renderRooms();
      loadRooms();
    });
  }

  function openRoomById(roomId) {
    var sb = client();
    var uid = currentUser() && currentUser().id;
    if (!sb || !uid || !roomId) return;
    sb.from("chat_rooms")
      .select("id,post_id,room_type,buyer_id,seller_id,last_message,last_message_at,buyer_unread,seller_unread,created_at")
      .eq("id", roomId).maybeSingle()
      .then(function (res) {
        if (res.error) { pushErr(res.error); toast("채팅방을 불러오지 못했어요."); return; }
        if (!res.data) { toast("채팅방을 찾을 수 없어요."); return; }
        var room = res.data;
        if (room.buyer_id !== uid && room.seller_id !== uid) { toast("이 대화에 참여할 수 없어요."); return; }
        var otherId = room.buyer_id === uid ? room.seller_id : room.buyer_id;
        var p1 = sb.from("public_profiles").select("id,nickname,avatar_url").eq("id", otherId).maybeSingle().then(function (r2) {
          if (r2 && r2.data) { state.peer = r2.data; state.profiles[otherId] = r2.data; }
        }).catch(function () {});
        var p2 = room.post_id
          ? sb.from("lounge_posts").select("id,title,category").eq("id", room.post_id).maybeSingle().then(function (r3) {
              if (r3 && r3.data) state.posts[room.post_id] = r3.data;
            }).catch(function () {})
          : Promise.resolve();
        Promise.all([p1, p2]).then(function () { openDrawerShell(); openThread(room); });
      }).catch(function (e) { pushErr(e); toast("채팅방을 불러오지 못했어요."); });
  }

  /* ------------------------------------------------------------ web push */
  function urlBase64ToUint8Array(base64String) {
    var padding = "=".repeat((4 - (base64String.length % 4)) % 4);
    var base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
    var rawData = atob(base64);
    var outputArray = new Uint8Array(rawData.length);
    for (var i = 0; i < rawData.length; i++) outputArray[i] = rawData.charCodeAt(i);
    return outputArray;
  }

  function enablePush() {
    if (!isEnabled()) { notifySoon(); return; }
    if (!requireLogin("알림을 받으려면 로그인이 필요해요.")) return;
    if (!notifSupported()) {
      toast("이 브라우저는 알림을 지원하지 않아요.");
      return;
    }
    if (notifPermission() === "denied") {
      toast("브라우저 설정에서 알림을 허용하면 새 메시지를 알려 드려요. (주소창 옆 자물쇠 → 알림 허용)");
      return;
    }
    var ask = notifPermission() === "granted" ? Promise.resolve("granted") : Notification.requestPermission();
    ask.then(function (perm) {
      refreshNotice();
      if (perm !== "granted") { toast("알림 권한을 허용해야 새 메시지 알림을 받을 수 있어요."); return null; }
      // VAPID 키·PushManager 가 없어도 브레터를 열어 둔 동안에는 브라우저 Notification 으로 바로 알려 줍니다.
      if (!pushSupported()) {
        toast("새 메시지 알림을 켰어요. 사이트를 열어 둔 동안 새 메시지가 오면 브라우저 알림으로 알려 드려요.");
        return null;
      }
      var sb = client();
      var uidPromise = resolveUser().then(function (u) { return u && u.id; });
      return navigator.serviceWorker.ready.then(function (reg) {
        return reg.pushManager.getSubscription().then(function (sub) {
          if (sub) return sub;
          return reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(CFG.vapidPublicKey) });
        });
      }).then(function (sub) {
        if (!sub) return null;
        return Promise.all([uidPromise, Promise.resolve(sub.toJSON())]).then(function (vals) {
          var uid = vals[0], json = vals[1];
          if (!uid || !sb) return null;
          return sb.from("push_subscriptions").upsert({
            user_id: uid,
            endpoint: json.endpoint,
            p256dh: json.keys && json.keys.p256dh,
            auth: json.keys && json.keys.auth,
            user_agent: navigator.userAgent
          }, { onConflict: "endpoint" }).then(function (res) {
            if (res.error) { pushErr(res.error); toast("알림 설정을 저장하지 못했어요."); return; }
            toast("새 메시지 알림을 켰어요. 새 메시지가 오면 알림으로 알려 드려요.");
          });
        });
      });
    }).catch(function (e) { pushErr(e); toast("알림 설정에 실패했어요. 잠시 후 다시 시도해 주세요."); });
  }

  /* ------------------------------------------------------- service worker */
  function onSwMessage(e) {
    var d = e.data || {};
    if (d.type === "OPEN_CHAT" && d.roomId) open({ roomId: d.roomId });
  }
  if ("serviceWorker" in navigator) {
    try { navigator.serviceWorker.addEventListener("message", onSwMessage); } catch (e) { /* noop */ }
  }

  /* -------------------------------------------------------------- query */
  function chatRoomIdFromUrl() {
    try {
      var q = new URLSearchParams(location.search).get("chat");
      if (q) return q;
      var m = /(?:^|[#&])chat=([^&]+)/.exec(location.hash || "");
      if (m) return decodeURIComponent(m[1]);
    } catch (e) { /* noop */ }
    return "";
  }

  function init() {
    var roomId = chatRoomIdFromUrl();
    if (!roomId) return;
    state.pendingRoomId = roomId;
    if (!isEnabled()) return;
    // 로그인 상태가 준비되면 해당 채팅방을 자동으로 엽니다.
    function tryOpen() {
      if (!state.pendingRoomId) return;
      if (!window.BletterAuth || !window.BletterAuth.isLoggedIn()) return;
      var id = state.pendingRoomId;
      state.pendingRoomId = null;
      open({ roomId: id });
    }
    document.addEventListener("bletter-auth", function () { setTimeout(tryOpen, 0); });
    setTimeout(tryOpen, 400);
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();

  /* ---------------------------------------------------------------- public */
  window.BletterChat = {
    isEnabled: isEnabled,
    open: open,
    openForPost: openForPost,
    openRoom: function (roomId) { open({ roomId: roomId }); },
    close: close,
    enablePush: enablePush,
    notifySoon: notifySoon,
    refreshUnread: refreshUnread,
    SOON_MSG: SOON_MSG,
    openDrawer: open
  };

  // 외부(예: 상세 모달)에서 직접 토스트를 띄울 때 쓰는 자리
  window.BletterChat.toast = toast;
})();
