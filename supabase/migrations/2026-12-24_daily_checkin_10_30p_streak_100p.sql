-- =========================================================
-- 2026-12-24 오늘의 레터 열기 보상 10~30P · 7일 연속 출석 보너스 100P
--   - 일일 출석: 100~300P → 10~30P (10P 90% · 20P 8% · 30P 2%)
--   - 7일 연속 출석 보너스: 1,000P → 100P
--   - 가입 보너스(signup_bonus 1,000P) · 추천인 보너스(referral_bonus 1,000P) ·
--     글쓰기 수수료(fee_post_* 10P) · 끌어올리기(fee_bump 100P)는 변경하지 않는다.
--   - 부수 수정: 7일 보너스 지급 시 daily_checkin 원장 행이 보너스를 함께 포함해
--     point_ledger 합계가 실제 잔액보다 100P(보너스)만큼 더 크게 남던 오류 수정
--     → 출석 적립(v_points)과 보너스(v_bonus)를 각각 정확한 잔액으로 따로 기록.
-- =========================================================

-- 1) daily_checkin() 재정의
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

grant execute on function public.daily_checkin() to authenticated;

-- 2) point_rules 갱신 (LIVE DB에는 note 열이 있을 수 있어 있으면 함께 채운다)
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
  -- 구버전 가중치 키(100/200/300P) 제거 — 잔존 참조 없음
  delete from public.point_rules
   where key in ('daily_weight_100', 'daily_weight_200', 'daily_weight_300');
end $$;
