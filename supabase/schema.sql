-- =============================================================
-- 브레터 (Bletter) — Supabase 무료 플랜 전체 스키마
--   라운지 게시판 · 브레터 포인트(P) · 오늘의 레터 · 1:1 채팅 · 사진 · 푸시 알림
--
-- ▶ 적용 방법
--   1) Supabase 대시보드 → SQL Editor → New query 에 이 파일 전체를 붙여 넣고 Run
--      (여러 번 실행해도 안전하도록 create ... if not exists / drop policy if exists 사용)
--   2) Authentication → Providers → Email → Confirm email 은 무료 SMTP 제한(시간당 2통) 때문에
--      OFF 권장 (가입 즉시 로그인)
--   3) config.js 의 SITE_CONFIG.supabase(url, publishableKey)는 로그인용 공개 설정,
--      supabase-config.js 의 window.BLETTER_SUPABASE(enabled, url, anonKey, images, vapidPublicKey)는
--      채팅·사진·푸시용 공개 설정입니다. 비밀키(service_role)는 어디에도 넣지 마세요.
--
-- ▶ 포함 목록
--   테이블  : profiles, point_rules, point_ledger, lounge_posts, lounge_images,
--             lounge_reports, chat_rooms, chat_messages, push_subscriptions, user_campaign_states
--   뷰      : public_profiles (닉네임·아바타 공개용)
--   RLS     : 전 테이블 행 단위 보안 정책 (본인 글/참여자만 읽고 쓰기)
--   Storage : storage.buckets 'lounge-images' (공개 읽기 · 인증 사용자 본인 폴더 쓰기)
--   Realtime: supabase_realtime publication 에 chat_messages · chat_rooms 추가
--   RPC     : daily_checkin, apply_referral, bump_lounge_post, report_lounge_post
-- =============================================================

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------
-- 0. 공통 함수 / 트리거 헬퍼
-- ---------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- ---------------------------------------------------------------
-- 1. profiles — 회원 프로필 · 브레터 포인트(P)
-- ---------------------------------------------------------------
create table if not exists public.profiles (
  id                uuid primary key references auth.users(id) on delete cascade,
  nickname          text not null check (char_length(nickname) between 2 and 20),
  bio               text not null default '',
  avatar_url        text,
  role              text not null default 'user' check (role in ('user','admin')),
  points            integer not null default 0 check (points >= 0),
  streak_count      integer not null default 0 check (streak_count >= 0),
  last_checkin_date date,
  invite_code       text unique,
  referred_by       uuid references public.profiles(id) on delete set null,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

alter table public.profiles enable row level security;

drop policy if exists "profiles_select_own" on public.profiles;
create policy "profiles_select_own" on public.profiles
  for select to authenticated using (id = auth.uid());

drop policy if exists "profiles_insert_own" on public.profiles;
create policy "profiles_insert_own" on public.profiles
  for insert to authenticated with check (id = auth.uid());

drop policy if exists "profiles_update_own" on public.profiles;
create policy "profiles_update_own" on public.profiles
  for update to authenticated using (id = auth.uid()) with check (id = auth.uid());

-- 일반 사용자는 포인트·연속 출석·권한·초대 코드를 직접 바꾸지 못하게 보호
create or replace function public.profiles_guard_columns()
returns trigger
language plpgsql
as $$
begin
  if current_user in ('authenticated', 'anon') then
    if new.points is distinct from old.points
       or new.streak_count is distinct from old.streak_count
       or new.last_checkin_date is distinct from old.last_checkin_date
       or new.role is distinct from old.role
       or new.invite_code is distinct from old.invite_code
       or new.referred_by is distinct from old.referred_by then
      raise exception 'protected_column';
    end if;
  end if;
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists profiles_guard_columns on public.profiles;
create trigger profiles_guard_columns
  before update on public.profiles
  for each row execute function public.profiles_guard_columns();

-- 공개 프로필 뷰 (게시판 작성자 닉네임·아바타 읽기용)
create or replace view public.public_profiles as
  select id, nickname, bio, avatar_url, role, created_at
  from public.profiles;
grant select on public.public_profiles to anon, authenticated;

-- auth.users 에 새 회원이 생기면 프로필 + 초대 코드 + 가입 웰컴 1,000P 자동 생성
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_nick text;
  v_code text;
  v_bonus integer := 1000;
begin
  v_nick := coalesce(nullif(trim(new.raw_user_meta_data->>'nickname'), ''), split_part(coalesce(new.email, ''), '@', 1), '크리에이터');
  if char_length(v_nick) < 2 then v_nick := v_nick || '_'; end if;
  if char_length(v_nick) > 20 then v_nick := left(v_nick, 20); end if;

  loop
    v_code := upper(substr(encode(gen_random_bytes(4), 'hex'), 1, 8));
    exit when not exists (select 1 from public.profiles where invite_code = v_code);
  end loop;

  insert into public.profiles (id, nickname, invite_code, points)
  values (new.id, v_nick, v_code, v_bonus)
  on conflict (id) do nothing;

  insert into public.point_ledger (user_id, amount, balance_after, reason, memo)
  select new.id, v_bonus, points, 'signup_bonus', '가입 웰컴 포인트'
  from public.profiles where id = new.id;

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------
-- 2. point_rules — 포인트 규칙 (공개 읽기)
-- ---------------------------------------------------------------
create table if not exists public.point_rules (
  key   text primary key,
  value integer not null
);

alter table public.point_rules enable row level security;

drop policy if exists "point_rules_public_read" on public.point_rules;
create policy "point_rules_public_read" on public.point_rules
  for select to anon, authenticated using (true);

insert into public.point_rules (key, value) values
  ('signup_bonus', 1000),
  ('referral_bonus_invitee', 1000),
  ('referral_bonus_inviter', 1000),
  ('daily_min', 10),
  ('daily_max', 30),
  -- 오늘의 레터 열기 가중치 (10~30P · 10P 중심 90/8/2%)
  ('daily_weight_10', 90),
  ('daily_weight_20', 8),
  ('daily_weight_30', 2),
  ('streak_bonus_every', 7),
  ('streak_bonus', 100),
  ('fee_post_together', 10),
  ('fee_post_swap', 10),
  ('fee_post_daily', 10),
  ('fee_post_talk', 10),
  ('fee_bump', 100),
  ('report_hide_threshold', 3)
on conflict (key) do nothing;

-- ---------------------------------------------------------------
-- 3. point_ledger — 포인트 내역 (본인 것만 읽기 · 쓰기는 RPC/트리거만)
-- ---------------------------------------------------------------
create table if not exists public.point_ledger (
  id            bigint generated always as identity primary key,
  user_id       uuid not null references public.profiles(id) on delete cascade,
  amount        integer not null,
  balance_after integer not null,
  reason        text not null,
  ref_type      text,
  ref_id        text,
  memo          text,
  created_at    timestamptz not null default now()
);
alter table public.point_ledger add column if not exists ref_type text;
alter table public.point_ledger add column if not exists ref_id text;
create index if not exists point_ledger_user_created_idx
  on public.point_ledger (user_id, created_at desc);
-- 중복 적립 방지: 가입 웰컴 보너스는 계정당 1회, 초대 보상은 같은 상대에게 1회만
create unique index if not exists point_ledger_signup_bonus_once_idx
  on public.point_ledger (user_id) where reason = 'signup_bonus';
create unique index if not exists point_ledger_referral_bonus_once_idx
  on public.point_ledger (user_id, ref_id) where reason = 'referral_bonus' and ref_id is not null;

alter table public.point_ledger enable row level security;

drop policy if exists "point_ledger_select_own" on public.point_ledger;
create policy "point_ledger_select_own" on public.point_ledger
  for select to authenticated using (user_id = auth.uid());
-- ※ 실서버에는 관리자(role='admin') 조회 정책 point_ledger_select_own_or_admin 이 추가로 있을 수 있다.
--   그래서 앱(auth.js loadLedger)은 항상 .eq("user_id", state.user.id) 로 본인 원장만 조회한다.

-- ---------------------------------------------------------------
-- 4. lounge_posts — 라운지 게시판 (동행·촬영 / 교환·쉐어 / 라운지 톡)
-- ---------------------------------------------------------------
create table if not exists public.lounge_posts (
  id                uuid primary key default gen_random_uuid(),
  author_id         uuid not null references public.profiles(id) on delete cascade,
  category          text not null check (category in ('together','swap','daily','talk')),
  title             text not null check (char_length(title) between 2 and 80),
  body              text not null check (char_length(body) between 2 and 3000),
  location          text,
  contact_method    text check (contact_method in ('chat','instagram','openchat','email','other')),
  reward_points     integer not null default 0 check (reward_points >= 0),
  escrow_points     integer not null default 0 check (escrow_points >= 0),
  swap_allowed      boolean not null default false,
  swap_allowed_note text,
  swap_keep_until   date,
  swap_item_state   text,
  status            text not null default 'open' check (status in ('open','closed','hidden')),
  report_count      integer not null default 0 check (report_count >= 0),
  bumped_at         timestamptz not null default now(),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  -- 동행·촬영 보상: 0P(무료 품앗이)부터 100,000P까지 자유 — 0P 이상이면 모두 허용
  constraint lounge_posts_together_reward_rule check (category <> 'together' or reward_points >= 0)
);
create index if not exists lounge_posts_bumped_idx on public.lounge_posts (bumped_at desc);
create index if not exists lounge_posts_status_idx on public.lounge_posts (status);

-- 기존에 만들어진 DB에도 새 컬럼을 안전하게 추가
alter table public.lounge_posts add column if not exists contact_method text;
do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'lounge_posts_contact_method_check'
  ) then
    alter table public.lounge_posts
      add constraint lounge_posts_contact_method_check
      check (contact_method is null or contact_method in ('chat','instagram','openchat','email','other'));
  end if;
