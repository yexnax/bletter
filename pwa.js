/* =========================================================
   브레터 (Bletter) PWA 헬퍼 — 서비스 워커 등록 + 앱 설치 버튼
   - 모든 페이지에서 sw.js 등록
   - index.html의 `#pwaInstall` (앱 설치 필) 이 있으면 설치 흐름 처리
     · Chromium/Android: beforeinstallprompt → 네이티브 설치 창
     · iOS Safari: "Safari 공유 버튼 → 홈 화면에 추가" 1줄 안내
     · 그 외 브라우저: 브라우저 메뉴에서 앱 설치/홈 화면에 추가 안내
   ========================================================= */
(function () {
  "use strict";

  /* ---------------------------------------------- Service Worker --- */
  if ("serviceWorker" in navigator) {
    window.addEventListener("load", function () {
      navigator.serviceWorker.register("./sw.js", { scope: "./", updateViaCache: "none" })
        .catch(function () { /* 등록 실패해도 사이트 이용에는 영향 없음 */ });
    });
  }

  /* ------------------------------------------------ install button --- */
  var wrap = document.getElementById("pwaInstallWrap");
  if (!wrap) return;

  var installBtn = document.getElementById("pwaInstall");
  var dismissBtn = document.getElementById("pwaInstallDismiss");
  var guide = document.getElementById("pwaGuide");
  var deferredPrompt = null;
  var DISMISS_KEY = "bletter-pwa-install-dismissed";

  function isStandalone() {
    return (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches) ||
      window.navigator.standalone === true;
  }

  function isIOS() {
    var ua = navigator.userAgent || "";
    if (/iphone|ipad|ipod/i.test(ua)) return true;
    // iPadOS 13+ (데스크톱 UA + 터치)
    return navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1;
  }

  function isAndroid() {
    return /android/i.test(navigator.userAgent || "");
  }

  function readDismissed() {
    try { return localStorage.getItem(DISMISS_KEY) === "1"; } catch (e) { return false; }
  }
  function writeDismissed() {
    try { localStorage.setItem(DISMISS_KEY, "1"); } catch (e) { /* noop */ }
  }

  function hide() {
    wrap.hidden = true;
    hideGuide();
  }

  function guideText() {
    if (isIOS()) return "Safari 공유 버튼 → 홈 화면에 추가";
    if (isAndroid()) return "브라우저 메뉴(⋮) → 앱 설치 / 홈 화면에 추가";
    return "주소창 오른쪽 설치 아이콘 또는 브라우저 메뉴 → 앱 설치";
  }

  function showGuide(text) {
    if (!guide) return;
    guide.textContent = text || guideText();
    guide.hidden = false;
  }

  function hideGuide() {
    if (guide) guide.hidden = true;
  }

  function sync() {
    if (isStandalone() || readDismissed()) hide();
    else wrap.hidden = false;
  }

  window.addEventListener("beforeinstallprompt", function (e) {
    e.preventDefault();
    deferredPrompt = e;
    if (!readDismissed() && !isStandalone()) wrap.hidden = false;
  });

  window.addEventListener("appinstalled", function () {
    deferredPrompt = null;
    writeDismissed();
    hide();
  });

  if (installBtn) {
    installBtn.addEventListener("click", function () {
      hideGuide();
      if (deferredPrompt) {
        var p = deferredPrompt;
        deferredPrompt = null;
        p.prompt();
        if (p.userChoice && p.userChoice.then) {
          p.userChoice.then(function (choice) {
            if (choice && choice.outcome === "accepted") {
              writeDismissed();
              hide();
            } else {
              // 사용자가 설치 창을 닫음 → 버튼 숨김
              writeDismissed();
              hide();
            }
          }).catch(function () { /* noop */ });
        }
        return;
      }
      // 네이티브 설치 창이 없는 브라우저 → 1줄 안내 토글
      if (guide && !guide.hidden) { hideGuide(); return; }
      showGuide();
    });
  }

  if (dismissBtn) {
    dismissBtn.addEventListener("click", function (e) {
      e.stopPropagation();
      writeDismissed();
      hide();
    });
  }

  document.addEventListener("click", function (e) {
    if (!guide || guide.hidden) return;
    if (guide.contains(e.target) || (installBtn && installBtn.contains(e.target))) return;
    hideGuide();
  });
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape") hideGuide();
  });

  // 같은 세션에서 이미 설치(appinstalled)된 상태면 숨김
  if (window.matchMedia) {
    var mq = window.matchMedia("(display-mode: standalone)");
    if (mq.addEventListener) mq.addEventListener("change", sync);
  }

  sync();
})();
