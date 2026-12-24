-- =============================================================
-- 사칭 방지 — 예약 닉네임 금지 목록 (2026-12-24)
-- ▶ 적용 방법: Supabase 대시보드 → SQL Editor → New query 에 이 파일 전체를 붙여 넣고 Run
--   (여러 번 실행해도 안전 — create or replace / drop trigger if exists)
-- ▶ 동작
--   · 가입 시 이메일 앞부분으로 자동 발급되거나(handle_new_user) 닉네임으로 입력된 이름이
--     예약 목록과 같으면(대소문자 무시) 뒤에 숫자를 붙여 발급한다 (예: admin → admin1)
--   · 이미 사용 중인 이름이면 숫자를 올려 비어 있는 이름을 찾는다 (예: admin1 사용 중 → admin2)
--   · 기존 회원의 닉네임은 건드리지 않는다 (profiles INSERT에서만 검사)
--   · 같은 내용: supabase/schema.sql 18번 섹션
-- =============================================================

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
