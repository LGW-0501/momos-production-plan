-- 처리 순서는 같은 실적의 행 잠금으로 정한다. 중복 키와 최신 상태를 잠금 직후 대조한다.
-- 실제 자료를 수정하지 않는다. 이 버전에서 검증한 기존 함수만 바꾸고 다른 변경이 있으면 전부 취소한다.
do $install$
declare
  f regprocedure;
  v int;
  original text;
  def text;
  expected text;
  patched text;
  anchor text;
  inject text;
  lock_read constant text := '  select * into l from momos_logs where id = p_log_id';
  replay constant text := $r$  -- 동시에 도착한 같은 요청이 잠금을 기다렸다면 앞선 응답을 돌려준다.
  if p_idempotency is not null then
    v_prev := public.idem_hit(p_idempotency);
    if v_prev is not null then return v_prev; end if;
  end if;
$r$;
  alive constant text := $a$  if l.status='void' or l.voided_at is not null or l.void_of is not null
     or exists (select 1 from public.momos_logs rev where rev.void_of=l.id) then
    return jsonb_build_object('ok',false,'code','void_receipt','message','이미 취소되거나 정정된 실적입니다. 새 실적에서 수령을 확인하세요.');
  end if;
$a$;
  state_expr constant text := $s$coalesce(nullif(l.status,''),case when coalesce(l.received_by,'')<>'' then 'approved' else 'pending' end)$s$;
  stop_change constant text := $c$ then
    return jsonb_build_object('ok',false,'code','receipt_conflict','message','이미 처리되었거나 수령 상태가 바뀐 실적입니다. 새로고침 후 다시 확인하세요.');
  end if;
$c$;
begin
  for v in 1..3 loop
    if v=1 then
      f := 'public.confirm_receive(uuid,numeric,text,text)'::regprocedure;
      expected := 'bfe88e8f238ca7742f75732bc3283ffa';
      anchor := '  if l.status=''void'' or l.voided_at is not null or l.void_of is not null or';
      inject := replay || '  if ' || state_expr || ' not in (''pending'',''fixed'',''void'')' || stop_change;
    elsif v=2 then
      f := 'public.set_log_sign(uuid,text,boolean,text,text)'::regprocedure;
      expected := '9d76ed7eacc31b1c83270fe352e3e337';
      anchor := '  v_who   := actor_name(null);';
      inject := replay || alive || $u$  if p_kind='received' and not p_on and $u$ || state_expr || ' not in (''approved'',''pending'')' || stop_change;
    else
      f := 'public.correct_log(uuid,numeric,text,text)'::regprocedure;
      expected := 'f83f41921a00d168ab63ae280cd154ee';
      anchor := '  v_void := void_log(p_log_id, ';
      -- 수령 중 정정과 수정요청 처리에만 단계 제한. 별도 관리자의 일반 수량 정정은 그대로 둔다.
      inject := replay || $u$  if ((p_idempotency like 'rcq-%' or
          (p_idempotency like 'cl-%' and p_reason like '수령 수량으로 조정 (생산 %'))
        and $u$ || state_expr || $u$ not in ('pending','fixed'))
     or (p_idempotency like 'fx-%' and $u$ || state_expr || ' <> ''revision'')' || stop_change;
    end if;
    select p.prosrc, pg_get_functiondef(p.oid) into strict original,def from pg_proc p where p.oid=f;
    if strpos(original,inject || anchor)>0 then
      patched := replace(original,inject || anchor,anchor);
      if v=3 then patched:=replace(patched,lock_read||' for update;',lock_read||';'); end if;
      if md5(patched)=expected then continue; end if;
    end if;
    if md5(original)<>expected or length(original)-length(replace(original,anchor,''))<>length(anchor) then
      raise exception '기준 함수 변경 감지 %',f;
    end if;
    patched := replace(original,anchor,inject || anchor);
    if v=3 then patched:=replace(patched,lock_read||';',lock_read||' for update;'); end if;
    if strpos(patched,lock_read||' for update;')=0 or strpos(patched,lock_read||' for update;')>strpos(patched,inject) then
      raise exception '잠금 위치 확인 필요 %',f;
    end if;
    execute replace(def,original,patched);
    if (select prosrc from pg_proc where oid=f) is distinct from patched then raise exception '검증 실패 %',f; end if;
  end loop;
end
$install$;
