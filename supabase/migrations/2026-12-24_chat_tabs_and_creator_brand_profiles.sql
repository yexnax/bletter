-- =========================================================
-- 2026-12-24  브레터 — 1:1 채팅 탭 분리(라운지 | 협업 제안) + 브랜드 협업 제안 받기 프로필
-- 프로젝트: jpszwbjqcrklxsxahniy (bletter, 무료)
--
-- ① chat_rooms.room_type — additive
--    · 기존 컬럼(room_type text not null default 'lounge')과 기존 값은 그대로 두고,
--      CHECK 제약에 'brand_proposal'만 추가합니다. (기존 값 lounge/business/direct 유효 유지)
-- ② creator_brand_profiles — 브랜드 협업 제안 받기 설정 (본인만 조회·수정)
--    · accept_brand_proposals  boolean not null default false   (false = OFF)
--    · categories              text[]  주력 카테고리 (beauty|fashion|food|lifestyle|tech|travel)
--    · regions                 text[]  활동 가능 지역 (seoul|gyeonggi|incheon|nationwide|online)
--    · portfolio_urls          text[]  대표 포트폴리오 링크 최대 2개 (http:// 또는 https://)
--    · rate_range              text    희망 원고료 구간
--                                      '' | negotiable | under_100k | 100k_300k | 300k_500k | over_500k
--    · RLS ON — SELECT / INSERT / UPDATE 모두 본인(user_id = auth.uid())만
--    · anon 권한 전부 회수 → 타인은 직접 조회 불가
--    · 실명·전화번호·이메일 컬럼 자체가 없음 (2단계 business.bletter.kr 공개용 뷰는 별도 설계)
--
-- ※ 기존 데이터(포인트·채팅방 등)는 변경하지 않습니다.
-- =========================================================

begin;

-- ---------------------------------------------------------
-- ① chat_rooms.room_type CHECK 확장 (additive)
-- ---------------------------------------------------------
alter table public.chat_rooms drop constraint if exists chat_rooms_room_type_check;
alter table public.chat_rooms
  add constraint chat_rooms_room_type_check
  check (room_type in ('lounge', 'business', 'direct', 'brand_proposal'));

create index if not exists chat_rooms_type_buyer_idx
  on public.chat_rooms (room_type, buyer_id, last_message_at desc);
create index if not exists chat_rooms_type_seller_idx
  on public.chat_rooms (room_type, seller_id, last_message_at desc);

-- ---------------------------------------------------------
-- ② creator_brand_profiles
-- ---------------------------------------------------------
create or replace function public.brand_portfolio_urls_valid(p_urls text[])
returns boolean
language sql
immutable
as $$
  select coalesce(
    bool_and(u is not null and u ~ '^https?://[^[:space:]]+$' and char_length(u) <= 300),
    true
  )
  from unnest(coalesce(p_urls, '{}'::text[])) as u;
$$;

create table if not exists public.creator_brand_profiles (
  user_id                 uuid primary key references auth.users(id) on delete cascade,
  accept_brand_proposals  boolean not null default false,
  categories              text[] not null default '{}'::text[],
  regions                 text[] not null default '{}'::text[],
  portfolio_urls          text[] not null default '{}'::text[],
  rate_range              text not null default '',
  created_at              timestamptz not null default now(),
  updated_at              timestamptz not null default now(),
  constraint creator_brand_profiles_categories_check
    check (categories <@ array['beauty','fashion','food','lifestyle','tech','travel']::text[]),
  constraint creator_brand_profiles_regions_check
    check (regions <@ array['seoul','gyeonggi','incheon','nationwide','online']::text[]),
  constraint creator_brand_profiles_portfolio_check
    check (cardinality(portfolio_urls) <= 2 and public.brand_portfolio_urls_valid(portfolio_urls)),
  constraint creator_brand_profiles_rate_check
    check (rate_range in ('', 'negotiable', 'under_100k', '100k_300k', '300k_500k', 'over_500k'))
);

alter table public.creator_brand_profiles enable row level security;

drop policy if exists "creator_brand_profiles_select_own" on public.creator_brand_profiles;
create policy "creator_brand_profiles_select_own" on public.creator_brand_profiles
  for select to authenticated using (user_id = auth.uid());

drop policy if exists "creator_brand_profiles_insert_own" on public.creator_brand_profiles;
create policy "creator_brand_profiles_insert_own" on public.creator_brand_profiles
  for insert to authenticated with check (user_id = auth.uid());

drop policy if exists "creator_brand_profiles_update_own" on public.creator_brand_profiles;
create policy "creator_brand_profiles_update_own" on public.creator_brand_profiles
  for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

revoke all on public.creator_brand_profiles from public;
revoke all on public.creator_brand_profiles from anon;
revoke all on public.creator_brand_profiles from authenticated;
grant select, insert, update on public.creator_brand_profiles to authenticated;
grant select on public.creator_brand_profiles to service_role;

drop trigger if exists creator_brand_profiles_set_updated_at on public.creator_brand_profiles;
create trigger creator_brand_profiles_set_updated_at
  before update on public.creator_brand_profiles
  for each row execute function public.set_updated_at();

commit;