end $$;
-- 기존 DB의 옛 동행·촬영 보상 규칙(0P 또는 1,000P 이상)을 제거하고 0P 이상 자유 규칙으로 교체
--   (반복 실행해도 안전 · 새 행부터 검증(NOT VALID))
alter table public.lounge_posts drop constraint if exists lounge_posts_together_reward_rule;
alter table public.lounge_posts
  add constraint lounge_posts_together_reward_rule
  check (category <> 'together' or reward_points >= 0) not valid;

alter table public.lounge_posts enable row level security;

drop policy if exists "lounge_posts_public_read" on public.lounge_posts;
create policy "lounge_posts_public_read" on public.lounge_posts
  for select to anon, authenticated using (status in ('open','closed'));

drop policy if exists "lounge_posts_insert_own" on public.lounge_posts;
create policy "lounge_posts_insert_own" on public.lounge_posts
  for insert to authenticated with check (author_id = auth.uid());

drop policy if exists "lounge_posts_update_own" on public.lounge_posts;
create policy "lounge_posts_update_own" on public.lounge_posts
  for update to authenticated using (author_id = auth.uid()) with check (author_id = auth.uid());

drop policy if exists "lounge_posts_delete_own" on public.lounge_posts;
create policy "lounge_posts_delete_own" on public.lounge_posts
  for delete to authenticated using (author_id = auth.uid());

-- 글 작성 트리거: 수수료·보상 에스크로 자동 차감 + 교환·쉐어 확인 필수
create or replace function public.lounge_posts_before_insert()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid  uuid := auth.uid();
  v_fee  integer := 0;
  v_bal  integer;
begin
  if v_uid is null or new.author_id <> v_uid then
    raise exception 'not_authenticated';
  end if;

  if new.category = 'together' then
    v_fee := coalesce((select value from public.point_rules where key = 'fee_post_together'), 10);
  elsif new.category = 'swap' then
    v_fee := coalesce((select value from public.point_rules where key = 'fee_post_swap'), 10);
    if not coalesce(new.swap_allowed, false) then
      raise exception 'lounge_swap_requires_ack';
    end if;
  elsif new.category = 'daily' then
    v_fee := coalesce((select value from public.point_rules where key = 'fee_post_daily'), 10);
  elsif new.category = 'talk' then
    v_fee := coalesce((select value from public.point_rules where key = 'fee_post_talk'), 10);
  end if;

  if new.category <> 'together' and coalesce(new.reward_points, 0) > 0 then
    raise exception 'lounge_reward_only_together';
  end if;

  -- 동행·촬영: 0P(무료 품앗이)부터 자유 — 0P 미만(음수)만 차단
  if new.category = 'together' and coalesce(new.reward_points, 0) < 0 then
    raise exception 'lounge_together_reward_negative';
  end if;

  update public.profiles
     set points = points - v_fee - coalesce(new.reward_points, 0), updated_at = now()
   where id = v_uid and points >= v_fee + coalesce(new.reward_points, 0)
  returning points into v_bal;

  if v_bal is null then
    raise exception 'insufficient_points';
  end if;

  if v_fee > 0 then
    insert into public.point_ledger (user_id, amount, balance_after, reason, memo)
    values (v_uid, -v_fee, v_bal + coalesce(new.reward_points, 0), 'post_fee', '라운지 글 작성 수수료');
  end if;
  if coalesce(new.reward_points, 0) > 0 then
    insert into public.point_ledger (user_id, amount, balance_after, reason, memo)
    values (v_uid, -new.reward_points, v_bal, 'reward_escrow', '보상 에스크로');
    new.escrow_points := new.reward_points;
  else
    new.escrow_points := 0;
  end if;

  new.status := 'open';
  new.report_count := 0;
  new.bumped_at := now();
  return new;
end;
$$;

drop trigger if exists lounge_posts_before_insert on public.lounge_posts;
create trigger lounge_posts_before_insert
  before insert on public.lounge_posts
  for each row execute function public.lounge_posts_before_insert();

