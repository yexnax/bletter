/* =========================================================
   브레터 실시간 기능 설정 (공개 전용) — 1:1 채팅 · 푸시 알림 · 라운지 사진
   - 이 파일에는 공개용 키만 넣습니다. (service_role / sb_secret_… 비밀키 금지)
   - 지금은 전부 준비 중 상태입니다:
       · enabled: false  → 채팅·알림 버튼은 "실시간 채팅 · 알림 오픈 준비 중이에요" 안내만 띄웁니다.
       · images : false  → 교환·쉐어 사진은 미리보기·압축까지만 되고 저장소 업로드는 잠깁니다.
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
  enabled: false,
  url: "",
  anonKey: "",

  // 라운지 사진 저장소(lounge-images 버킷 + lounge_images 테이블) 스위치
  images: false,
  bucket: "lounge-images",

  // 웹 푸시(Push API) VAPID 공개키 — 비어 있으면 푸시 구독은 꺼진 상태로 안내만 합니다.
  vapidPublicKey: "",

  // 클라이언트 이미지 압축 기본값 (canvas 리사이즈 최대 1280px JPEG)
  maxImages: 4,
  maxImageSide: 1280,
  jpegQuality: 0.82
};
