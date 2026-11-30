-- 송금(선물하기 / 빌려주기) 서버 쪽. Supabase SQL 편집기에 통째로 붙여넣고 한 번 실행하면 돼.
-- 여러 번 실행해도 괜찮아(이미 있으면 건너뜀).
--
-- 구조
--   casino_credits : "받을 돈 우편함". 선물, 대출금 지급, 상환금, 환불이 전부 여기에 쌓이고,
--                    받는 사람이 접속해 있으면 casino_collect 가 한 번만 꺼내서 지갑에 넣어준다.
--   casino_loans   : 대출 제안/진행 내역. 상태 offered → active → repaid, 또는 rejected / cancelled / expired
--
-- 이자: 한 시간(1시간 단위)마다 "남은 원금 × 시간당 이자율" 이 붙는 단순 이자. 시작한 시간은 1시간으로 쳐서(올림) 받자마자 갚아도 1시간치가 붙어.
-- 이자율은 만분율(bp)로 저장해 (100bp = 1%). 한 시간에 0.01% ~ 100%.
-- 상환은 이자부터 먼저 갚고 남은 돈이 원금을 줄여. 일부만 갚아도 돼.
-- 인증은 기존 함수들(casino_save 등)과 똑같이 player_id 를 아는 사람 = 그 계정이야.

create extension if not exists pgcrypto;

create table if not exists casino_credits (
  id         bigserial primary key,
  to_id      uuid not null,                       -- 받는 사람 player_id
  amount     bigint not null check (amount > 0),
  kind       text not null,                       -- gift | loan_in | repay | refund
  note       text not null default '',            -- 화면에 보여줄 한 줄
  req        uuid,                                -- 같은 요청이 두 번 들어와도 한 번만 처리하는 열쇠
  created_at timestamptz not null default now(),
  collected  boolean not null default false
);
create index if not exists casino_credits_to on casino_credits (to_id) where not collected;
create unique index if not exists casino_credits_req on casino_credits (req, kind, to_id) where req is not null;

create table if not exists casino_loans (
  id            bigserial primary key,
  req           uuid unique,                      -- 제안을 만든 요청 (재시도해도 한 건만)
  lender_id     uuid not null,
  lender_name   text not null,
  borrower_id   uuid not null,
  borrower_name text not null,
  principal     bigint not null check (principal > 0),     -- 처음 빌린 돈
  rate_bp       int    not null check (rate_bp between 1 and 10000),   -- 시간당 이자율 (100 = 1%)
  principal_left bigint not null,                 -- 아직 못 갚은 원금
  interest_owed  bigint not null default 0,       -- 이미 붙었는데 못 갚은 이자
  hours_billed   int    not null default 0,       -- 이자를 붙인 시간 수
  status        text not null default 'offered',
  created_at    timestamptz not null default now(),
  accepted_at   timestamptz,
  closed_at     timestamptz
);
create index if not exists casino_loans_b on casino_loans (borrower_id);
create index if not exists casino_loans_l on casino_loans (lender_id);

-- 테이블은 함수로만 만지게 한다 (직접 읽기/쓰기 막음)
alter table casino_credits enable row level security;
alter table casino_loans   enable row level security;

-- ---------------------------------------------------------------- 내부 도우미
create or replace function casino__acct(p_player_id uuid)
returns table (username text, name text) language sql security definer set search_path = public as $$
  select a.username::text, coalesce(a.name, a.username)::text from casino_accounts a where a.player_id = p_player_id limit 1;
$$;

