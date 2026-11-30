-- 진짜 Postgres 에서 supabase/transfers.sql 을 검증한다.
-- 사용: createdb t && psql -d t -f (casino_accounts 가짜 테이블) && psql -d t -f supabase/transfers.sql && psql -d t -v ON_ERROR_STOP=1 -f test/transfers.sql.test.sql
\set ON_ERROR_STOP on
create or replace function pg_temp.chk(n text, c boolean) returns void language plpgsql as $$
begin if c then raise notice 'OK   %', n; else raise exception 'FAIL %', n; end if; end $$;
create or replace function pg_temp.err(q text) returns text language plpgsql as $$
begin execute q; return null; exception when others then return sqlerrm; end $$;

truncate casino_credits, casino_loans restart identity;

do $$
declare
  A uuid := '00000000-0000-4000-8000-0000000000a1'; B uuid := '00000000-0000-4000-8000-0000000000b2';
  r jsonb; c jsonb; lid bigint; q1 uuid := gen_random_uuid(); q2 uuid := gen_random_uuid(); rq uuid := gen_random_uuid();
  tot bigint;
begin
  -- 선물
  r := casino_gift(A, 'bob', 1000000, q1);
  perform pg_temp.chk('선물: 받는 사람 이름을 돌려줌', r->>'to' = '밥');
  perform casino_gift(A, 'bob', 1000000, q1);                       -- 같은 요청 번호 재시도
  c := casino_collect(B);
  perform pg_temp.chk('선물: 같은 요청을 두 번 보내도 한 번만 들어옴', jsonb_array_length(c) = 1 and (c->0->>'amount')::bigint = 1000000 and c->0->>'kind' = 'gift');
  perform pg_temp.chk('선물: 두 번째로 꺼내면 비어 있음', jsonb_array_length(casino_collect(B)) = 0);
  perform pg_temp.chk('선물: 보낸 사람 우편함은 비어 있음', jsonb_array_length(casino_collect(A)) = 0);
  perform pg_temp.chk('선물: 없는 아이디', pg_temp.err('select casino_gift(''' || A || ''', ''nobody'', 5, gen_random_uuid())') = 'no such user');
  perform pg_temp.chk('선물: 나에게 보내기 거부', pg_temp.err('select casino_gift(''' || A || ''', ''alice'', 5, gen_random_uuid())') = 'self');
  perform pg_temp.chk('선물: 0원/음수 거부', pg_temp.err('select casino_gift(''' || A || ''', ''bob'', 0, gen_random_uuid())') = 'bad amount' and pg_temp.err('select casino_gift(''' || A || ''', ''bob'', -5, gen_random_uuid())') = 'bad amount');
  perform pg_temp.chk('선물: 모르는 보낸 사람 거부', pg_temp.err('select casino_gift(gen_random_uuid(), ''bob'', 5, gen_random_uuid())') = 'no account');
  perform pg_temp.chk('조회: 대문자/공백도 찾음', (casino_lookup('  BOB ')->>'name') = '밥' and casino_lookup('zzz') is null);

  -- 제안 입력 검사
  perform pg_temp.chk('제안: 이자 0 거부', pg_temp.err('select casino_loan_offer(''' || A || ''', ''bob'', 1000, 0, gen_random_uuid())') = 'bad rate');
  perform pg_temp.chk('제안: 이자 100% 초과 거부', pg_temp.err('select casino_loan_offer(''' || A || ''', ''bob'', 1000, 10001, gen_random_uuid())') = 'bad rate');
  perform pg_temp.chk('제안: 나에게 거부', pg_temp.err('select casino_loan_offer(''' || A || ''', ''alice'', 1000, 100, gen_random_uuid())') = 'self');

  -- 제안 → 거절
  r := casino_loan_offer(A, 'bob', 2000000, 150, q2); lid := (r->>'id')::bigint;
  perform pg_temp.chk('제안: 대기 상태 + 같은 요청 재시도해도 한 건', r->>'status' = 'offered' and (casino_loan_offer(A, 'bob', 2000000, 150, q2)->>'id')::bigint = lid and (select count(*) from casino_loans) = 1);
  perform pg_temp.chk('제안: 제안만으로는 아무에게도 돈이 안 들어감', jsonb_array_length(casino_collect(B)) = 0);
  perform pg_temp.chk('제안: 빌려줄 사람 외의 사람은 수락 못 함', pg_temp.err('select casino_loan_answer(''' || A || ''', ' || lid || ', true)') = 'no loan');
  perform pg_temp.chk('제안: 제3자는 취소 못 함', pg_temp.err('select casino_loan_cancel(''' || B || ''', ' || lid || ')') = 'no loan');
  r := casino_loan_answer(B, lid, false);
  perform pg_temp.chk('거절: 상태 rejected', r->>'status' = 'rejected');
  c := casino_collect(A);
  perform pg_temp.chk('거절: 보낸 사람에게 원금 환불 한 번', jsonb_array_length(c) = 1 and (c->0->>'amount')::bigint = 2000000 and c->0->>'kind' = 'refund');
  perform pg_temp.chk('거절: 다시 답해도 환불이 또 생기지 않음', (casino_loan_answer(B, lid, true)->>'status') = 'rejected' and jsonb_array_length(casino_collect(A)) = 0 and jsonb_array_length(casino_collect(B)) = 0);

  -- 제안 → 취소
  lid := (casino_loan_offer(A, 'bob', 500000, 200, gen_random_uuid())->>'id')::bigint;
  r := casino_loan_cancel(A, lid);
  perform pg_temp.chk('취소: 상태 cancelled + 환불 한 번', r->>'status' = 'cancelled' and (casino_collect(A)->0->>'amount')::bigint = 500000);
  perform pg_temp.chk('취소: 두 번 눌러도 환불은 한 번', (casino_loan_cancel(A, lid)->>'status') = 'cancelled' and jsonb_array_length(casino_collect(A)) = 0);
  perform pg_temp.chk('취소한 제안은 수락 못 함', (casino_loan_answer(B, lid, true)->>'status') = 'cancelled' and jsonb_array_length(casino_collect(B)) = 0);

  -- 대기 제안 3개 제한
  perform casino_loan_offer(A, 'bob', 1000, 100, gen_random_uuid()); perform casino_loan_offer(A, 'bob', 1000, 100, gen_random_uuid()); perform casino_loan_offer(A, 'bob', 1000, 100, gen_random_uuid());
  perform pg_temp.chk('제안은 같은 사람에게 대기 3개까지', pg_temp.err('select casino_loan_offer(''' || A || ''', ''bob'', 1000, 100, gen_random_uuid())') = 'too many offers');
  update casino_loans set status = 'cancelled' where status = 'offered'; truncate casino_credits;

  -- 제안 → 수락 → 이자 → 갚기
  lid := (casino_loan_offer(A, 'bob', 2000000, 150, gen_random_uuid())->>'id')::bigint;
  r := casino_loan_answer(B, lid, true);
  perform pg_temp.chk('수락: active, 받자마자 1시간치 이자 30,000 → 갚을 돈 2,030,000', r->>'status' = 'active' and (r->>'interest')::bigint = 30000 and (r->>'total')::bigint = 2030000);
  c := casino_collect(B);
  perform pg_temp.chk('수락: 빌린 사람 지갑에 원금 한 번', jsonb_array_length(c) = 1 and (c->0->>'amount')::bigint = 2000000 and c->0->>'kind' = 'loan_in');
  perform pg_temp.chk('수락: 두 번 수락해도 돈이 또 생기지 않음', (casino_loan_answer(B, lid, true)->>'status') = 'active' and jsonb_array_length(casino_collect(B)) = 0);
  perform pg_temp.chk('수락: 빌려준 사람 우편함은 비어 있음(원금은 이미 에스크로)', jsonb_array_length(casino_collect(A)) = 0);

  update casino_loans set accepted_at = now() - interval '59 minutes' where id = lid;
  perform pg_temp.chk('59분 뒤: 아직 1시간치 (30,000)', ((casino_loans_mine(B)->0)->>'interest')::bigint = 30000);
  update casino_loans set accepted_at = now() - interval '61 minutes' where id = lid;
  perform pg_temp.chk('61분 뒤: 2시간치 (60,000)', ((casino_loans_mine(B)->0)->>'interest')::bigint = 60000);
  update casino_loans set accepted_at = now() - interval '150 minutes' where id = lid;
  r := casino_loans_mine(A)->0;
  perform pg_temp.chk('2시간 30분 뒤: 3시간치 90,000, 빌려준 사람도 같은 값을 봄', (r->>'interest')::bigint = 90000 and (r->>'total')::bigint = 2090000 and r->>'mine' = 'lender');
  perform pg_temp.chk('빌린 사람 목록에서는 borrower', (casino_loans_mine(B)->0)->>'mine' = 'borrower');

  -- 일부 갚기: 이자부터
  r := casino_loan_repay(B, lid, 100000, rq);
  perform pg_temp.chk('일부 갚기 100,000: 이자 90,000 먼저, 원금 10,000 감소', (r->>'paid')::bigint = 100000 and (r->>'principal_left')::bigint = 1990000 and (r->>'interest')::bigint = 0 and r->>'status' = 'active');
  perform pg_temp.chk('같은 요청을 다시 보내도 두 번 갚아지지 않음', (casino_loan_repay(B, lid, 100000, rq)->>'dup')::boolean and (select principal_left from casino_loans where id = lid) = 1990000);
  c := casino_collect(A);
  perform pg_temp.chk('일부 갚기: 빌려준 사람에게 100,000 한 번', jsonb_array_length(c) = 1 and (c->0->>'amount')::bigint = 100000 and c->0->>'kind' = 'repay');
  -- 이자가 이미 정산됐으니 같은 시간대에는 추가 이자가 없음
  perform pg_temp.chk('갚은 직후 총액 = 남은 원금 1,990,000', ((casino_loans_mine(B)->0)->>'total')::bigint = 1990000);
  perform pg_temp.chk('남이 대신 갚지 못함', pg_temp.err('select casino_loan_repay(''' || A || ''', ' || lid || ', 1000, gen_random_uuid())') = 'no loan');
  perform pg_temp.chk('0원 갚기 거부', pg_temp.err('select casino_loan_repay(''' || B || ''', ' || lid || ', 0, gen_random_uuid())') = 'bad amount');

  -- 전부 갚기 (한 시간치 여유를 얹어 보냄 → 남는 돈은 환불)
  r := casino_loan_repay(B, lid, 1990000 + 29850, gen_random_uuid());
  perform pg_temp.chk('전부 갚기: repaid, 실제로 낸 돈 1,990,000', r->>'status' = 'repaid' and (r->>'paid')::bigint = 1990000);
  c := casino_collect(B);
  perform pg_temp.chk('전부 갚기: 남는 29,850 은 빌린 사람에게 환불', jsonb_array_length(c) = 1 and (c->0->>'amount')::bigint = 29850 and c->0->>'kind' = 'refund');
  c := casino_collect(A);
  perform pg_temp.chk('전부 갚기: 빌려준 사람이 1,990,000 받음', jsonb_array_length(c) = 1 and (c->0->>'amount')::bigint = 1990000);
  perform pg_temp.chk('끝난 대출은 더 못 갚음', pg_temp.err('select casino_loan_repay(''' || B || ''', ' || lid || ', 1000, gen_random_uuid())') = 'not active');
  -- 빌려준 사람은 원금 2,000,000 에서 총 100,000 + 1,990,000 = 2,090,000 을 받음 → 이자 90,000 이익
  perform pg_temp.chk('이자 정산: 받은 돈 합 2,090,000 = 원금 + 이자 3시간치', (select sum(amount) from casino_credits where kind = 'repay') = 2090000);

  -- 이자가 원금 일부 상환 뒤에는 줄어든 원금 기준으로 붙음
  lid := (casino_loan_offer(A, 'bob', 1000000, 1000, gen_random_uuid())->>'id')::bigint;       -- 10%/시간
  perform casino_loan_answer(B, lid, true);
  update casino_loans set accepted_at = now() - interval '30 minutes' where id = lid;
  r := casino_loan_repay(B, lid, 500000, gen_random_uuid());      -- 첫 1시간 이자 100,000 먼저, 원금 400,000 상환 → 원금 600,000
  perform pg_temp.chk('이자 10%: 이자 100,000 먼저 + 원금 400,000 상환 → 남은 원금 600,000', (r->>'principal_left')::bigint = 600000 and (r->>'interest')::bigint = 0);
  update casino_loans set accepted_at = now() - interval '90 minutes' where id = lid;    -- 이제 2시간째 → 1시간 더 (남은 원금 600,000 × 10% = 60,000)
  r := casino_loans_mine(B)->0;
  perform pg_temp.chk('원금이 줄면 줄어든 원금 기준 이자 (60,000)', (r->>'interest')::bigint = 60000 and (r->>'total')::bigint = 660000);
  -- 이자만 일부 갚으면 원금은 그대로
  r := casino_loan_repay(B, lid, 30000, gen_random_uuid());
  perform pg_temp.chk('이자보다 적게 갚으면 이자만 줄고 원금은 그대로', (r->>'principal_left')::bigint = 600000 and (r->>'interest')::bigint = 30000);
  update casino_loans set status = 'cancelled' where id = lid; truncate casino_credits;

  -- 24시간 지난 제안은 만료
  lid := (casino_loan_offer(A, 'bob', 700000, 100, gen_random_uuid())->>'id')::bigint;
  update casino_loans set created_at = now() - interval '25 hours' where id = lid;
  perform casino_loans_mine(B);
  perform pg_temp.chk('만료: 상태 expired', (select status from casino_loans where id = lid) = 'expired');
  c := casino_collect(A);
  perform pg_temp.chk('만료: 보낸 사람에게 환불 한 번', jsonb_array_length(c) = 1 and (c->0->>'amount')::bigint = 700000);
  perform casino_loans_mine(A); perform casino_loans_mine(B);
  perform pg_temp.chk('만료: 여러 번 조회해도 환불은 한 번', jsonb_array_length(casino_collect(A)) = 0);
  lid := (casino_loan_offer(A, 'bob', 700000, 100, gen_random_uuid())->>'id')::bigint;
  update casino_loans set created_at = now() - interval '25 hours' where id = lid;
  perform pg_temp.chk('만료된 제안을 수락하려 하면 거부되고 환불', (casino_loan_answer(B, lid, true)->>'status') = 'expired' and jsonb_array_length(casino_collect(B)) = 0 and (casino_collect(A)->0->>'amount')::bigint = 700000);
end $$;

-- 밖(anon)에서는 테이블을 직접 읽거나 쓰지 못하고, 공개 함수만 부를 수 있어야 한다.
-- Supabase 는 public 테이블에 anon 권한을 기본으로 주고 RLS 로 막으므로, 같은 상황을 만들어 확인한다.
grant usage on schema public to anon;
grant select, insert, update, delete on casino_loans, casino_credits to anon;
grant usage, select on all sequences in schema public to anon;
insert into casino_credits (to_id, amount, kind) values ('00000000-0000-4000-8000-0000000000a1', 1, 'gift');   -- 읽기 확인용 행 (슈퍼유저)
set role anon;
do $$
declare n bigint; msg text;
begin
  select count(*) into n from casino_credits;
  perform pg_temp.chk('anon: 우편함 테이블을 직접 읽어도 0행 (행이 있는데도)', n = 0);
  select count(*) into n from casino_loans;
  perform pg_temp.chk('anon: 대출 테이블을 직접 읽어도 0행', n = 0);
  begin insert into casino_credits (to_id, amount, kind) values ('00000000-0000-4000-8000-0000000000a1', 999999999, 'gift'); msg := null;
  exception when others then msg := sqlerrm; end;
  perform pg_temp.chk('anon: 우편함에 직접 돈 넣기 거부 (' || coalesce(msg, '막히지 않음!') || ')', msg is not null);
  begin update casino_loans set principal_left = 0; msg := null; exception when others then msg := sqlerrm; end;
  perform pg_temp.chk('anon: 대출 직접 수정은 아무 행도 못 건드림', (select count(*) from casino_loans) = 0);
  begin perform casino__put('00000000-0000-4000-8000-0000000000a1', 5, 'gift', 'x', null); msg := null; exception when others then msg := sqlerrm; end;
  perform pg_temp.chk('anon: 내부 함수(casino__put) 호출 거부', msg is not null);
  begin perform casino__loan_json(null::casino_loans); msg := null; exception when others then msg := sqlerrm; end;
  perform pg_temp.chk('anon: 내부 함수(casino__loan_json) 호출 거부', msg is not null);
  perform pg_temp.chk('anon: 공개 함수(casino_lookup)는 호출 가능', casino_lookup('bob') is not null);
end $$;
reset role;