-- 글 마감/숨김 시 남은 보상 에스크로 자동 반환
create or replace function public.lounge_posts_refund_on_close()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(old.escrow_points, 0) > 0 then
    update public.profiles
       set points = points + old.escrow_points, updated_at = now()
     where id = old.author_id;
    insert into public.point_ledger (user_id, amount, balance_after, reason, memo)
    select old.author_id, old.escrow_points, points, 'reward_refund', '보상 반환'
    from public.profiles where id = old.author_id;
    update public.lounge_posts set escrow_points = 0 where id = old.id;
  end if;
  return null;
end;
$$;

drop trigger if exists lounge_posts_refund_on_close on public.lounge_posts;
create trigger lounge_posts_refund_on_close
  after update of status on public.lounge_posts
  for each row
  when (new.status in ('closed','hidden') and old.status = 'open' and coalesce(old.escrow_points,0) > 0)
  execute function public.lounge_posts_refund_on_close();

create or replace function public.lounge_posts_refund_on_delete()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(old.escrow_points, 0) > 0 then
    update public.profiles
       set points = points + old.escrow_points, updated_at = now()
     where id = old.author_id;
    insert into public.point_ledger (user_id, amount, balance_after, reason, memo)
    select old.author_id, old.escrow_points, points, 'reward_refund', '보상 반환'
    from public.profiles where id = old.author_id;
  end if;
  return old;
end;
$$;

drop trigger if exists lounge_posts_refund_on_delete on public.lounge_posts;
create trigger lounge_posts_refund_on_delete
  before delete on public.lounge_posts
  for each row execute function public.lounge_posts_refund_on_delete();

-- ---------------------------------------------------------------
-- 5. lounge_images — 라운지 사진 (최대 4장 · Storage 'lounge-images' 버킷 연동)
-- ---------------------------------------------------------------
create table if not exists public.lounge_images (
  id         uuid primary key default gen_random_uuid(),
  post_id    uuid not null references public.lounge_posts(id) on delete cascade,
  author_id  uuid not null references public.profiles(id) on delete cascade,
  path       text not null unique,
  url        text,
  width      integer check (width is null or width > 0),
  height     integer check (height is null or height > 0),
  sort_order integer not null default 0 check (sort_order between 0 and 3),
  created_at timestamptz not null default now(),
  unique (post_id, sort_order)
);
create index if not exists lounge_images_post_idx on public.lounge_images (post_id, sort_order);

alter table public.lounge_images enable row level security;

drop policy if exists "lounge_images_public_read" on public.lounge_images;
create policy "lounge_images_public_read" on public.lounge_images
  for select to anon, authenticated using (true);

drop policy if exists "lounge_images_insert_own" on public.lounge_images;
create policy "lounge_images_insert_own" on public.lounge_images
  for insert to authenticated
  with check (
    author_id = auth.uid()
    and exists (
      select 1 from public.lounge_posts p
      where p.id = post_id and p.author_id = auth.uid()
    )
  );

drop policy if exists "lounge_images_delete_own" on public.lounge_images;
create policy "lounge_images_delete_own" on public.lounge_images
  for delete to authenticated using (author_id = auth.uid());

-- 글당 사진 4장 제한
create or replace function public.lounge_images_limit_4()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer;
begin
  select count(*) into v_count from public.lounge_images where post_id = new.post_id;
  if v_count >= 4 then
    raise exception 'lounge_images_max_4';
  end if;
  return new;
end;
$$;

drop trigger if exists lounge_images_limit_4 on public.lounge_images;
create trigger lounge_images_limit_4
  before insert on public.lounge_images
  for each row execute function public.lounge_images_limit_4();

-- ---------------------------------------------------------------
-- 6. lounge_reports — 게시글 신고 (누적 시 자동 숨김)
-- ---------------------------------------------------------------
create table if not exists public.lounge_reports (
  id          bigint generated always as identity primary key,
  post_id     uuid not null references public.lounge_posts(id) on delete cascade,
  reporter_id uuid not null references public.profiles(id) on delete cascade,
  reason      text not null check (char_length(reason) between 2 and 300),
  status      text not null default 'pending' check (status in ('pending','resolved')),
  resolved_at timestamptz,
  resolved_by uuid references public.profiles(id) on delete set null,
  created_at  timestamptz not null default now(),
  unique (post_id, reporter_id)
);
-- 2026-12-24 additive — 신고 처리 상태 (관리자 콘솔 · 17번 섹션)
alter table public.lounge_reports add column if not exists status text not null default 'pending';
alter table public.lounge_reports add column if not exists resolved_at timestamptz;
alter table public.lounge_reports add column if not exists resolved_by uuid
  references public.profiles(id) on delete set null;
create index if not exists lounge_reports_status_created_idx
  on public.lounge_reports (status, created_at desc);

alter table public.lounge_reports enable row level security;

drop policy if exists "lounge_reports_insert_own" on public.lounge_reports;
create policy "lounge_reports_insert_own" on public.lounge_reports
  for insert to authenticated with check (reporter_id = auth.uid());

drop policy if exists "lounge_reports_select_own" on public.lounge_reports;
create policy "lounge_reports_select_own" on public.lounge_reports
  for select to authenticated using (reporter_id = auth.uid());

-- 관리자 콘솔: 관리자는 모든 신고 열람 가능 (실서버 기존 정책과 동일)
drop policy if exists "lounge_reports_select_own_or_admin" on public.lounge_reports;
create policy "lounge_reports_select_own_or_admin" on public.lounge_reports
  for select to authenticated using (reporter_id = auth.uid() or public.is_admin());

-- ---------------------------------------------------------------
-- 7. chat_rooms — 1:1 채팅방 (라운지 글 · 광고주 business.bletter.kr 문의 공용)
-- ---------------------------------------------------------------
create table if not exists public.chat_rooms (
  id              uuid primary key default gen_random_uuid(),
  post_id         uuid references public.lounge_posts(id) on delete set null,
  room_type       text not null default 'lounge' check (room_type in ('lounge','business','direct','brand_proposal')),
  buyer_id        uuid not null references public.profiles(id) on delete cascade,
  seller_id       uuid not null references public.profiles(id) on delete cascade,
  contact_method  text not null default 'chat' check (contact_method in ('chat','instagram','openchat','email','other')),
  post_title      text,
  last_message    text,
  last_message_at timestamptz,
  buyer_unread    integer not null default 0 check (buyer_unread >= 0),
  seller_unread   integer not null default 0 check (seller_unread >= 0),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  check (buyer_id <> seller_id)
);
create index if not exists chat_rooms_buyer_idx on public.chat_rooms (buyer_id, last_message_at desc);
create index if not exists chat_rooms_seller_idx on public.chat_rooms (seller_id, last_message_at desc);
create unique index if not exists chat_rooms_post_pair_uidx
  on public.chat_rooms (post_id, buyer_id, seller_id) where post_id is not null;

alter table public.chat_rooms enable row level security;

