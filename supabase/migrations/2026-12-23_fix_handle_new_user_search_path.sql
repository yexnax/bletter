-- 2026-12-23 · 라이브 장애 수정 — 회원가입 500 "Database error saving new user"
--   증상: /auth/v1/signup → 42883 function gen_random_bytes(integer) does not exist
--   원인: public.handle_new_user() 가 set search_path = public 상태에서
--         pgcrypto 의 gen_random_bytes() 를 호출. Supabase 는 pgcrypto 를 extensions 스키마에 설치.
--   수정: 함수의 search_path 에 extensions 추가 (LIVE DB 에 적용 완료 · 2026-12-23 KST 18:50).
--   여러 번 실행해도 안전.
alter function public.handle_new_user() set search_path = public, extensions;
