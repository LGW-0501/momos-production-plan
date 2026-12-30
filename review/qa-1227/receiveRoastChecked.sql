-- Compare the reviewed pending line and receive it in a single transaction.
-- No backfill. No changes to master weights or existing inventory.
create or replace function public.receive_roast_checked(
  p_line_id uuid, p_expected jsonb, p_in_date date, p_idempotency text
) returns jsonb
language plpgsql security definer set search_path = ''
as $fn$
declare
  l public.momos_roast_lines%rowtype;
  p public.momos_roasting%rowtype;
  n integer;
  d date;
  v_kg numeric;
  result jsonb;
  mid uuid;
  target numeric;
  correction boolean := coalesce(p_expected ? 'previous_mms_id',false);
  prior public.momos_mms%rowtype;
begin
  if public.may('roast_in') is not true then return public.deny_err('roast_in'); end if;
  if p_line_id is null or p_in_date is null or nullif(btrim(p_idempotency),'') is null
     or jsonb_typeof(p_expected) is distinct from 'object'
     or not (p_expected ?& array['plan_id','bean','roast_date','batch_no','kg','green_kg']) then
    raise exception '확인한 원두와 배치 정보가 필요합니다.';
  end if;
  -- A receipt correction, unlike a new receipt, also requires edit permission.
  -- Lock the exact previous stock first, in the same order as unreceive_batch.
  if correction then
    if public.may('roast') is not true then return public.deny_err('roast'); end if;
    select * into prior from public.momos_mms where id=(p_expected->>'previous_mms_id')::uuid for update;
    if not found then raise exception '이전 입고가 변경됐습니다. 다시 입고하지 말고 새로고침하세요.'; end if;
  end if;
  select * into l from public.momos_roast_lines where id=p_line_id for update;
  if not found then raise exception '입고 예정 배치가 없습니다. 다시 확인하세요.'; end if;
  if not correction and (coalesce(l.done,false) or l.mms_id is not null) then
    return jsonb_build_object('ok',false,'code','already_received','message','이미 입고된 배치입니다. 추가로 입고하지 않았습니다.');
  end if;
  if l.plan_id is distinct from (p_expected->>'plan_id')::uuid or l.bean is distinct from p_expected->>'bean'
     or l.roast_date is distinct from (p_expected->>'roast_date')::date
     or l.batch_no is distinct from (p_expected->>'batch_no')::integer
     or l.kg is distinct from (p_expected->>'kg')::numeric
     or l.green_kg is distinct from (p_expected->>'green_kg')::numeric then
    raise exception '다른 작업자가 배치 또는 투입·배출량을 변경했습니다. 최신 중량을 확인하고 다시 입고하세요.';
  end if;
  v_kg := coalesce((p_expected->>'actual_kg')::numeric,l.kg);
  d := coalesce((p_expected->>'actual_date')::date,l.roast_date);
  n := coalesce((p_expected->>'actual_no')::integer,l.batch_no);
  if v_kg is null or not (v_kg>0 and v_kg<=9999.99)
     or (v_kg is distinct from l.kg and v_kg<>round(v_kg,2))
     or (l.green_kg is not null and not (l.green_kg>=v_kg and l.green_kg<=9999.99))
     or n is null or n not between 1 and 99 or d is null or not isfinite(d)
     or p_in_date<d or p_in_date>(now() at time zone 'Asia/Seoul')::date then
    raise exception '입고일, 배치 번호와 실측한 투입·배출량을 확인하세요.';
  end if;
  if (v_kg is distinct from l.kg or d is distinct from l.roast_date or n is distinct from l.batch_no)
     and public.may('roast') is not true then return public.deny_err('roast'); end if;
  -- Match the receipt routine's line, bean/day and parent lock order.
  perform pg_advisory_xact_lock(hashtext('mms|'||l.bean||'|'||d::text));
  if correction then
    if l.done is not true or l.mms_id is distinct from prior.id or prior.hold is true
       or prior.bean is distinct from l.bean or prior.roast_date is distinct from l.roast_date
       or prior.batch is distinct from l.batch_no or prior.in_date is distinct from p_in_date
       or prior.in_kg is distinct from l.kg or prior.stock_kg is distinct from l.kg
       or d is distinct from l.roast_date or (n=l.batch_no and v_kg=l.kg)
       or exists(select 1 from public.momos_holds where mms_id=prior.id)
       or exists(select 1 from public.momos_roast_lines where id<>l.id and mms_id=prior.id)
       or (select count(*) from public.momos_stock_moves where mms_id=prior.id)<>1
       or not exists(select 1 from public.momos_stock_moves where mms_id=prior.id and ref_id=l.id
            and ref_type='roast_line' and reason='입고' and qty=l.kg) then
      raise exception '기존 배치의 입고 내역, 보류 또는 잔량을 확인하세요. 정정하지 않았습니다.';
    end if;
    -- Nested cancellation and receipt are one transaction. Any later error rolls both back.
    result:=public.unreceive_batch(prior.id,null);
    if result->'ok' is distinct from 'true'::jsonb or (result->>'line_id')::uuid is distinct from l.id
       or exists(select 1 from public.momos_mms where id=prior.id) then
      raise exception '%',coalesce(result->>'message','기존 배치의 입고를 확인하지 못했습니다.');
    end if;
  end if;
  select * into p from public.momos_roasting where id=l.plan_id for no key update;
  if not found or coalesce(p.done,false) or p.bean is distinct from l.bean then
    raise exception '로스팅 계획이 변경되었거나 이미 마감됐습니다.';
  end if;
  if exists(select 1 from public.momos_roast_lines x where x.id<>l.id and x.bean=l.bean
            and x.roast_date=d and x.batch_no=n and not coalesce(x.done,false) and x.mms_id is null) then
    raise exception '같은 날짜에 같은 원두의 배치 번호가 이미 있습니다.';
  end if;
  if d is distinct from l.roast_date or n is distinct from l.batch_no then
    update public.momos_roast_lines set roast_date=d,batch_no=n where id=l.id;
  end if;
  result := public.receive_roast_line(l.id,v_kg,p_idempotency,p_in_date);
  if (result->'ok') is distinct from 'true'::jsonb then
    raise exception '%',coalesce(result->>'message','입고 결과를 확인하지 못했습니다.');
  end if;
  mid := (result->>'mms_id')::uuid;
  if not exists (
    select 1 from public.momos_roast_lines x join public.momos_mms m on x.mms_id=m.id
      where x.id=l.id and x.done and x.mms_id=mid and x.green_kg is not distinct from l.green_kg
        and x.kg=v_kg and m.bean=l.bean and m.roast_date=d and m.batch=n
        and m.in_date=p_in_date and m.in_kg=v_kg and m.stock_kg=v_kg
  ) or (select count(*) from public.momos_stock_moves s where s.mms_id=mid and s.ref_id=l.id
       and s.ref_type='roast_line' and s.reason='입고' and s.qty=v_kg)<>1 then
    raise exception '입고 중량과 재고 수불이 일치하지 않아 취소했습니다.';
  end if;
  -- Weight edits already saved by save_roast_weights are included in plan_kg.
  -- Apply only an additional explicit adjustment at receipt (e.g. Ecount).
  if l.green_kg is not null and l.kg is distinct from v_kg then
    target := p.plan_kg + (v_kg-l.kg);
    if target is null then
      select case when count(x.kg)=count(*) then sum(x.kg) end into target from public.momos_roast_lines x where x.plan_id=p.id;
    end if;
    if target is null or target<=0 then raise exception '계획 배출 합계를 확인하세요.'; end if;
    update public.momos_roasting set plan_kg=target where id=p.id;
  end if;
  return result;