drop policy if exists "chat_rooms_select_participant" on public.chat_rooms;
create policy "chat_rooms_select_participant" on public.chat_rooms
  for select to authenticated
  using (auth.uid() = buyer_id or auth.uid() = seller_id);

drop policy if exists "chat_rooms_insert_buyer" on public.chat_rooms;
create policy "chat_rooms_insert_buyer" on public.chat_rooms
  for insert to authenticated with check (auth.uid() = buyer_id);

drop policy if exists "chat_rooms_update_participant" on public.chat_rooms;
create policy "chat_rooms_update_participant" on public.chat_rooms
  for update to authenticated
  using (auth.uid() = buyer_id or auth.uid() = seller_id)
  with check (auth.uid() = buyer_id or auth.uid() = seller_id);

drop trigger if exists chat_rooms_set_updated_at on public.chat_rooms;
create trigger chat_rooms_set_updated_at
  before update on public.chat_rooms
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------
-- 8. chat_messages — 1:1 채팅 메시지
-- ---------------------------------------------------------------
create table if not exists public.chat_messages (
  id         bigint generated always as identity primary key,
  room_id    uuid not null references public.chat_rooms(id) on delete cascade,
  sender_id  uuid not null references public.profiles(id) on delete cascade,
  body       text not null check (char_length(body) between 1 and 2000),
  read_at    timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists chat_messages_room_created_idx on public.chat_messages (room_id, created_at asc);

alter table public.chat_messages enable row level security;

drop policy if exists "chat_messages_select_participant" on public.chat_messages;
create policy "chat_messages_select_participant" on public.chat_messages
  for select to authenticated
  using (
    exists (
      select 1 from public.chat_rooms r
      where r.id = room_id and (r.buyer_id = auth.uid() or r.seller_id = auth.uid())
    )
  );

drop policy if exists "chat_messages_insert_participant" on public.chat_messages;
create policy "chat_messages_insert_participant" on public.chat_messages
  for insert to authenticated
  with check (
    sender_id = auth.uid()
    and exists (
      select 1 from public.chat_rooms r
      where r.id = room_id and (r.buyer_id = auth.uid() or r.seller_id = auth.uid())
    )
  );

drop policy if exists "chat_messages_update_participant" on public.chat_messages;
create policy "chat_messages_update_participant" on public.chat_messages
  for update to authenticated
  using (
    exists (
      select 1 from public.chat_rooms r
      where r.id = room_id and (r.buyer_id = auth.uid() or r.seller_id = auth.uid())
    )
  )
  with check (
    exists (
      select 1 from public.chat_rooms r
      where r.id = room_id and (r.buyer_id = auth.uid() or r.seller_id = auth.uid())
    )
  );

drop policy if exists "chat_messages_delete_sender" on public.chat_messages;
create policy "chat_messages_delete_sender" on public.chat_messages
  for delete to authenticated using (sender_id = auth.uid());

-- 새 메시지가 오면 채팅방 미리보기·안읽음 수 자동 갱신
create or replace function public.chat_messages_after_insert()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  r public.chat_rooms%rowtype;
begin
  select * into r from public.chat_rooms where id = new.room_id;
  if not found then return new; end if;
  update public.chat_rooms
     set last_message    = left(new.body, 120),
         last_message_at = new.created_at,
         buyer_unread    = case when r.buyer_id  = new.sender_id then r.buyer_unread  else r.buyer_unread  + 1 end,
         seller_unread   = case when r.seller_id = new.sender_id then r.seller_unread else r.seller_unread + 1 end
   where id = new.room_id;
  return new;
end;
$$;

drop trigger if exists chat_messages_after_insert on public.chat_messages;
create trigger chat_messages_after_insert
  after insert on public.chat_messages
  for each row execute function public.chat_messages_after_insert();

-- ---------------------------------------------------------------
-- 9. push_subscriptions — 웹 푸시 구독 (sw.js push 핸들러로 전송)
-- ---------------------------------------------------------------
create table if not exists public.push_subscriptions (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.profiles(id) on delete cascade,
  endpoint   text not null unique,
  p256dh     text not null,
  auth       text not null,
  user_agent text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists push_subscriptions_user_idx on public.push_subscriptions (user_id);

alter table public.push_subscriptions enable row level security;

drop policy if exists "push_subscriptions_select_own" on public.push_subscriptions;
create policy "push_subscriptions_select_own" on public.push_subscriptions
  for select to authenticated using (user_id = auth.uid());

drop policy if exists "push_subscriptions_insert_own" on public.push_subscriptions;
create policy "push_subscriptions_insert_own" on public.push_subscriptions
  for insert to authenticated with check (user_id = auth.uid());

drop policy if exists "push_subscriptions_update_own" on public.push_subscriptions;
create policy "push_subscriptions_update_own" on public.push_subscriptions
  for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists "push_subscriptions_delete_own" on public.push_subscriptions;
create policy "push_subscriptions_delete_own" on public.push_subscriptions
  for delete to authenticated using (user_id = auth.uid());

drop trigger if exists push_subscriptions_set_updated_at on public.push_subscriptions;
create trigger push_subscriptions_set_updated_at
  before update on public.push_subscriptions
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------
-- 9-B. user_campaign_states — 지원 완료(목록 숨김 + 기록) · 내 지원 내역 (2026-12-24)
--   status = 'applied' : 지원 완료로 기록 + 협업 목록에서 숨김 (기본)
--   status = 'hidden'  : 숨김 해제 — 기록은 남기고 협업 목록에는 다시 표시
-- ---------------------------------------------------------------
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

alter table public.user_campaign_states enable row level security;
revoke all on table public.user_campaign_states from public;
revoke all on table public.user_campaign_states from anon;
grant select, insert, update, delete on table public.user_campaign_states to authenticated;
revoke truncate, references, trigger on table public.user_campaign_states from authenticated;
grant all on table public.user_campaign_states to service_role;

drop policy if exists "user_campaign_states_select_own" on public.user_campaign_states;
create policy "user_campaign_states_select_own" on public.user_campaign_states
  for select to authenticated using (auth.uid() = user_id);

drop policy if exists "user_campaign_states_insert_own" on public.user_campaign_states;
create policy "user_campaign_states_insert_own" on public.user_campaign_states
  for insert to authenticated with check (auth.uid() = user_id);

drop policy if exists "user_campaign_states_update_own" on public.user_campaign_states;
create policy "user_campaign_states_update_own" on public.user_campaign_states
  for update to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "user_campaign_states_delete_own" on public.user_campaign_states;
create policy "user_campaign_states_delete_own" on public.user_campaign_states
  for delete to authenticated using (auth.uid() = user_id);

-- ---------------------------------------------------------------
-- 10. Storage — 'lounge-images' 버킷 (공개 읽기 · 인증 사용자 본인 폴더 쓰기)
--     경로 규칙: lounge-images/<auth.uid()>/<post_id>/<file>.jpg
-- ---------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('lounge-images', 'lounge-images', true, 5242880, array['image/jpeg','image/png','image/webp'])
on conflict (id) do update
  set public = true,
      file_size_limit = 5242880,
      allowed_mime_types = array['image/jpeg','image/png','image/webp'];

drop policy if exists "lounge_images_storage_public_read" on storage.objects;
create policy "lounge_images_storage_public_read" on storage.objects
  for select to anon, authenticated
  using (bucket_id = 'lounge-images');

drop policy if exists "lounge_images_storage_insert_own" on storage.objects;
create policy "lounge_images_storage_insert_own" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'lounge-images'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "lounge_images_storage_update_own" on storage.objects;
create policy "lounge_images_storage_update_own" on storage.objects
  for update to authenticated
  using (bucket_id = 'lounge-images' and (storage.foldername(name))[1] = auth.uid()::text)
  with check (bucket_id = 'lounge-images' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "lounge_images_storage_delete_own" on storage.objects;
create policy "lounge_images_storage_delete_own" on storage.objects
  for delete to authenticated
  using (bucket_id = 'lounge-images' and (storage.foldername(name))[1] = auth.uid()::text);

-- ---------------------------------------------------------------
-- 11. Realtime — chat_messages · chat_rooms 실시간 수신 publication 등록
-- ---------------------------------------------------------------
alter table public.chat_messages replica identity full;
alter table public.chat_rooms replica identity full;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'chat_messages'
    ) then
      alter publication supabase_realtime add table public.chat_messages;
    end if;
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'chat_rooms'
    ) then
      alter publication supabase_realtime add table public.chat_rooms;
    end if;
  end if;
end $$;

-- ---------------------------------------------------------------
-- 12. RPC 함수 (security definer — 앱에서 sb.rpc(...) 로 호출)
-- ---------------------------------------------------------------
-- 12-1. 오늘의 레터 열기 (하루 1회 · 10~30P · 10P 중심 가중치 90/8/2% · 7일 연속 +100P)
create or replace function public.daily_checkin()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid    uuid := auth.uid();
  v_prof   public.profiles%rowtype;
  v_today  date := (now() at time zone 'Asia/Seoul')::date;
  v_min    integer := coalesce((select value from public.point_rules where key = 'daily_min'), 10);
  v_max    integer := greatest(v_min, coalesce((select value from public.point_rules where key = 'daily_max'), 30));
  v_mid    integer := v_min + (v_max - v_min) / 2;
  -- 가중치: 10P 90% · 20P 8% · 30P 2% (합이 0이면 v_min~v_max 균등 추첨으로 폴백)
  v_w10    integer := greatest(0, coalesce((select value from public.point_rules where key = 'daily_weight_10'), 90));
  v_w20    integer := greatest(0, coalesce((select value from public.point_rules where key = 'daily_weight_20'), 8));
  v_w30    integer := greatest(0, coalesce((select value from public.point_rules where key = 'daily_weight_30'), 2));
  v_total  integer;
  v_roll   integer;
  v_pick   integer;
  v_every  integer := greatest(1, coalesce((select value from public.point_rules where key = 'streak_bonus_every'), 7));
  v_bonus_rule integer := greatest(0, coalesce((select value from public.point_rules where key = 'streak_bonus'), 100));
  v_points integer;
  v_bonus  integer := 0;
  v_streak integer;
  v_balance integer;
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;
  select * into v_prof from public.profiles where id = v_uid for update;
  if not found then raise exception 'not_authenticated'; end if;

  if v_prof.last_checkin_date = v_today then
    return jsonb_build_object(
      'already_checked_in', true,
      'streak', v_prof.streak_count,
      'points_balance', v_prof.points
    );
  end if;

  if v_prof.last_checkin_date = v_today - 1 then
    v_streak := v_prof.streak_count + 1;
  else
    v_streak := 1;
  end if;

  v_total := v_w10 + v_w20 + v_w30;
  if v_total <= 0 then
    v_points := floor(random() * (v_max - v_min + 1) + v_min)::integer;
  else
    v_roll := floor(random() * v_total)::integer;
    if v_roll < v_w10 then
      v_pick := v_min;
    elsif v_roll < v_w10 + v_w20 then
      v_pick := v_mid;
    else
      v_pick := v_max;
    end if;
    v_points := least(greatest(v_pick, v_min), v_max);
  end if;
  if v_streak % v_every = 0 then v_bonus := v_bonus_rule; end if;
  v_balance := v_prof.points + v_points + v_bonus;

  update public.profiles
     set points = v_balance,
         streak_count = v_streak,
         last_checkin_date = v_today,
         updated_at = now()
   where id = v_uid;

  -- 포인트 내역: 출석 적립과 7일 보너스를 각각 별도 행으로 — 잔액 흐름이 누적 합과 일치
  insert into public.point_ledger (user_id, amount, balance_after, reason, memo)
  values (v_uid, v_points, v_prof.points + v_points, 'daily_checkin', '오늘의 레터 열기');
  if v_bonus > 0 then
    insert into public.point_ledger (user_id, amount, balance_after, reason, memo)
    values (v_uid, v_bonus, v_balance, 'streak_bonus', v_streak || '일 연속 출석 보너스');
  end if;

  return jsonb_build_object(
    'already_checked_in', false,
    'points', v_points,
    'bonus_points', v_bonus,
    'streak', v_streak,
    'points_balance', v_balance
  );
end;
$$;

-- 12-1-m. 기존 DB용 마이그레이션 — 오늘의 레터 보상 10~30P · 10P 중심(90/8/2%) · 7일 연속 +100P
--   이미 라운지가 열린 프로젝트는 이 12-1 블록(가중치 함수 + 아래 시드 갱신)을 SQL Editor에서 1회 실행.
--   LIVE DB에는 point_rules.note 열이 있을 수 있어 있으면 함께 채우고, 없으면 key/value만 넣는다.
--   같은 내용: supabase/migrations/2026-12-24_daily_checkin_10_30p_streak_100p.sql
do $$
begin
  if exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'point_rules' and column_name = 'note'
  ) then
    insert into public.point_rules (key, value, note) values
      ('daily_min', 10, '오늘의 레터 열기 최소 적립 (10P 단위)'),
      ('daily_max', 30, '오늘의 레터 열기 최대 적립 (10~30P · 10P 중심)'),
      ('daily_weight_10', 90, '오늘의 레터 10P 확률 가중치 (90%)'),
      ('daily_weight_20', 8, '오늘의 레터 20P 확률 가중치 (8%)'),
      ('daily_weight_30', 2, '오늘의 레터 30P 확률 가중치 (2%)'),
      ('streak_bonus_every', 7, '연속 출석 보너스 주기 (일)'),
      ('streak_bonus', 100, '7일 연속 출석 보너스 (+100P)')
    on conflict (key) do update set value = excluded.value, note = excluded.note;
  else
    insert into public.point_rules (key, value) values
      ('daily_min', 10),
      ('daily_max', 30),
      ('daily_weight_10', 90),
      ('daily_weight_20', 8),
      ('daily_weight_30', 2),
      ('streak_bonus_every', 7),
      ('streak_bonus', 100)
    on conflict (key) do update set value = excluded.value;
  end if;
  delete from public.point_rules
   where key in ('daily_weight_100', 'daily_weight_200', 'daily_weight_300');
