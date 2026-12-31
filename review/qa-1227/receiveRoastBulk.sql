-- New receipts only. The existing checked RPC owns the permissions, locks,
-- idempotency keys and stock/movement checks. The caller needs no table grants.
create or replace function public.receive_roast_bulk_checked(p_items jsonb)
returns jsonb language plpgsql security invoker set search_path = ''
as $bulk$
declare
  item jsonb;
  expected jsonb;
  i integer;
  line_id uuid;
  key_text text;
  ids uuid[] := '{}';
  keys_seen text[] := '{}';
  receipt_id uuid;
  receipt_ids uuid[] := '{}';
  result jsonb;
  results jsonb[] := '{}';
  detail_text text;
begin
  if public.may('roast_in') is not true then
    return public.deny_err('roast_in');
  end if;
  if (case when jsonb_typeof(p_items)='array' then jsonb_array_length(p_items) else 0 end) not between 1 and 100 then
    return jsonb_build_object('ok',false,'code','bad_input','message','입고할 배치를 1~100건 선택하세요.');
  end if;
  -- Validate the complete list before invoking even the first receipt.
  for item,i in select value,ordinality from jsonb_array_elements(p_items) with ordinality loop
    line_id := null;
    expected := item->'p_expected';
    if jsonb_typeof(item) is distinct from 'object'
       or jsonb_typeof(expected) is distinct from 'object'
       or jsonb_typeof(item->'p_line_id') is distinct from 'string'
       or jsonb_typeof(item->'p_in_date') is distinct from 'string'
       or jsonb_typeof(item->'p_idempotency') is distinct from 'string' then
      raise exception '입고 요청 형식을 확인하세요.' using errcode='P1001';
    end if;
    line_id := (item->>'p_line_id')::uuid;
    key_text := item->>'p_idempotency';
    if item - array['p_line_id','p_expected','p_in_date','p_idempotency'] <> '{}'::jsonb
       or expected - array['plan_id','bean','roast_date','batch_no','kg','green_kg',
                            'actual_kg','actual_date','actual_no'] <> '{}'::jsonb
       or not (expected ?& array['plan_id','bean','roast_date','batch_no','kg','green_kg']) then
      raise exception '입고 예정 배치만 선택하세요. 기존 입고 정정은 개별 처리하세요.' using errcode='P1001';
    end if;
    if key_text !~ '[^[:space:]]' or key_text <> btrim(key_text) or length(key_text)>150
       or key_text=any(keys_seen) or line_id=any(ids) then
      raise exception '배치가 중복되었거나 저장 요청 번호가 올바르지 않습니다.' using errcode='P1001';
    end if;
    ids := array_append(ids,line_id);
    keys_seen := array_append(keys_seen,key_text);
  end loop;

  results := array_fill(null::jsonb,array[jsonb_array_length(p_items)]);
  -- Acquire the checked routine's locks in a consistent order even when two
  -- operators select rows in reverse order. Preserve input order in the reply.
  for item,i in
    select value,ordinality from jsonb_array_elements(p_items) with ordinality
    order by value #>> '{p_expected,bean}',
      coalesce(value #>> '{p_expected,actual_date}',value #>> '{p_expected,roast_date}'),
      value #>> '{p_expected,plan_id}',(value->>'p_line_id')::uuid
  loop
    line_id := ids[i];
    result := null;
    -- One subtransaction per row. A JSON rejection must also undo any work
    -- done by that call, including a partially claimed idempotency key.
    begin
      result := public.receive_roast_checked(line_id,item->'p_expected',
                                            (item->>'p_in_date')::date,keys_seen[i]);
      if result->'ok' is distinct from 'true'::jsonb then
        result := jsonb_build_object('ok',false,'code',coalesce(nullif(result->>'code',''),'review'),
          'message',coalesce(nullif(result->>'message',''),'입고 상태와 권한을 확인하세요.'));
        raise exception 'row rejected' using errcode='P1002';
      end if;
      receipt_id := (result->>'mms_id')::uuid;
      if receipt_id is null or receipt_id=any(receipt_ids) then
        result := jsonb_build_object('ok',false,'code','review','message','입고 결과의 배치 연결을 확인하세요.');
        raise exception 'invalid receipt' using errcode='P1002';
      end if;
      receipt_ids := array_append(receipt_ids,receipt_id);
    exception
      when sqlstate 'P1002' then
        if result->'ok' is distinct from 'false'::jsonb then
          result := jsonb_build_object('ok',false,'code','review','message','입고 상태를 확인하세요.');
        end if;
      when insufficient_privilege then raise;
      when lock_not_available or deadlock_detected or serialization_failure then
        result := jsonb_build_object('ok',false,'code','busy','message','다른 작업자가 처리 중입니다. 새로고침 후 확인하세요.');
      when data_exception then
        result := jsonb_build_object('ok',false,'code','bad_input','message','배치 정보, 입고일과 중량 형식을 확인하세요.');
      when others then
        result := jsonb_build_object('ok',false,'code','review','message','저장할 수 없습니다. 최신 입고 상태를 확인하세요.');
    end;
    results[i] := result || jsonb_build_object('line_id',line_id);
  end loop;
  return jsonb_build_object('ok',true,'items',to_jsonb(results));
exception
  when insufficient_privilege then
    return jsonb_build_object('ok',false,'code','forbidden','message','로스팅 입고 권한을 확인하세요.');
  when sqlstate 'P1001' or data_exception then
    detail_text := case when sqlstate='P1001' then sqlerrm else '배치 정보 형식을 확인하세요.' end;
    return jsonb_build_object('ok',false,'code','bad_input','index',i,'line_id',line_id,
      'message',coalesce(i::text||'번째 배치 · ','')||detail_text||' 이번 일괄 입고는 저장되지 않았습니다.');
end;
$bulk$;
revoke all on function public.receive_roast_bulk_checked(jsonb) from public,anon;
grant execute on function public.receive_roast_bulk_checked(jsonb) to authenticated;