create or replace function casino__put(p_to uuid, p_amount bigint, p_kind text, p_note text, p_req uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_amount <= 0 then return; end if;
  insert into casino_credits (to_id, amount, kind, note, req) values (p_to, p_amount, p_kind, p_note, p_req)
  on conflict do nothing;
end $$;

-- 지금까지 붙었어야 하는 이자 시간 수 (시작한 시간도 1시간: 받는 순간 1시간)
create or replace function casino__hours(p_accepted timestamptz)
returns int language sql stable as $$
  select floor(extract(epoch from (now() - p_accepted)) / 3600)::int + 1;
$$;

-- 대출 한 건의 "지금 기준" 이자/갚을 돈 (저장하지 않고 계산만)
create or replace function casino__owed(l casino_loans)
returns table (interest bigint, total bigint) language plpgsql stable as $$
declare h int; per bigint;
begin
  if l.status <> 'active' then interest := 0; total := 0; return next; return; end if;
  h := greatest(casino__hours(l.accepted_at) - l.hours_billed, 0);
  per := floor(l.principal_left::numeric * l.rate_bp / 10000)::bigint;
  interest := l.interest_owed + per * h;
  total := l.principal_left + interest;
  return next;
end $$;

-- 화면에 내려줄 모양
create or replace function casino__loan_json(l casino_loans)
returns jsonb language plpgsql stable as $$
declare o record;
begin
  select * into o from casino__owed(l);
  return jsonb_build_object(
    'id', l.id, 'lender', l.lender_name, 'borrower', l.borrower_name,
    'principal', l.principal, 'rate_bp', l.rate_bp, 'status', l.status,
    'principal_left', l.principal_left, 'interest', o.interest, 'total', o.total,
    'created_at', l.created_at, 'accepted_at', l.accepted_at, 'closed_at', l.closed_at,
    'next_hour_at', case when l.status = 'active'
        then l.accepted_at + make_interval(hours => casino__hours(l.accepted_at)) end);
end $$;

-- ---------------------------------------------------------------- 받는 사람 확인
create or replace function casino_lookup(p_username text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare a record;
begin
  select * into a from casino_accounts where username = lower(trim(p_username)) limit 1;
  if not found then return null; end if;
  return jsonb_build_object('username', a.username, 'name', coalesce(a.name, a.username));
end $$;

-- ---------------------------------------------------------------- 선물하기
-- 보내는 사람 지갑에서는 클라이언트가 먼저 뺀다. 서버는 받는 사람 우편함에 넣기만 한다.
create or replace function casino_gift(p_player_id uuid, p_to text, p_amount bigint, p_req uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare me record; t record;
begin
  if p_amount is null or p_amount < 1 or p_amount > 1000000000000 then raise exception 'bad amount'; end if;
  select * into me from casino__acct(p_player_id);
  if me.username is null then raise exception 'no account'; end if;
  select * into t from casino_accounts where username = lower(trim(p_to)) limit 1;
  if not found then raise exception 'no such user'; end if;
  if t.player_id = p_player_id then raise exception 'self'; end if;
  perform casino__put(t.player_id, p_amount, 'gift', me.name || '님이 선물을 보냈어', p_req);
  return jsonb_build_object('ok', true, 'to', coalesce(t.name, t.username));
end $$;

-- ---------------------------------------------------------------- 빌려주기: 제안
-- 빌려줄 돈은 제안하는 순간 보내는 사람 지갑에서 빠지고(에스크로), 거절/취소/만료되면 돌아온다.
create or replace function casino_loan_offer(p_player_id uuid, p_to text, p_amount bigint, p_rate_bp int, p_req uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare me record; t record; l casino_loans;
begin
  if p_amount is null or p_amount < 1 or p_amount > 1000000000000 then raise exception 'bad amount'; end if;
  if p_rate_bp is null or p_rate_bp < 1 or p_rate_bp > 10000 then raise exception 'bad rate'; end if;
  select * into me from casino__acct(p_player_id);
  if me.username is null then raise exception 'no account'; end if;
  select * into t from casino_accounts where username = lower(trim(p_to)) limit 1;
  if not found then raise exception 'no such user'; end if;
  if t.player_id = p_player_id then raise exception 'self'; end if;
  -- 같은 요청이 다시 오면 이미 만든 걸 돌려줌
  select * into l from casino_loans where req = p_req;
  if found then return casino__loan_json(l); end if;
  if (select count(*) from casino_loans where lender_id = p_player_id and borrower_id = t.player_id and status = 'offered') >= 3 then
    raise exception 'too many offers';
  end if;
  insert into casino_loans (req, lender_id, lender_name, borrower_id, borrower_name, principal, rate_bp, principal_left)
  values (p_req, p_player_id, me.name, t.player_id, coalesce(t.name, t.username), p_amount, p_rate_bp, p_amount)
  returning * into l;
  return casino__loan_json(l);
end $$;

-- 제안 취소 (빌려주는 사람)
create or replace function casino_loan_cancel(p_player_id uuid, p_loan_id bigint)
returns jsonb language plpgsql security definer set search_path = public as $$
declare l casino_loans;
begin
  select * into l from casino_loans where id = p_loan_id and lender_id = p_player_id for update;
  if not found then raise exception 'no loan'; end if;
  if l.status <> 'offered' then return casino__loan_json(l); end if;     -- 이미 정해졌으면 그대로 알려줌
  update casino_loans set status = 'cancelled', closed_at = now() where id = l.id returning * into l;
  perform casino__put(l.lender_id, l.principal, 'refund', l.borrower_name || '님께 한 제안을 취소해서 돌려받았어', gen_random_uuid());
  return casino__loan_json(l);
end $$;

-- 수락 / 거절 (빌리는 사람)
create or replace function casino_loan_answer(p_player_id uuid, p_loan_id bigint, p_accept boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare l casino_loans;
begin
  select * into l from casino_loans where id = p_loan_id and borrower_id = p_player_id for update;
  if not found then raise exception 'no loan'; end if;
  if l.status <> 'offered' then return casino__loan_json(l); end if;
  if l.created_at < now() - interval '24 hours' then          -- 24시간 지난 제안은 자동 만료
    update casino_loans set status = 'expired', closed_at = now() where id = l.id returning * into l;
    perform casino__put(l.lender_id, l.principal, 'refund', l.borrower_name || '님이 24시간 안에 답하지 않아 돌려받았어', gen_random_uuid());
    return casino__loan_json(l);
  end if;
  if p_accept then
    update casino_loans set status = 'active', accepted_at = now(), hours_billed = 0 where id = l.id returning * into l;
    perform casino__put(l.borrower_id, l.principal, 'loan_in', l.lender_name || '님에게 빌렸어', gen_random_uuid());
  else
    update casino_loans set status = 'rejected', closed_at = now() where id = l.id returning * into l;
    perform casino__put(l.lender_id, l.principal, 'refund', l.borrower_name || '님이 빌리기를 거절해서 돌려받았어', gen_random_uuid());
  end if;
  return casino__loan_json(l);
end $$;

-- 갚기 (빌린 사람). 클라이언트가 p_amount 를 지갑에서 먼저 빼고 부른다.
-- 갚을 돈보다 많이 보냈으면 남는 만큼은 서버가 되돌려준다(refund).
create or replace function casino_loan_repay(p_player_id uuid, p_loan_id bigint, p_amount bigint, p_req uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare l casino_loans; o record; per bigint; h int; pay bigint; left_ bigint; to_int bigint; to_pri bigint;
begin
  if p_amount is null or p_amount < 1 then raise exception 'bad amount'; end if;
  -- 같은 요청이 다시 오면 처리하지 않고 현재 상태만 돌려줌
  if exists (select 1 from casino_credits where req = p_req and kind = 'repay') then
    select * into l from casino_loans where id = p_loan_id;
    return casino__loan_json(l) || jsonb_build_object('paid', 0, 'dup', true);
  end if;
  select * into l from casino_loans where id = p_loan_id and borrower_id = p_player_id for update;
  if not found then raise exception 'no loan'; end if;
  if l.status <> 'active' then raise exception 'not active'; end if;
  -- 지금까지의 이자를 먼저 붙인다
  h := greatest(casino__hours(l.accepted_at) - l.hours_billed, 0);
  per := floor(l.principal_left::numeric * l.rate_bp / 10000)::bigint;
  l.interest_owed := l.interest_owed + per * h;
  l.hours_billed := l.hours_billed + h;
  pay := least(p_amount, l.principal_left + l.interest_owed);
  to_int := least(pay, l.interest_owed);
  to_pri := pay - to_int;
  l.interest_owed := l.interest_owed - to_int;
  l.principal_left := l.principal_left - to_pri;
  if l.principal_left = 0 and l.interest_owed = 0 then
    l.status := 'repaid'; l.closed_at := now();
  end if;
  update casino_loans set interest_owed = l.interest_owed, hours_billed = l.hours_billed,
         principal_left = l.principal_left, status = l.status, closed_at = l.closed_at where id = l.id;
  perform casino__put(l.lender_id, pay, 'repay',
    l.borrower_name || '님이 ' || to_char(pay, 'FM999,999,999,999,999') || ' 갚았어' ||
    case when l.status = 'repaid' then ' (다 갚음)' else '' end, p_req);
  if p_amount > pay then
    perform casino__put(p_player_id, p_amount - pay, 'refund', '갚을 돈보다 많이 보낸 만큼 돌려받았어', p_req);
  end if;
  select * into l from casino_loans where id = l.id;
  return casino__loan_json(l) || jsonb_build_object('paid', pay);
end $$;

-- ---------------------------------------------------------------- 내 대출 목록
create or replace function casino_loans_mine(p_player_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare l casino_loans; out jsonb := '[]'::jsonb;
begin
  -- 24시간 지난 제안은 여기서도 만료 처리 (보낸 사람 돈 환불)
  for l in select * from casino_loans where status = 'offered' and created_at < now() - interval '24 hours'
                     and (lender_id = p_player_id or borrower_id = p_player_id) for update loop
    update casino_loans set status = 'expired', closed_at = now() where id = l.id;
    perform casino__put(l.lender_id, l.principal, 'refund', l.borrower_name || '님이 24시간 안에 답하지 않아 돌려받았어', gen_random_uuid());
  end loop;
  for l in select * from casino_loans
           where (lender_id = p_player_id or borrower_id = p_player_id)
             and (status in ('offered', 'active') or closed_at > now() - interval '3 days')
           order by id desc limit 60 loop
    out := out || (casino__loan_json(l) || jsonb_build_object('mine', case when l.lender_id = p_player_id then 'lender' else 'borrower' end));
  end loop;
  return out;
end $$;

-- ---------------------------------------------------------------- 우편함 꺼내기 (지갑에 넣을 돈)
create or replace function casino_collect(p_player_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare rows jsonb;
begin
  with got as (
    update casino_credits set collected = true
    where to_id = p_player_id and not collected and amount > 0
    returning kind, amount, note, created_at
  )
  select coalesce(jsonb_agg(jsonb_build_object('kind', kind, 'amount', amount, 'note', note) order by created_at), '[]'::jsonb)
    into rows from got;
  return rows;
end $$;

-- 밖에서 부를 수 있는 건 아래 함수들뿐 (테이블은 직접 못 만짐)
revoke all on function casino__acct(uuid), casino__put(uuid, bigint, text, text, uuid), casino__hours(timestamptz),
  casino__owed(casino_loans), casino__loan_json(casino_loans) from public, anon, authenticated;
grant execute on function
  casino_lookup(text), casino_gift(uuid, text, bigint, uuid), casino_loan_offer(uuid, text, bigint, int, uuid),
  casino_loan_cancel(uuid, bigint), casino_loan_answer(uuid, bigint, boolean), casino_loan_repay(uuid, bigint, bigint, uuid),
  casino_loans_mine(uuid), casino_collect(uuid)
  to anon, authenticated;