end $$;

-- 12-2. 친구 초대 코드 적용
create or replace function public.apply_referral(p_code text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_me  public.profiles%rowtype;
  v_ref public.profiles%rowtype;
  v_invitee integer := coalesce((select value from public.point_rules where key = 'referral_bonus_invitee'), 1000);
  v_inviter integer := coalesce((select value from public.point_rules where key = 'referral_bonus_inviter'), 1000);
  v_bal_invitee integer;
  v_bal_inviter integer;
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;
  select * into v_me from public.profiles where id = v_uid for update;
  if not found or v_me.referred_by is not null then
    return jsonb_build_object('ok', false, 'error', 'already_referred');
  end if;
  select * into v_ref from public.profiles where upper(invite_code) = upper(trim(coalesce(p_code, ''))) for update;
  if not found or v_ref.id = v_uid then
    return jsonb_build_object('ok', false, 'error', 'invalid_code');
  end if;

  v_bal_invitee := v_me.points + v_invitee;
  v_bal_inviter := v_ref.points + v_inviter;

  update public.profiles set points = v_bal_invitee, referred_by = v_ref.id, updated_at = now() where id = v_uid;
  update public.profiles set points = v_bal_inviter, updated_at = now() where id = v_ref.id;

  insert into public.point_ledger (user_id, amount, balance_after, reason, memo)
  values (v_uid, v_invitee, v_bal_invitee, 'referral_bonus', '친구 초대 보상');
  insert into public.point_ledger (user_id, amount, balance_after, reason, memo)
  values (v_ref.id, v_inviter, v_bal_inviter, 'referral_bonus', '친구 초대 보상');

  return jsonb_build_object('ok', true, 'invitee_points', v_invitee, 'inviter_points', v_inviter);
end;
$$;

-- 12-3. 글 끌어올리기 (100P · 본인 글 · open 상태만)
create or replace function public.bump_lounge_post(p_post_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_post public.lounge_posts%rowtype;
  v_fee integer := coalesce((select value from public.point_rules where key = 'fee_bump'), 100);
  v_bal integer;
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;
  select * into v_post from public.lounge_posts where id = p_post_id for update;
  if not found then raise exception 'post_not_found'; end if;
  if v_post.author_id <> v_uid then raise exception 'not_author'; end if;
  if v_post.status <> 'open' then raise exception 'post_not_open'; end if;

  update public.profiles
     set points = points - v_fee, updated_at = now()
   where id = v_uid and points >= v_fee
  returning points into v_bal;
  if v_bal is null then raise exception 'insufficient_points'; end if;

  update public.lounge_posts set bumped_at = now(), updated_at = now() where id = p_post_id;
  insert into public.point_ledger (user_id, amount, balance_after, reason, memo)
  values (v_uid, -v_fee, v_bal, 'post_bump', '글 끌어올리기');

  return jsonb_build_object('ok', true, 'fee', v_fee, 'points_balance', v_bal);
end;
$$;

-- 12-4. 글 신고 (본인 글 불가 · 1인 1회 · 누적 3건이면 자동 숨김)
create or replace function public.report_lounge_post(p_post_id uuid, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_post public.lounge_posts%rowtype;
  v_threshold integer := coalesce((select value from public.point_rules where key = 'report_hide_threshold'), 3);
  v_count integer;
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;
  if char_length(trim(coalesce(p_reason, ''))) < 2 then raise exception 'reason_required'; end if;
  select * into v_post from public.lounge_posts where id = p_post_id for update;
  if not found then raise exception 'post_not_found'; end if;
  if v_post.author_id = v_uid then raise exception 'cannot_report_own_post'; end if;
  if exists (select 1 from public.lounge_reports where post_id = p_post_id and reporter_id = v_uid) then
    raise exception 'already_reported';
  end if;

  insert into public.lounge_reports (post_id, reporter_id, reason)
  values (p_post_id, v_uid, trim(p_reason));

  v_count := v_post.report_count + 1;
  update public.lounge_posts
     set report_count = v_count,
         status = case when v_count >= v_threshold then 'hidden' else status end,
         updated_at = now()
   where id = p_post_id;

  return jsonb_build_object('ok', true, 'report_count', v_count, 'hidden', v_count >= v_threshold);
end;
$$;

-- ---------------------------------------------------------------
-- 12-5. 기존 DB용 마이그레이션 — 글쓰기 수수료 전 카테고리 10P 통일 · 동행·촬영 보상 0P 이상 자유
--   이미 라운지가 열린 프로젝트는 이 블록을 SQL Editor에서 1회 실행하면
--   point_rules(수수료 10P) · CHECK(reward_points >= 0) · 글쓰기 트리거가 함께 갱신됩니다.
--   LIVE DB에는 point_rules.note 열이 있을 수 있어 있으면 함께 채우고, 없으면 key/value만 넣는다.
-- ---------------------------------------------------------------
do $$
begin
  if exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'point_rules' and column_name = 'note'
  ) then
    insert into public.point_rules (key, value, note) values
      ('fee_post_together', 10, '동행·촬영 글 작성 수수료 (전 카테고리 10P 통일)'),
      ('fee_post_swap', 10, '교환·쉐어 글 작성 수수료 (전 카테고리 10P 통일)'),
      ('fee_post_daily', 10, '라운지 톡 · 일상 글 작성 수수료 (전 카테고리 10P 통일)'),
      ('fee_post_talk', 10, '라운지 톡 · 자유 글 작성 수수료 (전 카테고리 10P 통일)')
    on conflict (key) do update set value = excluded.value, note = excluded.note;
  else
    insert into public.point_rules (key, value) values
      ('fee_post_together', 10),
      ('fee_post_swap', 10),
      ('fee_post_daily', 10),
      ('fee_post_talk', 10)
    on conflict (key) do update set value = excluded.value;
  end if;
end $$;

-- 옛 규칙(0P 또는 1,000P 이상) 제거 → 0P 이상 자유
alter table public.lounge_posts drop constraint if exists lounge_posts_together_reward_rule;
alter table public.lounge_posts
  add constraint lounge_posts_together_reward_rule
  check (category <> 'together' or reward_points >= 0) not valid;

-- 글 작성 트리거 함수 갱신 (수수료 10P 통일 · 동행·촬영 reward_points >= 0)
create or replace function public.lounge_posts_before_insert()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid  uuid := auth.uid();
  v_fee  integer := 0;
  v_bal  integer;
begin
  if v_uid is null or new.author_id <> v_uid then
    raise exception 'not_authenticated';
  end if;

  if new.category = 'together' then
    v_fee := coalesce((select value from public.point_rules where key = 'fee_post_together'), 10);
  elsif new.category = 'swap' then
    v_fee := coalesce((select value from public.point_rules where key = 'fee_post_swap'), 10);
    if not coalesce(new.swap_allowed, false) then
      raise exception 'lounge_swap_requires_ack';
    end if;
  elsif new.category = 'daily' then
    v_fee := coalesce((select value from public.point_rules where key = 'fee_post_daily'), 10);
  elsif new.category = 'talk' then
    v_fee := coalesce((select value from public.point_rules where key = 'fee_post_talk'), 10);
  end if;

  if new.category <> 'together' and coalesce(new.reward_points, 0) > 0 then
    raise exception 'lounge_reward_only_together';
  end if;

  -- 동행·촬영: 0P(무료 품앗이)부터 자유 — 0P 미만(음수)만 차단
  if new.category = 'together' and coalesce(new.reward_points, 0) < 0 then
    raise exception 'lounge_together_reward_negative';
  end if;

  update public.profiles
     set points = points - v_fee - coalesce(new.reward_points, 0), updated_at = now()
   where id = v_uid and points >= v_fee + coalesce(new.reward_points, 0)
  returning points into v_bal;

  if v_bal is null then
    raise exception 'insufficient_points';
  end if;

  if v_fee > 0 then
    insert into public.point_ledger (user_id, amount, balance_after, reason, memo)
    values (v_uid, -v_fee, v_bal + coalesce(new.reward_points, 0), 'post_fee', '라운지 글 작성 수수료');
  end if;
  if coalesce(new.reward_points, 0) > 0 then
    insert into public.point_ledger (user_id, amount, balance_after, reason, memo)
    values (v_uid, -new.reward_points, v_bal, 'reward_escrow', '보상 에스크로');
    new.escrow_points := new.reward_points;
  else
    new.escrow_points := 0;
  end if;

  new.status := 'open';
  new.report_count := 0;
  new.bumped_at := now();
  return new;
end;
$$;

drop trigger if exists lounge_posts_before_insert on public.lounge_posts;
create trigger lounge_posts_before_insert
  before insert on public.lounge_posts
  for each row execute function public.lounge_posts_before_insert();

-- ---------------------------------------------------------------
-- 13. 권한 (anon · authenticated)
-- ---------------------------------------------------------------
grant usage on schema public to anon, authenticated;
grant select on public.profiles to authenticated;
grant insert, update on public.profiles to authenticated;
grant select on public.point_rules to anon, authenticated;
grant select on public.point_ledger to authenticated;
grant select, insert, update, delete on public.lounge_posts to authenticated;
grant select on public.lounge_posts to anon;
grant select on public.lounge_images to anon, authenticated;
grant insert, delete on public.lounge_images to authenticated;
grant select, insert on public.lounge_reports to authenticated;
grant select, insert, update on public.chat_rooms to authenticated;
grant select, insert, update, delete on public.chat_messages to authenticated;
grant select, insert, update, delete on public.push_subscriptions to authenticated;
grant select, insert, update, delete on public.user_campaign_states to authenticated;
grant execute on function public.daily_checkin() to authenticated;
grant execute on function public.apply_referral(text) to authenticated;
grant execute on function public.bump_lounge_post(uuid) to authenticated;
grant execute on function public.report_lounge_post(uuid, text) to authenticated;

-- ---------------------------------------------------------------
-- 14. Web Push — send-push Edge Function (chat_messages INSERT 웹훅)
--     - Edge Function `send-push` 은 service_role 키로 profiles · chat_rooms ·
--       push_subscriptions 를 읽고 만료 구독(404/410)을 지웁니다.
--     - 대시보드 Integrations → Database Webhooks 에서 "chat_messages_send_push"
--       (public.chat_messages · INSERT → Edge Function send-push) 를 한 번 만듭니다.
--       ※ 인증 헤더는 대시보드가 자동으로 채우므로 소스에 비밀키를 적지 않습니다.
-- ---------------------------------------------------------------
grant usage on schema public to service_role;
grant select on public.profiles to service_role;
grant select on public.chat_rooms to service_role;
grant select, delete on public.push_subscriptions to service_role;

-- ---------------------------------------------------------------
-- 15. 2026-12-24 additive — 1:1 채팅 탭 분리(라운지 | 협업 제안) + 브랜드 협업 제안 받기 프로필
--     · chat_rooms.room_type CHECK 에 'brand_proposal' 추가 (기존 값 lounge/business/direct 유지)
--     · creator_brand_profiles — 본인만 SELECT/INSERT/UPDATE (RLS) · anon 권한 전부 회수
--     · 실명·전화번호·이메일 컬럼 없음 — 2단계 business.bletter.kr 공개용 뷰는 별도 설계
--     · 전체 이력: supabase/migrations/2026-12-24_chat_tabs_and_creator_brand_profiles.sql
-- ---------------------------------------------------------------
alter table public.chat_rooms drop constraint if exists chat_rooms_room_type_check;
alter table public.chat_rooms
  add constraint chat_rooms_room_type_check
  check (room_type in ('lounge', 'business', 'direct', 'brand_proposal'));

create index if not exists chat_rooms_type_buyer_idx
  on public.chat_rooms (room_type, buyer_id, last_message_at desc);
create index if not exists chat_rooms_type_seller_idx
  on public.chat_rooms (room_type, seller_id, last_message_at desc);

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

-- ---------------------------------------------------------------
-- 16. 관리자 대시보드 (bletter.kr/admin.html) — 2026-12-24 additive
--   · 권한 판정은 public.is_admin() (= profiles.role = 'admin', 실서버 기존 함수)만 사용
--   · admin_list_members() : SECURITY DEFINER · 첫 줄 is_admin() 가드 → 아니면 'forbidden'
--     auth.users + profiles + creator_brand_profiles LEFT JOIN · 최신 가입순
--     revoke all from public, anon → grant execute to authenticated
--   · brand_inquiries : 관리자만 SELECT (brand_inquiries_select_admin · authenticated SELECT 권한 추가)
--     기존 anon INSERT 전용 정책은 그대로 — anon·일반 회원 SELECT는 차단
--   · creator_brand_profiles : 관리자 SELECT 정책 추가 (기존 본인 정책 유지)
--   ※ 실제 적용 파일: supabase/migrations/2026-12-24_admin_dashboard_rpc.sql
-- ---------------------------------------------------------------
create or replace function public.admin_list_members()
returns table (
  user_id uuid, email text, nickname text, role text, points_balance integer,
  referral_code text, referred_by uuid, created_at timestamptz, last_sign_in_at timestamptz,
  accept_brand_proposals boolean, categories text[], regions text[], portfolio_urls text[], rate_range text
)
language plpgsql stable security definer set search_path = public, auth
as $$
begin
  if not public.is_admin() then raise exception 'forbidden'; end if;
  return query
  select u.id, u.email::text, p.nickname, coalesce(p.role, 'member'), coalesce(p.points, 0),
         p.referral_code, p.referred_by, coalesce(p.created_at, u.created_at), u.last_sign_in_at,
         coalesce(c.accept_brand_proposals, false), coalesce(c.categories, '{}'::text[]),
         coalesce(c.regions, '{}'::text[]), coalesce(c.portfolio_urls, '{}'::text[]),
         coalesce(c.rate_range, '')
  from auth.users u
  left join public.profiles p on p.id = u.id
  left join public.creator_brand_profiles c on c.user_id = u.id
  order by coalesce(p.created_at, u.created_at) desc nulls last;
end;
$$;
revoke all on function public.admin_list_members() from public;
revoke all on function public.admin_list_members() from anon;
grant execute on function public.admin_list_members() to authenticated;
grant execute on function public.admin_list_members() to service_role;

drop policy if exists "brand_inquiries_select_admin" on public.brand_inquiries;
create policy "brand_inquiries_select_admin" on public.brand_inquiries
  for select to authenticated using (public.is_admin());
grant select on public.brand_inquiries to authenticated;

drop policy if exists "creator_brand_profiles_select_admin" on public.creator_brand_profiles;
create policy "creator_brand_profiles_select_admin" on public.creator_brand_profiles
  for select to authenticated using (public.is_admin());

-- ---------------------------------------------------------------
-- 17. 관리자 콘솔 전체 운영 기능 확장 (bletter.kr/admin.html) — 2026-12-24 additive
--   · brand_inquiries : admin_memo · updated_at · status CHECK ('new','replied','active','done','hold')
--   · lounge_reports  : status('pending','resolved') · resolved_at · resolved_by (6번 섹션에도 반영)
--   · 신규 RPC 5종 — 모두 SECURITY DEFINER · 첫 줄 is_admin() → 'forbidden'
--     admin_adjust_points(target_user_id, delta, reason) / admin_update_brand_inquiry(inquiry_id, new_status, memo)
--     admin_list_ledger(p_limit) / admin_set_post_visibility(p_post_id, p_hidden) / admin_resolve_report(p_report_id, p_resolved)
--   ※ 실제 적용 파일: supabase/migrations/2026-12-24_admin_console_full.sql
-- ---------------------------------------------------------------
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

  v_balance := public._ledger_apply(
    target_user_id,
    delta,
    case when delta > 0 then 'admin_grant' else 'admin_adjust' end,
    'admin',
    auth.uid()::text,
    v_reason
  );

  return jsonb_build_object('ok', true, 'user_id', target_user_id, 'delta', delta, 'points_balance', v_balance);
end;
$$;
revoke all on function public.admin_adjust_points(uuid, integer, text) from public;
revoke all on function public.admin_adjust_points(uuid, integer, text) from anon;
grant execute on function public.admin_adjust_points(uuid, integer, text) to authenticated;
grant execute on function public.admin_adjust_points(uuid, integer, text) to service_role;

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
  if v_status not in ('new', 'replied', 'active', 'done', 'hold') then raise exception 'invalid_status'; end if;
  if char_length(v_memo) > 500 then raise exception 'memo_too_long'; end if;

  update public.brand_inquiries
     set status = v_status, admin_memo = v_memo, updated_at = now()
   where id = inquiry_id
  returning * into v_row;
  if not found then raise exception 'inquiry_not_found'; end if;

  return jsonb_build_object('ok', true, 'id', v_row.id, 'status', v_row.status, 'admin_memo', v_row.admin_memo, 'updated_at', v_row.updated_at);
end;
$$;
revoke all on function public.admin_update_brand_inquiry(uuid, text, text) from public;
revoke all on function public.admin_update_brand_inquiry(uuid, text, text) from anon;
grant execute on function public.admin_update_brand_inquiry(uuid, text, text) to authenticated;
grant execute on function public.admin_update_brand_inquiry(uuid, text, text) to service_role;

create or replace function public.admin_list_ledger(p_limit integer default 100)
returns table (
  id bigint, user_id uuid, nickname text, email text, amount integer, balance_after integer,
  reason text, memo text, ref_type text, ref_id text, created_at timestamptz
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
  select l.id, l.user_id, p.nickname, u.email::text, l.amount, l.balance_after, l.reason, l.memo, l.ref_type, l.ref_id, l.created_at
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

create or replace function public.admin_set_post_visibility(p_post_id uuid, p_hidden boolean)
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

  update public.lounge_posts set status = v_new, updated_at = now() where id = p_post_id;
  return jsonb_build_object('ok', true, 'post_id', p_post_id, 'previous_status', v_old, 'status', v_new, 'unchanged', false);
end;
$$;
revoke all on function public.admin_set_post_visibility(uuid, boolean) from public;
revoke all on function public.admin_set_post_visibility(uuid, boolean) from anon;
grant execute on function public.admin_set_post_visibility(uuid, boolean) to authenticated;
grant execute on function public.admin_set_post_visibility(uuid, boolean) to service_role;

create or replace function public.admin_resolve_report(p_report_id bigint, p_resolved boolean default true)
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

  return jsonb_build_object('ok', true, 'report_id', v_row.id, 'status', v_row.status, 'resolved_at', v_row.resolved_at);
end;
$$;
revoke all on function public.admin_resolve_report(bigint, boolean) from public;
revoke all on function public.admin_resolve_report(bigint, boolean) from anon;
grant execute on function public.admin_resolve_report(bigint, boolean) to authenticated;
grant execute on function public.admin_resolve_report(bigint, boolean) to service_role;

-- 끝.


-- ---------------------------------------------------------------
-- 18. 사칭 방지 — 예약 닉네임 금지 목록 (2026-12-24 additive)
--   · 가입 시 이메일 앞부분으로 자동 발급되거나 닉네임으로 입력된 이름이
--     예약 목록과 같으면(대소문자 무시) 뒤에 숫자를 붙여 발급한다 (예: admin → admin1)
--   · 이미 사용 중인 이름이면 숫자를 올려 비어 있는 이름을 찾는다
--   · 기존 회원의 닉네임은 건드리지 않는다 (profiles INSERT에서만 검사)
--   ※ 실제 적용 파일: supabase/migrations/2026-12-24_reserved_nicknames.sql
-- ---------------------------------------------------------------
create or replace function public.profiles_reserved_nickname()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_base text;
  v_n integer := 1;
begin
  if lower(btrim(new.nickname)) in ('xxyena', 'yexna', 'yetable', 'arsxye', 'bletter', 'admin', '운영자', '브레터') then
    v_base := btrim(new.nickname);
    loop
      new.nickname := left(v_base, 20 - char_length(v_n::text)) || v_n::text;
      exit when not exists (
        select 1 from public.profiles where lower(nickname) = lower(new.nickname)
      );
      v_n := v_n + 1;
    end loop;
  end if;
  return new;
end;
$$;
drop trigger if exists profiles_reserved_nickname on public.profiles;
create trigger profiles_reserved_nickname
  before insert on public.profiles
  for each row execute function public.profiles_reserved_nickname();
