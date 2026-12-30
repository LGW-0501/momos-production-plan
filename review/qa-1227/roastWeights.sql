-- 실물 입고와 분리한 로스팅 계획의 투입·배출량. 기존 행의 투입량은 미확인(NULL)으로 둔다.
set local lock_timeout = '3s';
alter table public.momos_roast_lines add column if not exists green_kg numeric;

create or replace function public.save_roast_weights(
  p_plan_id uuid, p_plan jsonb, p_rows jsonb, p_idempotency text
) returns jsonb
language plpgsql security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_plan public.momos_roasting%rowtype;
  v_id uuid := p_plan_id;
  v_count integer;
  v_lines integer;
  v_changed integer;
  v_total numeric;
  v_delta numeric;
  v_base numeric;
  v_result jsonb;
  v_tag text;
begin
  if not coalesce(public.may('roast'),false) then
    return public.deny_err('roast');
  end if;
  if nullif(btrim(p_idempotency),'') is null or
     jsonb_typeof(p_plan) is distinct from 'object' or
     jsonb_typeof(p_rows) is distinct from 'array' then
    raise exception '로스팅 계획과 배치 정보를 확인하세요.';
  end if;
  v_count := jsonb_array_length(p_rows);
  if v_count not between 1 and 99 or
     jsonb_typeof(p_plan->'bean') is distinct from 'string' or
     nullif(btrim(p_plan->>'bean'),'') is null or
     coalesce(p_plan->>'plan_date','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
    raise exception '원두, 계획일과 배치 수(1~99)를 확인하세요.';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_rows) as t(j)
    where jsonb_typeof(j->'green_kg') is distinct from 'number'
       or jsonb_typeof(j->'kg') is distinct from 'number'
  ) or exists (
    select 1 from jsonb_to_recordset(p_rows) as x(green_kg numeric, kg numeric)
    where kg <= 0 or green_kg > 9999.99 or green_kg < kg or round(kg,2) <> kg or round(green_kg,2) <> green_kg
  ) then
    raise exception '투입·배출량은 양수로 소수점 두 자리까지 입력하세요. 배출량은 투입량을 넘을 수 없습니다.';
  end if;

  -- 같은 키로 다른 계획을 다시 보낸 경우 성공으로 오인하지 않도록 요청도 대조한다.
  v_tag := md5(jsonb_build_array(p_plan_id,p_plan,p_rows)::text);
  v_result := public.idem_claim(p_idempotency,'save_roast_weights');
  if v_result is not null then
    if v_result->>'weights_request' is distinct from v_tag then
      raise exception '다른 저장 요청에 사용된 키입니다. 다시 조회하세요.';
    end if;
    return v_result - 'weights_request';
  end if;

  if v_id is null then
    if p_plan - array['plan_date','bean','roaster','batch_kg','note'] <> '{}'::jsonb
       or jsonb_typeof(p_plan->'batch_kg') not in ('null','number')
       or jsonb_typeof(p_plan->'roaster') not in ('null','string')
       or jsonb_typeof(p_plan->'note') not in ('null','string')
       or exists(select 1 from jsonb_array_elements(p_rows) t(j)
                 where j - array['green_kg','kg'] <> '{}'::jsonb) then
      raise exception '신규 로스팅 계획의 입력 항목을 확인하세요.';
    end if;
    v_base := (p_plan->>'batch_kg')::numeric;
    if v_base <= 0 or round(v_base,2) <> v_base then
      raise exception '기준 투입량을 확인하세요.';
    end if;
    select sum((j->>'kg')::numeric) into v_total from jsonb_array_elements(p_rows) t(j);
    v_result := public.upsert_roast_plan(null, p_plan ||
      jsonb_build_object('batches',v_count,'plan_kg',v_total), null);
    v_id := (v_result->>'plan_id')::uuid;
    if v_id is null or v_result->>'ok' is distinct from 'true'
       or (v_result->>'lines')::integer is distinct from v_count then
      raise exception '계획 등록을 확인하지 못했습니다. 전체 배치를 다시 확인하세요.';
    end if;
    update public.momos_roast_lines l
       set green_kg=(x.j->>'green_kg')::numeric, kg=(x.j->>'kg')::numeric
      from jsonb_array_elements(p_rows) with ordinality as x(j,i)
     where l.plan_id=v_id and l.seq=x.i and not coalesce(l.done,false) and l.mms_id is null;
    get diagnostics v_lines = row_count;
    if v_lines <> v_count or
       (select count(distinct seq) from public.momos_roast_lines where plan_id=v_id) <> v_count then
      raise exception '신규 배치 순번이 일치하지 않습니다.';
    end if;
  else
    if not (p_plan ?& array['bean','plan_date','plan_kg','batches']) or
       p_plan - array['bean','plan_date','plan_kg','batches'] <> '{}'::jsonb or
       exists (select 1 from jsonb_array_elements(p_rows) t(j)
               where not (j ?& array['id','previous_kg','previous_green_kg','roast_date','batch_no'])
                  or j - array['id','previous_kg','previous_green_kg','roast_date','batch_no','green_kg','kg'] <> '{}'::jsonb)
    then
      raise exception '변경 전 계획과 배치 정보가 필요합니다. 다시 조회하세요.';
    end if;
    select * into v_plan from public.momos_roasting where id=v_id for update nowait;
    if not found or coalesce(v_plan.done,false)
       or v_plan.bean is distinct from p_plan->>'bean'
       or v_plan.plan_date is distinct from (p_plan->>'plan_date')::date
       or v_plan.plan_kg is distinct from (p_plan->>'plan_kg')::numeric
       or v_plan.batches is distinct from (p_plan->>'batches')::numeric then
      raise exception '로스팅 계획이 변경되었거나 입고가 끝났습니다. 다시 조회하세요.';
    end if;
    perform 1 from public.momos_roast_lines where plan_id=v_id order by id for update nowait;
    get diagnostics v_lines = row_count;
    -- 같은 행이 반복되면 UPDATE의 처리 행 수가 입력 수보다 적어져 전체가 취소된다.
    with edited as (
      update public.momos_roast_lines l
         set green_kg=x.green_kg, kg=x.kg
        from jsonb_to_recordset(p_rows) as x(id uuid, previous_kg numeric, previous_green_kg numeric,
                                              roast_date date, batch_no integer, green_kg numeric, kg numeric)
       where l.id=x.id and l.plan_id=v_id and l.bean=v_plan.bean
         and not coalesce(l.done,false) and l.mms_id is null
         and l.kg is not distinct from x.previous_kg
         and l.green_kg is not distinct from x.previous_green_kg
         and l.roast_date is not distinct from x.roast_date
         and l.batch_no is not distinct from x.batch_no
      returning x.kg - x.previous_kg as diff
    )
    select count(*), case when count(diff)=count(*) then sum(diff) end
      into v_changed, v_delta from edited;
    if v_changed <> v_count then
      raise exception '수정한 배치가 변경·중복되었거나 이미 입고됐습니다. 다시 조회하세요.';
    end if;
    -- 기존 합계에 반올림 차이가 있어도 조정한 배치의 증감만 적용한다.
    v_total := v_plan.plan_kg + v_delta;
    if v_total is null then
      select case when count(kg)=count(*) then sum(kg) end into v_total
        from public.momos_roast_lines where plan_id=v_id;
    end if;
    if v_total is null or v_total <= 0 or v_total >= 'Infinity'::numeric then
      raise exception '계획 전체 배출량을 확인하세요.';
    end if;
    if v_total is distinct from v_plan.plan_kg then
      update public.momos_roasting set plan_kg=v_total where id=v_id;
      if not found then raise exception '로스팅 계획을 다시 조회하세요.'; end if;
    end if;
  end if;
  v_result := jsonb_build_object('ok',true,'plan_id',v_id,'lines',v_lines,'plan_kg',v_total);
  perform public.idem_put(p_idempotency,'save_roast_weights',v_id,
                          v_result || jsonb_build_object('weights_request',v_tag));
  return v_result;
-- 모든 예외는 이 블록의 계획, 배치 및 중복 방지 키를 함께 되돌린다.
exception
  when lock_not_available then
    return jsonb_build_object('ok',false,'code','busy','message','다른 작업자가 입고 또는 조정 중입니다. 다시 조회하세요.');
  when raise_exception then
    return jsonb_build_object('ok',false,'code','roast_weights_rejected','message',sqlerrm);
  when data_exception then
    return jsonb_build_object('ok',false,'code','bad_input','message','배치, 날짜와 수량 형식을 확인하세요.');
end
$$;

revoke all on function public.save_roast_weights(uuid,jsonb,jsonb,text) from public, anon;
grant execute on function public.save_roast_weights(uuid,jsonb,jsonb,text) to authenticated;
