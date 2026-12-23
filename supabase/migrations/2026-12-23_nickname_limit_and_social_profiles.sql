-- =========================================================
-- 2026-12-23  브레터 — 닉네임 90일 1회·중복 금지 + 비공개 소셜 채널 7종
-- 프로젝트: jpszwbjqcrklxsxahniy (bletter, 무료)
--
-- ① profiles
--    · nickname_changed_at timestamptz 추가 (최초 1회는 자유, 이후 90일 1회)
--    · lower(btrim(nickname)) 유니크 인덱스
--    · profiles_guard_columns() 트리거 확장 — 직접 UPDATE(REST PATCH)로도
--      우회할 수 없게 서버(BEFORE UPDATE)에서 90일·중복·2~20자 검증 강제
--        오류 코드: duplicate_nickname / cooldown_90d|YYYY-MM-DD /
--                   invalid_nickname / protected_column
--    · RPC public.update_nickname(p_nickname text) — 마이페이지가 호출
--    · handle_new_user(): 가입 시 닉네임이 이미 있으면 뒤에 _XXX 를 붙여
--      유니크 인덱스 충돌로 가입이 실패하지 않게 보완
-- ② creator_social_profiles — 일반 회원 완전 비공개
--    · RLS ON: SELECT 본인 또는 role='admin' / INSERT·UPDATE·DELETE 본인만
--    · anon 권한 전부 revoke
--    · public_profiles 뷰·일반 조회에는 절대 노출되지 않음(별도 테이블)
--
-- ※ 기존 데이터(포인트·role·referral_code·닉네임)는 변경하지 않습니다.
-- =========================================================

begin;

-- ---------------------------------------------------------
-- 0. 사전 점검 — 기존 닉네임 중복이 있으면 여기서 중단 (데이터 무변경)
-- ---------------------------------------------------------
do $$
declare
  v_dups integer;
begin
  select count(*) into v_dups from (
    select lower(btrim(nickname))
    from public.profiles
    group by 1
    having count(*) > 1
  ) d;
  if v_dups > 0 then
    raise exception 'duplicate_nicknames_exist: %', v_dups;
  end if;
end
$$;

-- ---------------------------------------------------------
-- 1-A. 닉네임 90일 1회 · 중복 금지
-- ---------------------------------------------------------
alter table public.profiles
  add column if not exists nickname_changed_at timestamptz;

create unique index if not exists profiles_nickname_unique_idx
  on public.profiles (lower(btrim(nickname)));

-- 닉네임 사용 여부 — 트리거는 호출자(authenticated) 권한으로 돌기 때문에
-- profiles RLS(본인 행만)에 막히지 않도록 SECURITY DEFINER 헬퍼로 조회합니다.
create or replace function public.nickname_is_taken(p_nick text, p_exclude uuid default null)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles p
    where lower(btrim(p.nickname)) = lower(btrim(p_nick))
      and (p_exclude is null or p.id <> p_exclude)
  );
$$;
revoke all on function public.nickname_is_taken(text, uuid) from public;
revoke all on function public.nickname_is_taken(text, uuid) from anon;
grant execute on function public.nickname_is_taken(text, uuid) to authenticated;

-- 기존 profiles_guard_columns() 확장 (포인트·권한 보호는 그대로 유지)
create or replace function public.profiles_guard_columns()
returns trigger
language plpgsql
as $$
declare
  v_new_nick text;
  v_next     timestamptz;
begin
  if current_user in ('authenticated', 'anon') then
    if new.points is distinct from old.points
       or new.streak_count is distinct from old.streak_count
       or new.last_checkin_date is distinct from old.last_checkin_date
       or new.role is distinct from old.role
       or new.status is distinct from old.status
       or new.referral_code is distinct from old.referral_code
       or new.referred_by is distinct from old.referred_by then
      raise exception 'protected_column';
    end if;

    -- 닉네임은 그대로 두고 변경 시각만 되돌리는 우회 차단
    if new.nickname_changed_at is distinct from old.nickname_changed_at
       and new.nickname is not distinct from old.nickname then
      raise exception 'protected_column';
    end if;
  end if;

  -- 닉네임 규칙: 2~20자(공백 정리) · 기존과 같으면 no-op · 90일 1회 · 중복 금지
  if new.nickname is distinct from old.nickname then
    v_new_nick := btrim(coalesce(new.nickname, ''));
    if char_length(v_new_nick) < 2 or char_length(v_new_nick) > 20 then
      raise exception 'invalid_nickname';
    end if;

    if v_new_nick = old.nickname then
      -- 공백만 다르거나 같은 값 → 변경 없음(잠금 시각 유지)
      new.nickname := old.nickname;
      new.nickname_changed_at := old.nickname_changed_at;
    else
      if old.nickname_changed_at is not null
         and now() < old.nickname_changed_at + interval '90 days' then
        v_next := old.nickname_changed_at + interval '90 days';
        raise exception 'cooldown_90d|%',
          to_char(v_next at time zone 'Asia/Seoul', 'YYYY-MM-DD');
      end if;

      if public.nickname_is_taken(v_new_nick, old.id) then
        raise exception 'duplicate_nickname';
      end if;

      new.nickname := v_new_nick;
      new.nickname_changed_at := now();
    end if;
  else
    new.nickname_changed_at := old.nickname_changed_at;
  end if;

  new.updated_at := now();
  return new;
end;
$$;

