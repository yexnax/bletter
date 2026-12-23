/* =========================================================
   브레터 (Bletter) Service Worker — 0원 PWA
   - 버전이 바뀌면 아래 VERSION만 올리면 이전 캐시가 activate에서 정리됩니다.
   - HTML·캠페인 JSON      → Network-first (항상 최신 캠페인/배포 반영)
   - CSS·JS·manifest·아이콘 → Stale-while-revalidate (즉시 표시 + 백그라운드 갱신)
   - 교차 출처(외부 썸네일·CDN·API) 요청은 절대 가로채지 않습니다.
   ========================================================= */
"use strict";

var VERSION = "bletter-v11";
var SHELL_CACHE = VERSION + "-shell";
var PAGE_CACHE = VERSION + "-pages";
var DATA_CACHE = VERSION + "-data";
var ASSET_CACHE = VERSION + "-assets";

var PRECACHE = [
  "./",
  "./index.html",
  "./about.html",
  "./guide.html",
  "./lounge.html",
  "./privacy.html",
  "./terms.html",
  "./manifest.json",
  "./style.css",
  "./config.js",
  "./auth.js",
  "./lounge.js",
  "./app.js",
  "./pwa.js",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/icon-maskable-512.png",
  "./icons/apple-touch-icon.png",
  "./icons/favicon-32.png",
  "./icons/bletter-icon.svg"
];

var OFFLINE_HTML =
  '<!doctype html><html lang="ko"><head><meta charset="utf-8">' +
  '<meta name="viewport" content="width=device-width,initial-scale=1">' +
  "<title>오프라인 — 브레터</title>" +
  '<style>body{margin:0;min-height:100vh;display:grid;place-items:center;font-family:-apple-system,"Malgun Gothic",sans-serif;background:#FAFAFA;color:#18181B;text-align:center;padding:24px}' +
  "strong{font-size:18px;display:block;margin-bottom:8px}p{color:#71717A;font-size:13.5px;margin:0}</style></head>" +
  '<body><div><strong>오프라인 상태예요</strong><p>연결되면 새로고침해서 최신 캠페인을 확인해 주세요.</p></div></body></html>';

/* ---------------------------------------------------------- install --- */
self.addEventListener("install", function (event) {
  event.waitUntil(
    caches.open(ASSET_CACHE).then(function (cache) {
      // 개별 요청으로 캐시 — 한 파일이 실패해도 설치는 계속 진행
      return Promise.all(
        PRECACHE.map(function (url) {
          var req = new Request(url, { cache: "reload" });
          return fetch(req)
            .then(function (res) {
              if (res && res.ok) return cache.put(url, res);
            })
            .catch(function () { /* 네트워크 실패 시 다음 온라인에 채워짐 */ });
        })
      );
    }).then(function () {
      return self.skipWaiting();
    })
  );
});

/* --------------------------------------------------------- activate --- */
self.addEventListener("activate", function (event) {
  var keep = [SHELL_CACHE, PAGE_CACHE, DATA_CACHE, ASSET_CACHE];
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(
        keys
          .filter(function (k) { return k.indexOf("bletter-") === 0 && keep.indexOf(k) === -1; })
          .map(function (k) { return caches.delete(k); })
      );
    }).then(function () {
      return self.clients.claim();
    })
  );
});

self.addEventListener("message", function (event) {
  var data = event.data || {};
  if (data.type === "SKIP_WAITING") self.skipWaiting();
});

/* ------------------------------------------------------------ helper --- */
function isCacheable(res) {
  return !!res && res.ok && (res.type === "basic" || res.type === "default");
}

function networkFirst(request, cacheName, fallbackUrl) {
  return caches.open(cacheName).then(function (cache) {
    return fetch(request)
      .then(function (res) {
        if (isCacheable(res)) cache.put(request, res.clone());
        return res;
      })
      .catch(function () {
        return cache.match(request, { ignoreSearch: true }).then(function (cached) {
          if (cached) return cached;
          if (!fallbackUrl) return null;
          return cache.match(fallbackUrl, { ignoreSearch: true }).then(function (fb) {
            return fb || null;
          });
        });
      });
  });
}

function staleWhileRevalidate(request) {
  return caches.open(ASSET_CACHE).then(function (cache) {
    return cache.match(request).then(function (cached) {
      var network = fetch(request)
        .then(function (res) {
          if (isCacheable(res)) cache.put(request, res.clone());
          return res;
        })
        .catch(function () { return null; });

      if (cached) {
        // 캐시를 즉시 반환하고, 신선한 응답은 백그라운드에서 캐시만 갱신
        network.catch(function () {});
        return cached;
      }
      return network.then(function (res) {
        if (res) return res;
        return cache.match(request, { ignoreSearch: true }).then(function (fb) {
          return fb || new Response("", { status: 504, statusText: "Offline" });
        });
      });
    });
  });
}

/* ------------------------------------------------------------ fetch --- */
self.addEventListener("fetch", function (event) {
  var request = event.request;
  if (request.method !== "GET") return;

  var url;
  try { url = new URL(request.url); } catch (e) { return; }

  // 교차 출처(외부 썸네일·CDN·API)는 그대로 통과 — 가로채지 않음
  if (url.origin !== self.location.origin) return;
  // 서비스 워커 파일 자체는 항상 네트워크에서 갱신
  if (url.pathname === "/sw.js") return;
  // Range 요청(동영상 등)은 통과
  if (request.headers.get("range")) return;

  var path = url.pathname;

  // 1) 페이지 내비게이션·HTML 문서 → Network-first
  if (request.mode === "navigate" || path === "/" || /\.html$/.test(path)) {
    event.respondWith(
      networkFirst(request, PAGE_CACHE, "./index.html").then(function (res) {
        if (res) return res;
        return caches.match("./index.html", { ignoreSearch: true }).then(function (cached) {
          return cached || new Response(OFFLINE_HTML, {
            status: 503,
            headers: { "Content-Type": "text/html; charset=utf-8" }
          });
        });
      })
    );
    return;
  }

  // 2) 캠페인 JSON 등 데이터 → Network-first (항상 최신 캠페인 수)
  if (path.indexOf("/data/") !== -1 || (/\.json$/.test(path) && !/\/manifest\.json$/.test(path))) {
    event.respondWith(
      networkFirst(request, DATA_CACHE, null).then(function (res) {
        return res || new Response("{}", {
          status: 504,
          headers: { "Content-Type": "application/json; charset=utf-8" }
        });
      })
    );
    return;
  }

  // 3) 같은 출처 정적 자산(CSS·JS·manifest·아이콘·이미지) → Stale-while-revalidate
  event.respondWith(staleWhileRevalidate(request));
});
