-- =========================================================
-- 2026-12-24 브레터 — 관리자 전용 대시보드(bletter.kr/admin.html)용 RPC · RLS (최소 권한 additive)
-- 프로젝트: jpszwbjqcrklxsxahniy (bletter, 무료)
--
-- ① public.admin_list_members()  (SECURITY DEFINER · is_admin() 가드)
--    · auth.users + public.profiles + public.creator_brand_profiles LEFT JOIN
--    · 최신 가입순 반환: user_id, email, nickname, role, points_balance, referral_code,
--      referred_by, created_at, last_sign_in_at, accept_brand_proposals, categories,
--      regions, portfolio_urls, rate_range
--    · 맨 첫 줄에서 public.is_admin() 확인 → 아니면 'forbidden' 예외
--    · 권한: revoke all from public, anon / grant execute to authenticated
--
-- ② public.brand_inquiries — 관리자만 SELECT 가능 (기존 anon INSERT 전용 정책 유지)
--    · 기존 정책 brand_inquiries_insert_anon (for insert to anon, authenticated) 는 건드리지 않음
--    · additive 정책 brand_inquiries_select_admin (for select to authenticated using (public.is_admin()))
--    · 정책이 동작하려면 authenticated 에 SELECT 테이블 권한만 추가 (RLS 가 관리자 외 0행으로 막음)
--    · anon 은 기존대로 SELECT 권한·정책 없음 → 차단
--
-- ③ public.creator_brand_profiles — 관리자 SELECT 정책 추가 (기존 본인 정책 유지)
--
-- ※ 기존 데이터·기존 정책·기존 함수는 변경하지 않습니다. 재실행 안전.
-- =========================================================

begin;

-- ---------------------------------------------------------
-- ① admin_list_members()
-- ---------------------------------------------------------
create or replace function public.admin_list_members()
returns table (
  user_id                uuid,
  email                  text,
  nickname               text,
  role                   text,
  points_balance         integer,
  referral_code          text,
  referred_by            uuid,
  created_at             timestamptz,
  last_sign_in_at        timestamptz,
  accept_brand_proposals boolean,
  categories             text[],
  regions                text[],
  portfolio_urls         text[],
  rate_range             text
)
language plpgsql
stable
security definer
set search_path = public, auth
as $$
begin
  if not public.is_admin() then raise exception 'forbidden'; end if;

  return query
  select
    u.id                                                                  as user_id,
    u.email::text                                                         as email,
    p.nickname                                                            as nickname,
    coalesce(p.role, 'member')                                            as role,
    coalesce(p.points, 0)                                                 as points_balance,
    p.referral_code                                                       as referral_code,
    p.referred_by                                                         as referred_by,
    coalesce(p.created_at, u.created_at)                                  as created_at,
    u.last_sign_in_at                                                     as last_sign_in_at,
    coalesce(cbp.accept_brand_proposals, false)                           as accept_brand_proposals,
    coalesce(cbp.categories, '{}'::text[])                                as categories,
    coalesce(cbp.regions, '{}'::text[])                                   as regions,
    coalesce(cbp.portfolio_urls, '{}'::text[])                            as portfolio_urls,
    coalesce(cbp.rate_range, '')                                          as rate_range
  from auth.users u
  left join public.profiles p on p.id = u.id
  left join public.creator_brand_profiles cbp on cbp.user_id = u.id
  order by coalesce(p.created_at, u.created_at) desc nulls last;
end;
$$;

revoke all on function public.admin_list_members() from public;
revoke all on function public.admin_list_members() from anon;
grant execute on function public.admin_list_members() to authenticated;
grant execute on function public.admin_list_members() to service_role;

-- ---------------------------------------------------------
-- ② brand_inquiries — 관리자 SELECT 정책 (기존 anon INSERT 정책 유지)
-- ---------------------------------------------------------
drop policy if exists "brand_inquiries_select_admin" on public.brand_inquiries;
create policy "brand_inquiries_select_admin"
  on public.brand_inquiries for select
  to authenticated using (public.is_admin());

grant select on public.brand_inquiries to authenticated;

-- ---------------------------------------------------------
-- ③ creator_brand_profiles — 관리자 SELECT 정책 (기존 own 정책 유지)
-- ---------------------------------------------------------
drop policy if exists "creator_brand_profiles_select_admin" on public.creator_brand_profiles;
create policy "creator_brand_profiles_select_admin"
  on public.creator_brand_profiles for select
  to authenticated using (public.is_admin());

commit;