-- RPC — 마이페이지 [변경] 버튼이 호출. 트리거가 실제 검증을 담당합니다.
create or replace function public.update_nickname(p_nickname text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid  uuid := auth.uid();
  v_new  text;
  v_row  public.profiles%rowtype;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;

  v_new := btrim(coalesce(p_nickname, ''));
  if char_length(v_new) < 2 or char_length(v_new) > 20 then
    raise exception 'invalid_nickname';
  end if;

  select * into v_row from public.profiles where id = v_uid;
  if not found then
    raise exception 'not_authenticated';
  end if;

  if v_new = v_row.nickname then
    return jsonb_build_object(
      'ok', true,
      'changed', false,
      'nickname', v_row.nickname,
      'nickname_changed_at', v_row.nickname_changed_at,
      'next_change_at', case when v_row.nickname_changed_at is null then null
                             else v_row.nickname_changed_at + interval '90 days' end
    );
  end if;

  update public.profiles set nickname = v_new where id = v_uid returning * into v_row;

  return jsonb_build_object(
    'ok', true,
    'changed', true,
    'nickname', v_row.nickname,
    'nickname_changed_at', v_row.nickname_changed_at,
    'next_change_at', v_row.nickname_changed_at + interval '90 days'
  );
end;
$$;

revoke all on function public.update_nickname(text) from public;
revoke all on function public.update_nickname(text) from anon;
grant execute on function public.update_nickname(text) to authenticated;

-- 가입 트리거 — 닉네임 중복이면 뒤에 _XXX 를 붙여 유니크 충돌 방지
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path to 'public', 'extensions'
as $$
declare
  v_nick  text;
  v_code  text;
  v_bonus integer := coalesce((select value from public.point_rules where key = 'signup_bonus'), 1000);
begin
  v_nick := coalesce(nullif(trim(new.raw_user_meta_data->>'nickname'), ''), split_part(coalesce(new.email, ''), '@', 1), '크리에이터');
  if char_length(v_nick) < 2 then v_nick := v_nick || '_'; end if;
  if char_length(v_nick) > 20 then v_nick := left(v_nick, 20); end if;

  if exists (select 1 from public.profiles p where lower(btrim(p.nickname)) = lower(v_nick)) then
    loop
      v_nick := left(v_nick, 15) || '_' || upper(substr(encode(gen_random_bytes(2), 'hex'), 1, 3));
      exit when not exists (select 1 from public.profiles p where lower(btrim(p.nickname)) = lower(v_nick));
    end loop;
  end if;

  loop
    v_code := upper(substr(encode(gen_random_bytes(5), 'hex'), 1, 8));
    exit when not exists (select 1 from public.profiles where referral_code = v_code)
          and not exists (select 1 from public.referral_aliases where code = v_code);
  end loop;

  insert into public.profiles (id, nickname, referral_code)
  values (new.id, v_nick, v_code)
  on conflict (id) do nothing;

  if found then
    perform public._ledger_apply(new.id, v_bonus, 'signup_bonus', 'signup', new.id::text, '가입 웰컴 포인트');
  end if;

  return new;
end;
$$;

-- ---------------------------------------------------------
-- 1-B. 비공개 소셜 채널 7종 (본인·admin만 열람)
-- ---------------------------------------------------------
create table if not exists public.creator_social_profiles (
  user_id     uuid primary key references auth.users(id) on delete cascade,
  instagram   text not null default '',
  youtube     text not null default '',
  tiktok      text not null default '',
  blog        text not null default '',
  threads     text not null default '',
  xiaohongshu text not null default '',
  naver_clip  text not null default '',
  updated_at  timestamptz not null default now(),
  constraint creator_social_profiles_len check (
    char_length(instagram)   <= 300 and
    char_length(youtube)     <= 300 and
    char_length(tiktok)      <= 300 and
    char_length(blog)        <= 300 and
    char_length(threads)     <= 300 and
    char_length(xiaohongshu) <= 300 and
    char_length(naver_clip)  <= 300
  )
);

alter table public.creator_social_profiles enable row level security;

-- 비로그인(anon)·public 전부 차단, 로그인 회원만 RLS 범위 안에서
revoke all on table public.creator_social_profiles from public;
revoke all on table public.creator_social_profiles from anon;
grant select, insert, update, delete on table public.creator_social_profiles to authenticated;
revoke truncate, references, trigger on table public.creator_social_profiles from authenticated;
grant all on table public.creator_social_profiles to service_role;

drop policy if exists "creator_social_profiles_select_self_or_admin" on public.creator_social_profiles;
create policy "creator_social_profiles_select_self_or_admin"
  on public.creator_social_profiles
  for select
  to authenticated
  using (
    auth.uid() = user_id
    or exists (
      select 1 from public.profiles p
      where p.id = auth.uid() and p.role = 'admin'
    )
  );

drop policy if exists "creator_social_profiles_insert_own" on public.creator_social_profiles;
create policy "creator_social_profiles_insert_own"
  on public.creator_social_profiles
  for insert
  to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "creator_social_profiles_update_own" on public.creator_social_profiles;
create policy "creator_social_profiles_update_own"
  on public.creator_social_profiles
  for update
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "creator_social_profiles_delete_own" on public.creator_social_profiles;
create policy "creator_social_profiles_delete_own"
  on public.creator_social_profiles
  for delete
  to authenticated
  using (auth.uid() = user_id);

create or replace function public.creator_social_profiles_touch()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists creator_social_profiles_touch on public.creator_social_profiles;
create trigger creator_social_profiles_touch
  before insert or update on public.creator_social_profiles
  for each row execute function public.creator_social_profiles_touch();

commit;

-- 끝.
