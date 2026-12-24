-- =========================================================
-- 2026-12-24 브레터 — 관리자 콘솔 전체 운영 기능 확장 (bletter.kr/admin.html)
-- 프로젝트: jpszwbjqcrklxsxahniy (bletter, 무료)
--
-- ① brand_inquiries additive
--    · admin_memo text not null default ''
--    · updated_at timestamptz not null default now()  (+ set_updated_at 트리거)
--    · status CHECK (status in ('new','replied','active','done','hold')) — status 컬럼은 이미 존재('new' default)
--
-- ② lounge_reports additive
--    · status text not null default 'pending'  CHECK (status in ('pending','resolved'))
--    · resolved_at timestamptz
--    · resolved_by uuid references profiles(id) on delete set null
--    · index (status, created_at desc)
--    (기존 RLS: lounge_reports_select_own_or_admin 이 이미 관리자 SELECT 허용 · UPDATE 테이블 권한 없음 → RPC만)
--
-- ③ 신규 RPC (모두 SECURITY DEFINER · 첫 줄 if not public.is_admin() then raise exception 'forbidden'; end if;
--             · revoke all from public, anon → grant execute to authenticated)
--    · public.admin_adjust_points(target_user_id uuid, delta integer, reason text)
--        → 기존 _ledger_apply(...) 로 profiles.points + point_ledger 원자적 갱신 (음수 잔액 차단 · reason admin_grant(지급)/admin_adjust(차감))
--    · public.admin_update_brand_inquiry(inquiry_id uuid, new_status text, memo text)
--    · public.admin_list_ledger(p_limit integer default 100)
--    · public.admin_set_post_visibility(p_post_id uuid, p_hidden boolean)
--    · public.admin_resolve_report(p_report_id bigint, p_resolved boolean default true)
--
-- ※ 기존 데이터·기존 정책·기존 함수는 변경하지 않습니다. 재실행 안전.
-- ※ supabase/schema.sql 17번 섹션과 동일 내용.
-- =========================================================

begin;

-- ---------------------------------------------------------
-- ① brand_inquiries additive
-- ---------------------------------------------------------
alter table public.brand_inquiries add column if not exists admin_memo text not null default '';
alter table public.brand_inquiries add column if not exists updated_at timestamptz not null default now();
alter table public.brand_inquiries alter column status set default 'new';

do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conname = 'brand_inquiries_status_check'
       and conrelid = 'public.brand_inquiries'::regclass
  ) then
    alter table public.brand_inquiries
      add constraint brand_inquiries_status_check
      check (status in ('new', 'replied', 'active', 'done', 'hold'));
  end if;
end $$;

drop trigger if exists brand_inquiries_set_updated_at on public.brand_inquiries;
create trigger brand_inquiries_set_updated_at
  before update on public.brand_inquiries
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------
-- ② lounge_reports additive
-- ---------------------------------------------------------
alter table public.lounge_reports add column if not exists status text not null default 'pending';
alter table public.lounge_reports add column if not exists resolved_at timestamptz;
alter table public.lounge_reports add column if not exists resolved_by uuid
  references public.profiles(id) on delete set null;

do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conname = 'lounge_reports_status_check'
       and conrelid = 'public.lounge_reports'::regclass
  ) then
    alter table public.lounge_reports
      add constraint lounge_reports_status_check
      check (status in ('pending', 'resolved'));
  end if;
end $$;

create index if not exists lounge_reports_status_created_idx
  on public.lounge_reports (status, created_at desc);

-- ---------------------------------------------------------
-- ③-1 admin_adjust_points — 포인트 수동 지급/차감
--   ※ 실서버에 남아 있던 구버전 admin_adjust_points(p_user uuid, p_amount integer, p_memo text) -> integer 는
--     어디에서도 호출되지 않으며 파라미터명·반환형이 이번 계약과 달라 먼저 drop 후 재정의한다.
-- ---------------------------------------------------------
drop function if exists public.admin_adjust_points(uuid, integer, text);

