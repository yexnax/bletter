/* =========================================================
   브레터 실시간 기능 설정 (공개 전용) — 1:1 채팅 · 푸시 알림 · 라운지 사진
   - 이 파일에는 공개용 키만 넣습니다. (service_role / sb_secret_… 비밀키 금지)
   - 2026-12-23 실서버 ON (Supabase 프로젝트 jpszwbjqcrklxsxahniy — schema.sql 적용 완료):
       · enabled: true   → 실시간 1:1 채팅 · 알림 버튼이 실제 채팅 드로어를 엽니다.
       · images : true   → 교환·쉐어 사진 업로드(lounge-images 버킷)가 켜집니다.
       · vapidPublicKey  → Web Push 발송용 VAPID 공개키 (2026-12-23 ON — Edge Function send-push +
                           chat_messages INSERT Database Webhook 과 한 쌍). 공개키만 넣습니다.
   - 여는 순서:
       1) Supabase 프로젝트에서 supabase/schema.sql 을 SQL Editor로 1회 실행
          (profiles · lounge_posts · lounge_images · chat_rooms · chat_messages ·
           push_subscriptions + RLS + storage.buckets 'lounge-images' + Realtime publication)
       2) 아래 url / anonKey 를 채우고 enabled: true, images: true 로 변경
          ※ 로그인(auth.js)과 같은 프로젝트를 쓸 경우 config.js 의
             SITE_CONFIG.supabase.url · publishableKey 값을 그대로 복사해도 됩니다.
       3) 푸시 알림까지 켜려면 vapidPublicKey 에 웹 푸시 VAPID 공개키를 넣습니다.
   - 가짜 키·가짜 데이터는 절대 넣지 않습니다. 비어 있으면 기능도 꺼진 상태로 동작합니다.
   ========================================================= */
window.BLETTER_SUPABASE = {
  // 실시간 1:1 채팅 · 푸시 알림 스위치
  enabled: true,
  url: "https://jpszwbjqcrklxsxahniy.supabase.co",
  anonKey: "sb_publishable_KlAGP1AVgdeSbjRz1yze-g_z57UUX7T",

  // 라운지 사진 저장소(lounge-images 버킷 + lounge_images 테이블) 스위치
  images: true,
  bucket: "lounge-images",

  // 웹 푸시(Push API) VAPID 공개키 — 비어 있으면 푸시 구독은 꺼진 상태로 안내만 합니다.
  vapidPublicKey: "BBwtD6Io-NDiLXjeSCi3Zp25qSH_lJZoavo2WPweeLVCJ6_ZRfoDZJRiZiC8xOD3cwOyNsKQRZ9_uDIWexQ8BXg",

  // 클라이언트 이미지 압축 기본값 (canvas 리사이즈 최대 1280px JPEG)
  maxImages: 4,
  maxImageSide: 1280,
  jpegQuality: 0.82
};
