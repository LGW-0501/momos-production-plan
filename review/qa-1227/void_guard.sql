-- 검토용. void_log의 기존 권한·실행 방식·실적 취소 분개는 유지한다.
-- 현재 재고와 과거 수불은 변경하지 않는다. 바뀐 함수 본문에는 적용하지 않는다.
DO $install$
DECLARE
  fn regprocedure := 'public.void_log(uuid,text,text)'::regprocedure;
  source_text text;
  definition text;
  anchor constant text := '  -- 되돌리기 (지우지 않고 반대 수불)';
  baseline constant text := '0cb65e76d1e8b1a272dbdc047462b6e8';
  guard_sql constant text := $guard$  -- 취소된 분할 지시와 이미 차감한 반려분도 포함한다.
  -- 반려 처리와 취소의 잠금 순서가 다를 때 한쪽만 진행하도록 한다.
  begin
    perform 1 from public.momos_orders o
      where o.id = l.order_id or o.log_id = l.id
      order by o.id for update nowait;
  exception when lock_not_available then
    return jsonb_build_object('ok',false,'code','reversal_busy','message','작업지시를 처리 중입니다. 새로고침 후 수량을 다시 확인하세요.');
  end;
  if l.status = 'void' or l.voided_at is not null then
    return jsonb_build_object('ok',false,'code','already_void','message','이미 취소된 생산실적입니다.');
  end if;
  if exists (select 1 from public.momos_orders o where o.log_id = l.id and o.id is distinct from l.order_id)
     or (l.order_id is not null and not exists (
       select 1 from public.momos_orders o where o.id = l.order_id and o.log_id = l.id
       and o.product_id = l.product_id and o.split_from is null and o.status not in ('폐기','출고완료')
       and o.qty_done = l.qty_ea))
     or exists (select 1 from public.momos_shipments s where s.order_id = l.order_id and s.cancelled_at is null)
     or exists (select 1 from public.momos_stock_moves m
        where m.ref_type = 'order' and m.ref_id = l.order_id and m.kind = '완제품' and m.qty < 0
        and (m.at is null or l.created_at is null or m.at >= l.created_at)) then
    return jsonb_build_object('ok',false,'code','reversal_conflict',
      'message','전체 취소·정정을 중단했습니다. 작업지시 연결과 분할·반려 폐기·원두 환원·출고 수량을 확인하세요.');
  end if;

$guard$;
BEGIN
  select p.prosrc, pg_get_functiondef(p.oid) into strict source_text, definition
    from pg_proc p where p.oid = fn;
  if position(guard_sql in source_text)>0 and md5(replace(source_text,guard_sql,''))=baseline then return; end if;
  if md5(source_text) <> baseline or position(anchor in source_text)=0 then
    raise exception 'void_log 변경 감지. 최신 구현으로 다시 검토하세요.';
  end if;
  execute replace(definition, anchor, guard_sql || anchor);
  if (select prosrc from pg_proc where oid=fn) is distinct from replace(source_text,anchor,guard_sql || anchor) then
    raise exception 'void_log 교체 검증 실패';
  end if;
END
$install$;
