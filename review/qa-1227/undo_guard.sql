-- 과거 화면도 실사 감소분만 복원할 수 없도록 기존 행 잠금 직후 검사한다.
do $review$
declare
  f regprocedure := 'public.cfe_dispatch_undo_safe(uuid,text)'::regprocedure;
  old_source text;
  old_def text;
  anchor text := '  perform 1 from momos_cfe_outs where batch_id = p_batch for update;';
  extra text := $guard$
  if exists (select 1 from public.momos_cfe_outs where batch_id=p_batch and kind='count' and cancelled_at is null) then
    return jsonb_build_object('ok',false,'code','count_review',
      'message','실사 감소분만 복원하면 재고가 중복될 수 있습니다. 재고 실사에서 제조일별 잔량을 확인하세요.');
  end if;$guard$;
begin
  select prosrc,pg_get_functiondef(oid) into strict old_source,old_def from pg_proc where oid=f;
  if md5(old_source)<>'9922ca87848bf5cd1a5ea3d1f5a57866' or cardinality(string_to_array(old_source,anchor))<>2 then
    raise exception '복원 함수가 변경되어 반영을 중단했습니다.';
  end if;
  execute replace(old_def,old_source,replace(old_source,anchor,anchor||extra));
  if (select prosrc from pg_proc where oid=f) is distinct from replace(old_source,anchor,anchor||extra) then
    raise exception '복원 함수 검증에 실패했습니다.';
  end if;
end
$review$;