create or replace function public.admin_adjust_points(
  target_user_id uuid,
  delta integer,
  reason text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_reason text := trim(coalesce(reason, ''));
  v_balance integer;
begin
  if not public.is_admin() then raise exception 'forbidden'; end if;

  if target_user_id is null then raise exception 'target_user_required'; end if;
  if delta is null or delta = 0 then raise exception 'delta_must_not_be_zero'; end if;
  if abs(delta) > 1000000 then raise exception 'delta_out_of_range'; end if;
  if char_length(v_reason) < 1 then raise exception 'reason_required'; end if;
  if char_length(v_reason) > 200 then raise exception 'reason_too_long'; end if;

  -- 기존 원장 규칙(_ledger_apply) 그대로: profiles.points 행 잠금 → 원자적 갱신 → 음수 잔액 차단 → point_ledger 기록
  v_balance := public._ledger_apply(
    target_user_id,
    delta,
    case when delta > 0 then 'admin_grant' else 'admin_adjust' end,
    'admin',
    auth.uid()::text,
    v_reason
  );

  return jsonb_build_object(
    'ok', true,
    'user_id', target_user_id,
    'delta', delta,
    'points_balance', v_balance
  );
end;
$$;

revoke all on function public.admin_adjust_points(uuid, integer, text) from public;
revoke all on function public.admin_adjust_points(uuid, integer, text) from anon;
grant execute on function public.admin_adjust_points(uuid, integer, text) to authenticated;
grant execute on function public.admin_adjust_points(uuid, integer, text) to service_role;

-- ---------------------------------------------------------
-- ③-2 admin_update_brand_inquiry — 브랜드 신청 상태 + 한 줄 메모 저장
-- ---------------------------------------------------------
create or replace function public.admin_update_brand_inquiry(
  inquiry_id uuid,
  new_status text,
  memo text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_status text := lower(trim(coalesce(new_status, '')));
  v_memo   text := coalesce(memo, '');
  v_row    public.brand_inquiries%rowtype;
begin
  if not public.is_admin() then raise exception 'forbidden'; end if;

  if v_status not in ('new', 'replied', 'active', 'done', 'hold') then
    raise exception 'invalid_status';
  end if;
  if char_length(v_memo) > 500 then raise exception 'memo_too_long'; end if;

  update public.brand_inquiries
     set status = v_status,
         admin_memo = v_memo,
         updated_at = now()
   where id = inquiry_id
  returning * into v_row;

  if not found then raise exception 'inquiry_not_found'; end if;

  return jsonb_build_object(
    'ok', true,
    'id', v_row.id,
    'status', v_row.status,
    'admin_memo', v_row.admin_memo,
    'updated_at', v_row.updated_at
  );
end;
$$;

revoke all on function public.admin_update_brand_inquiry(uuid, text, text) from public;
revoke all on function public.admin_update_brand_inquiry(uuid, text, text) from anon;
grant execute on function public.admin_update_brand_inquiry(uuid, text, text) to authenticated;
grant execute on function public.admin_update_brand_inquiry(uuid, text, text) to service_role;

-- ---------------------------------------------------------
-- ③-3 admin_list_ledger — 전 회원 최근 point_ledger (기본 100건)
-- ---------------------------------------------------------
create or replace function public.admin_list_ledger(p_limit integer default 100)
returns table (
  id bigint,
  user_id uuid,
  nickname text,
  email text,
  amount integer,
  balance_after integer,
  reason text,
  memo text,
  ref_type text,
  ref_id text,
  created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = public, auth
as $$
declare
  v_limit integer := least(greatest(coalesce(p_limit, 100), 1), 500);
begin
  if not public.is_admin() then raise exception 'forbidden'; end if;

  return query
  select
    l.id,
    l.user_id,
    p.nickname,
    u.email::text as email,
    l.amount,
    l.balance_after,
    l.reason,
    l.memo,
    l.ref_type,
    l.ref_id,
    l.created_at
  from public.point_ledger l
  left join public.profiles p on p.id = l.user_id
  left join auth.users u on u.id = l.user_id
  order by l.created_at desc, l.id desc
  limit v_limit;
end;
$$;

revoke all on function public.admin_list_ledger(integer) from public;
revoke all on function public.admin_list_ledger(integer) from anon;
grant execute on function public.admin_list_ledger(integer) to authenticated;
grant execute on function public.admin_list_ledger(integer) to service_role;

-- ---------------------------------------------------------
-- ③-4 admin_set_post_visibility — 라운지 글 숨김/복구 (status hidden ↔ open)
--     · 숨김 시 기존 트리거(lounge_posts_refund_on_close)가 남은 보상 에스크로를 작성자에게 반환
-- ---------------------------------------------------------
create or replace function public.admin_set_post_visibility(
  p_post_id uuid,
  p_hidden boolean
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_old text;
  v_new text := case when coalesce(p_hidden, false) then 'hidden' else 'open' end;
begin
  if not public.is_admin() then raise exception 'forbidden'; end if;

  select status into v_old from public.lounge_posts where id = p_post_id for update;
  if not found then raise exception 'post_not_found'; end if;

  if v_old = v_new then
    return jsonb_build_object('ok', true, 'post_id', p_post_id, 'status', v_old, 'unchanged', true);
  end if;

  update public.lounge_posts
     set status = v_new,
         updated_at = now()
   where id = p_post_id;

  return jsonb_build_object('ok', true, 'post_id', p_post_id, 'previous_status', v_old, 'status', v_new, 'unchanged', false);
end;
$$;

revoke all on function public.admin_set_post_visibility(uuid, boolean) from public;
revoke all on function public.admin_set_post_visibility(uuid, boolean) from anon;
grant execute on function public.admin_set_post_visibility(uuid, boolean) to authenticated;
grant execute on function public.admin_set_post_visibility(uuid, boolean) to service_role;

-- ---------------------------------------------------------
-- ③-5 admin_resolve_report — 신고 처리 완료 / 대기 되돌리기
-- ---------------------------------------------------------
create or replace function public.admin_resolve_report(
  p_report_id bigint,
  p_resolved boolean default true
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.lounge_reports%rowtype;
begin
  if not public.is_admin() then raise exception 'forbidden'; end if;

  update public.lounge_reports
     set status = case when coalesce(p_resolved, true) then 'resolved' else 'pending' end,
         resolved_at = case when coalesce(p_resolved, true) then now() else null end,
         resolved_by = case when coalesce(p_resolved, true) then auth.uid() else null end
   where id = p_report_id
  returning * into v_row;

  if not found then raise exception 'report_not_found'; end if;

  return jsonb_build_object(
    'ok', true,
    'report_id', v_row.id,
    'status', v_row.status,
    'resolved_at', v_row.resolved_at
  );
end;
$$;

revoke all on function public.admin_resolve_report(bigint, boolean) from public;
revoke all on function public.admin_resolve_report(bigint, boolean) from anon;
grant execute on function public.admin_resolve_report(bigint, boolean) to authenticated;
grant execute on function public.admin_resolve_report(bigint, boolean) to service_role;

commit;