exception
  when raise_exception then return jsonb_build_object('ok',false,'code','review','message',sqlerrm);
  when data_exception then return jsonb_build_object('ok',false,'code','bad_input','message','배치 정보 형식을 확인하세요.');
end;
$fn$;
revoke all on function public.receive_roast_checked(uuid,jsonb,date,text) from public,anon;
grant execute on function public.receive_roast_checked(uuid,jsonb,date,text) to authenticated;

-- Old whole-plan screens must not divide adjusted or partially received lines evenly.
do $guard$
declare
  target regprocedure := 'public.receive_roast_plan(uuid,numeric,integer,text)'::regprocedure;
  source text := pg_catalog.pg_get_functiondef(target);
  anchor text := $old$  -- 조건부 update 로 중복 입고를 막는다 (동시에 눌러도 한 번만 통과)
  update momos_roasting set done = true$old$;
  guard text := $new$  -- Only unassigned, untouched plans may use a single total.
  perform 1 from public.momos_roasting where id=p_plan_id for update;
  if exists(select 1 from public.momos_roast_lines x where x.plan_id=p_plan_id
    and (x.green_kg is not null or x.batch_no>0 or x.mms_id is not null or x.done)) then
    return jsonb_build_object('ok',false,'code','review',
      'message','배치 지정 또는 입고 내역이 있습니다. 입고 확인에서 실측량을 확인하세요.');
  end if;

$new$;
begin
  if strpos(source,guard||anchor)>0 then return; end if;
  if length(source)-length(replace(source,anchor,''))<>length(anchor) then
    raise exception '전체 입고 함수가 변경되어 적용을 중지합니다.';
  end if;
  execute replace(source,anchor,guard||anchor);
end;
$guard$;
