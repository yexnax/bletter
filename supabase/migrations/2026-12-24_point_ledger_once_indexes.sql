-- =========================================================
-- 2026-12-24 브레터 — 포인트 원장 중복 적립 방지 제약 (+ ref 컬럼 보강)
-- 프로젝트: jpszwbjqcrklxsxahniy (bletter, 무료)
--
-- 배경: 관리자 계정(ad@bletter.kr, role='admin')의 '포인트 내역'에 다른 계정 원장이
--   섞여 '가입 웰컴 포인트 중복 · 잔액 1,400P→1,000P'처럼 보이던 문제의 원인은
--   ① RLS point_ledger_select_own_or_admin (관리자는 전 회원 원장 SELECT 가능)
--   ② auth.js loadLedger() 의 user_id 필터 누락 → auth.js에서 .eq("user_id", state.user.id) 추가로 수정.
--   실제 DB 데이터는 정상(두 계정의 1,000P 가입 보너스는 각각 정상 지급, 잔액·원장 합 일치)이었다.
--
-- 이 마이그레이션은 같은 계정에 가입 웰컴 보너스가 두 번 쌓이거나 같은 상대에게
-- 초대 보상이 두 번 적립되지 못하도록 DB 제약만 보강한다. (기존 행 검사: 위반 0건)
-- =========================================================

-- 1) _ledger_apply() 가 쓰는 ref 컬럼(실서버에만 있던 컬럼을 신규·기존 DB에 똑같이 맞춤)
alter table public.point_ledger add column if not exists ref_type text;
alter table public.point_ledger add column if not exists ref_id text;

-- 2) 가입 웰컴 보너스는 계정당 1회
create unique index if not exists point_ledger_signup_bonus_once_idx
  on public.point_ledger (user_id)
  where reason = 'signup_bonus';

-- 3) 초대 보상은 같은 상대(ref_id)에게 계정당 1회 (초대한 사람·받은 사람 각각 1행)
create unique index if not exists point_ledger_referral_bonus_once_idx
  on public.point_ledger (user_id, ref_id)
  where reason = 'referral_bonus' and ref_id is not null;

-- 끝.
