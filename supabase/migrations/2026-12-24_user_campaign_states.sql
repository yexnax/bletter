-- =========================================================
-- 2026-12-24  브레터 — 크리에이터 '지원 완료(목록 숨김 + 기록)' · '내 지원 내역'
-- 프로젝트: jpszwbjqcrklxsxahniy (bletter, 무료)
--
-- 테이블 public.user_campaign_states
--   한 회원이 '지원 완료'로 기록한 캠페인 (user_id + campaign_id 복합 PK)
--   · status = 'applied' : 지원 완료로 기록 + 협업 목록에서 숨김 (기본)
--   · status = 'hidden'  : 숨김 해제 — 기록은 남기고 협업 목록에는 다시 표시
--   · campaign_snapshot  : 제목·사이트·채널·금액·마감일·원본 링크 등 최소 정보.
--                          campaigns.json 에서 캠페인이 마감되어 사라진 뒤에도
--                          '내 지원 내역'에 그대로 보이도록 보관합니다.
--   · memo               : 한 줄 메모 (최대 200자)
--
-- RLS: auth.uid() = user_id 본인 행만 SELECT/INSERT/UPDATE/DELETE. anon 전면 차단.
-- ※ 여러 번 실행해도 안전(idempotent). 기존 데이터는 변경하지 않습니다.
-- =========================================================

begin;

create table if not exists public.user_campaign_states (
  user_id           uuid not null references auth.users(id) on delete cascade,
  campaign_id       text not null,
  status            text not null default 'applied'
                    constraint user_campaign_states_status_check
                    check (status in ('applied', 'hidden')),
  campaign_snapshot jsonb not null default '{}'::jsonb
                    constraint user_campaign_states_snapshot_check
                    check (jsonb_typeof(campaign_snapshot) = 'object' and pg_column_size(campaign_snapshot) <= 8192),
  memo              text not null default ''
                    constraint user_campaign_states_memo_len
                    check (char_length(memo) <= 200),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  primary key (user_id, campaign_id),
  constraint user_campaign_states_id_len
    check (char_length(campaign_id) between 1 and 128)
);

create index if not exists user_campaign_states_user_status_idx
  on public.user_campaign_states (user_id, status, updated_at desc);

comment on table  public.user_campaign_states is '회원별 지원 완료 캠페인 기록 (지원 완료=목록 숨김 · 숨김 해제=목록 표시 · 내 지원 내역)';
comment on column public.user_campaign_states.status is 'applied=지원 완료·목록 숨김(기본) / hidden=숨김 해제(기록만 유지, 목록에 표시)';
comment on column public.user_campaign_states.campaign_snapshot is 'campaigns.json 에서 사라져도 내 지원 내역에 보이도록 남겨 두는 최소 스냅샷 (최대 8KB)';

-- updated_at 자동 갱신
create or replace function public.user_campaign_states_touch()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists user_campaign_states_touch on public.user_campaign_states;
create trigger user_campaign_states_touch
  before update on public.user_campaign_states
  for each row execute function public.user_campaign_states_touch();

-- RLS — 본인 행만
alter table public.user_campaign_states enable row level security;

revoke all on table public.user_campaign_states from public;
revoke all on table public.user_campaign_states from anon;
grant select, insert, update, delete on table public.user_campaign_states to authenticated;
revoke truncate, references, trigger on table public.user_campaign_states from authenticated;
grant all on table public.user_campaign_states to service_role;

drop policy if exists "user_campaign_states_select_own" on public.user_campaign_states;
create policy "user_campaign_states_select_own"
  on public.user_campaign_states
  for select
  to authenticated
  using (auth.uid() = user_id);

drop policy if exists "user_campaign_states_insert_own" on public.user_campaign_states;
create policy "user_campaign_states_insert_own"
  on public.user_campaign_states
  for insert
  to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "user_campaign_states_update_own" on public.user_campaign_states;
create policy "user_campaign_states_update_own"
  on public.user_campaign_states
  for update
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "user_campaign_states_delete_own" on public.user_campaign_states;
create policy "user_campaign_states_delete_own"
  on public.user_campaign_states
  for delete
  to authenticated
  using (auth.uid() = user_id);

commit;

-- 확인용 (실행 후 결과 확인)
-- select c.relname, c.relrowsecurity from pg_class c join pg_namespace n on n.oid = c.relnamespace
--  where n.nspname = 'public' and c.relname = 'user_campaign_states';
-- select policyname, cmd from pg_policies where schemaname = 'public' and tablename = 'user_campaign_states' order by policyname;
-- select grantee, privilege_type from information_schema.role_table_grants
--  where table_schema = 'public' and table_name = 'user_campaign_states' order by grantee, privilege_type;
