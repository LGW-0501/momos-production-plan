-- 기존 호출과 함수 권한을 보존한다. 새 화면에서는 취소 창을 연 원표만 복원한다.
do $review$
declare
  f regprocedure := 'public.unship_order(uuid,text,text,text)'::regprocedure;
  old_source text;
  old_def text;
  anchor text := '  if sh.id is null or sh.product_id is distinct from o.product_id or sh.qty is distinct from o.qty_done';
  extra text := $guard$  if split_part(p_idempotency,':',1)='unship13' and
     (split_part(p_idempotency,':',2) is distinct from sh.id::text
      or split_part(p_idempotency,':',3) is distinct from sh.product_id::text
      or split_part(p_idempotency,':',4) is distinct from trim_scale(sh.qty::numeric)::text) then
    return jsonb_build_object('ok',false,'code','shipment_changed',
      'message','확인한 원표 또는 수량이 달라졌습니다. 최신 이동 내역에서 다시 선택하세요.');
  end if;
$guard$;
begin
  select prosrc,pg_get_functiondef(oid) into strict old_source,old_def from pg_proc where oid=f;
  if md5(old_source)<>'3a9ea55eefb34846f1519bc803bc15c4' or cardinality(string_to_array(old_source,anchor))<>2 then
    raise exception '취소 함수가 변경되어 반영을 중단했습니다.';
  end if;
  execute replace(old_def,old_source,replace(old_source,anchor,extra||anchor));
  if (select prosrc from pg_proc where oid=f) is distinct from replace(old_source,anchor,extra||anchor) then
    raise exception '취소 함수 검증에 실패했습니다.';
  end if;
end
$review$;
