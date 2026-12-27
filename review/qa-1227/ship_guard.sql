-- 기존 절차의 행 잠금 뒤, 수불과 승인 기록을 바꾸기 전에만 검사한다.
-- 기존 권한·소유자·함수 옵션을 유지하고 원본이 달라지면 전부 중단한다.
DO $install$
DECLARE
  f regprocedure;
  v int;
  expected text;
  anchor text;
  patch text;
  original text;
  body text;
  def text;
  common_guard constant text := $lots$  -- 출고장 묶음은 필요분·여유분으로 여러 줄일 수 있다.
  begin
    perform 1 from public.momos_cfe_lots y where y.shipment_id=sh.id
      order by y.id for update nowait;
  exception when lock_not_available then
    return jsonb_build_object('ok',false,'code','yard_busy','message','출고장에서 이 수량을 처리 중입니다. 잠시 후 다시 확인하세요.');
  end;
  if exists (select 1 from public.momos_cfe_lots y
             join public.momos_cfe_outs x on x.lot_id=y.id
             where y.shipment_id=sh.id and x.cancelled_at is null) then
    return jsonb_build_object('ok',false,'code','yard_used',
      'message','이미 출고 확정하거나 사용한 수량이 있습니다. 출고장 처리 이력을 확인하세요. 전량이 복원되기 전에는 확인을 취소할 수 없습니다.');
  end if;
  if sh.qty is null or sh.qty<=0 or sh.product_id is null
     or not exists (select 1 from public.momos_products p where p.id=sh.product_id)
     or (select sum(y.left_qty) from public.momos_cfe_lots y where y.shipment_id=sh.id) is distinct from sh.qty
     or exists (select 1 from public.momos_cfe_lots y where y.shipment_id=sh.id
         and (y.product_id is distinct from sh.product_id or y.order_id is distinct from sh.order_id
              or y.left_qty is null or y.left_qty<0 or y.qty is null or y.left_qty>y.qty or y.src is distinct from 'ship'))
     or (select count(*) from public.momos_stock_moves s where s.kind='완제품'
         and s.ref_id=sh.id and s.ref_type='shipment') <> 1
     or not exists (select 1 from public.momos_stock_moves s where s.kind='완제품'
         and s.ref_id=sh.id and s.ref_type='shipment' and s.product_id=sh.product_id and s.qty=-sh.qty
         and not exists (select 1 from public.momos_stock_moves rev where rev.reverses=s.id))
     or exists (select 1 from public.momos_stock_moves s where s.kind='완제품'
         and s.ref_id=sh.id and s.ref_type='shipment_cancel') then
    return jsonb_build_object('ok',false,'code','yard_mismatch',
      'message','출고 기록과 출고장 잔량 또는 완제품 수불이 일치하지 않아 복원을 중단했습니다. 이력을 확인하세요.');
  end if;

$lots$;
BEGIN
  for v in 1..3 loop
    if v=1 then
      f:='public.unship_order(uuid,text,text,text)'::regprocedure;
      expected:='ae4a4dc994074e53b8b03c2cc7989a8d';
      anchor:='  v_qty := coalesce(sh.qty, o.qty_done, 0);';
      patch:=$unship$  if sh.id is null or sh.product_id is distinct from o.product_id or sh.qty is distinct from o.qty_done
     or exists (select 1 from public.momos_shipments s where s.order_id=o.id
                and s.cancelled_at is null and s.id<>sh.id) then
    return jsonb_build_object('ok',false,'code','shipment_mismatch',
      'message','작업지시와 일치하는 미취소 출고 한 건이 필요합니다. 수량을 복원하지 않았습니다.');
  end if;
$unship$ || common_guard;
    elsif v=2 then
      f:='public.cancel_shipment(uuid,text,text)'::regprocedure;
      expected:='b5cdd974ff76ed869749d580ee5f7c73';
      anchor:='  v_who := actor_name(null);';
      patch:=$cancel$  if sh.order_id is not null then
    return jsonb_build_object('ok',false,'code','order_shipment',
      'message','작업지시에서 이동한 출고입니다. 출고 화면에서 해당 지시의 확인 취소를 이용하세요.');
  end if;
$cancel$ || common_guard;
    else
      f:='public.confirm_receive(uuid,numeric,text,text)'::regprocedure;
      expected:='d524c73f66b6a25669f9a7d45aef3e6e';
      anchor:='  v_who  := actor_name(null);';
      patch:=$confirm$  if l.status='void' or l.voided_at is not null or l.void_of is not null or
     exists (select 1 from public.momos_logs rev where rev.void_of=l.id) then
    return jsonb_build_object('ok',false,'code','void_receipt',
      'message','이미 취소되거나 정정된 실적입니다. 새로고침 후 새 실적에서 수령을 확인하세요.');
  end if;
  if p_received is null or p_received::text in ('NaN','Infinity','-Infinity') or p_received<0 or p_received<>trunc(p_received) then
    return jsonb_build_object('ok',false,'code','bad_qty','message','수령 수량은 0개 이상 정수로 입력하세요.');
  end if;

$confirm$;
    end if;
    select p.prosrc,pg_get_functiondef(p.oid) into strict original,def from pg_proc p where p.oid=f;
    if position(patch in original)>0 and md5(replace(original,patch,''))=expected then continue; end if;
    if md5(original)<>expected or position(anchor in original)=0
       or length(original)-length(replace(original,anchor,''))<>length(anchor) then
      raise exception '함수 변경 감지. 다시 검증 필요 %', f;
    end if;
    body := replace(original,anchor,patch || anchor);
    execute replace(def,original,body);
    if (select prosrc from pg_proc where oid=f) is distinct from body then
      raise exception '교체 검증 실패 %', f;
    end if;
  end loop;
END
$install$;
