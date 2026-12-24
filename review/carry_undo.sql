-- 검토용. 자동 설치 경로에 포함하지 않는다. 기존 이월 및 생산실적은 수정하지 않는다.
begin;
alter table public.momos_adjust
  add column undo_of_carry uuid references public.momos_adjust(id),
  add column undo_peer uuid references public.momos_adjust(id),
  add constraint carry_undo_pair check (
    (undo_of_carry is null and undo_peer is null) or
    (undo_of_carry is not null and undo_peer is not null and undo_peer<>undo_of_carry and kind is not distinct from '합치기 취소'));
create unique index momos_adjust_carry_once on public.momos_adjust(undo_of_carry) where undo_of_carry is not null;
create index momos_adjust_carry_peer on public.momos_adjust(undo_peer) where undo_peer is not null;
create index momos_adjust_batch_at on public.momos_adjust(ref_id,at);

-- 보상 기록 두 개를 함께 남긴다. 원이월의 두 UUID가 한 번만 사용되는 요청 키다.
create function public.admin_undo_carry(
  p_out uuid, p_in uuid, p_reason text, p_measured_from numeric,
  p_measured_to numeric, p_confirm_unmixed boolean
) returns jsonb language plpgsql security definer
set search_path = pg_catalog, public, pg_temp
as $undo$
declare
  o public.momos_adjust%rowtype; i public.momos_adjust%rowtype;
  a public.momos_mms%rowtype; b public.momos_mms%rowtype;
  u uuid; v uuid; s uuid; t uuid; who text; memo text; n integer;
  today_k date := (statement_timestamp() at time zone 'Asia/Seoul')::date;
  full_rx text; legacy_rx text;
  at_time timestamptz; short_a text; short_b text; left_note text; right_note text;
begin
  if auth.uid() is null or public.is_admin() is not true then
    return jsonb_build_object('ok',false,'code','admin','message','관리자만 처리할 수 있습니다');
  end if;
  if p_confirm_unmixed is not true or p_reason is null or p_reason !~ '[^[:space:]]'
     or char_length(p_reason)>180 or p_measured_from is null or p_measured_to is null
     or not (p_measured_from between 0 and 999999 and p_measured_to between 0 and 999999) then
    return jsonb_build_object('ok',false,'code','input','message','실물 분리 확인, 양쪽 실측값, 사유가 필요합니다');
  end if;
  -- 모든 재고 변경과 동일한 배치 UUID 순서. 대기 중 바뀐 재고는 잠금 후 다시 검사한다.
  perform id from public.momos_mms where id in
    (select ref_id from public.momos_adjust where id in(p_out,p_in)) order by id for update;
  get diagnostics n=row_count;
  if n<>2 then return jsonb_build_object('ok',false,'code','missing'); end if;
  perform id from public.momos_adjust where id in(p_out,p_in) order by id for share;
  select * into o from public.momos_adjust where id=p_out;
  select * into i from public.momos_adjust where id=p_in;
  if o.kind is distinct from '잔량 이월(출)' or i.kind is distinct from '잔량 이월(입)'
     or o.ref_id=i.ref_id or o.at is null or i.at is distinct from o.at
     or o.bean is null or i.bean is distinct from o.bean or i."user" is distinct from o."user"
     or i.delta is null or not (i.delta>0 and i.delta<=999999 and round(i.delta,3)=i.delta)
     or o.delta is distinct from -i.delta or o.before is distinct from p_measured_from
     or i.before is distinct from p_measured_to or o.after is distinct from o.before+o.delta
     or i.after is distinct from i.before+i.delta or o.after<0 or i.after<0 then
    return jsonb_build_object('ok',false,'code','pair','message','합치기 기록과 실측값이 일치하지 않습니다');
  end if;
  select * into a from public.momos_mms where id=o.ref_id;
  select * into b from public.momos_mms where id=i.ref_id;
  short_a:=to_char(a.roast_date,'YYMMDD')||lpad(a.batch::text,2,'0');
  short_b:=to_char(b.roast_date,'YYMMDD')||lpad(b.batch::text,2,'0');
  left_note:='→ '||i.batch_full||' 배치로 이월';
  right_note:='← '||o.batch_full||' 배치에서 이월';
  if a.id is null or b.id is null or a.bean is distinct from o.bean or b.bean is distinct from o.bean
     or a.roast_date is distinct from o.roast_date or b.roast_date is distinct from i.roast_date
     or short_a is null or short_b is null or short_a=short_b
     or a.batch is distinct from o.batch or b.batch is distinct from i.batch
     or a.batch not between 1 and 99 or b.batch not between 1 and 99
     or o.batch_full is distinct from to_char(a.roast_date,'YYYY-MM-DD')||'-'||lpad(a.batch::text,2,'0')
     or i.batch_full is distinct from to_char(b.roast_date,'YYYY-MM-DD')||'-'||lpad(b.batch::text,2,'0')
     or o.note is null or i.note is null or not starts_with(o.note,left_note) or not starts_with(i.note,right_note)
     or substr(o.note,length(left_note)+1)<>substr(i.note,length(right_note)+1)
     or (select count(*) from public.momos_adjust where at=o.at and bean=o.bean and kind in ('잔량 이월(출)','잔량 이월(입)'))<>2 then
    return jsonb_build_object('ok',false,'code','identity','message','원두와 전체 배치번호를 확인하세요');
  end if;
  select id into s from public.momos_stock_moves where ref_type='carry' and ref_id=o.id and mms_id=a.id and at=o.at
    and kind='원두' and unit='kg' and qty=o.delta and bean=o.bean and reason=o.kind and reverses is null for share;
  select id into t from public.momos_stock_moves where ref_type='carry' and ref_id=i.id and mms_id=b.id and at=i.at
    and kind='원두' and unit='kg' and qty=i.delta and bean=i.bean and reason=i.kind and reverses is null for share;
  if s is null or t is null or (select count(*) from public.momos_stock_moves where ref_type='carry' and ref_id in(o.id,i.id))<>2 then
    return jsonb_build_object('ok',false,'code','ledger','message','원본 수불을 대조할 수 없습니다');
  end if;
  select id into u from public.momos_adjust where undo_of_carry=o.id and undo_peer=i.id;
  select id into v from public.momos_adjust where undo_of_carry=i.id and undo_peer=o.id;
  if u is not null or v is not null then
    if u is null or v is null or
       not exists(select 1 from public.momos_adjust where id=u and kind='합치기 취소' and ref_id=a.id
          and before=o.after and after=o.before and delta=-o.delta) or
       not exists(select 1 from public.momos_adjust where id=v and kind='합치기 취소' and ref_id=b.id
          and before=i.after and after=i.before and delta=-i.delta) or
       (select count(*) from public.momos_stock_moves where reverses in(s,t) or (ref_type='carry_undo' and ref_id in(u,v)))<>2 or
       not exists(select 1 from public.momos_stock_moves where ref_type='carry_undo' and ref_id=u and reverses=s
          and mms_id=a.id and qty=-o.delta and kind='원두' and unit='kg' and bean=a.bean) or
       not exists(select 1 from public.momos_stock_moves where ref_type='carry_undo' and ref_id=v and reverses=t
          and mms_id=b.id and qty=-i.delta and kind='원두' and unit='kg' and bean=b.bean) then
      return jsonb_build_object('ok',false,'code','incomplete'); end if;
    return jsonb_build_object('ok',true,'replay',true,'out_id',o.id,'in_id',i.id,'undo_out',u,'undo_in',v);
  end if;
  if a.hold is not false or b.hold is not false or a.stock_kg is distinct from o.after or b.stock_kg is distinct from i.after
      or b.stock_kg<i.delta then
    return jsonb_build_object('ok',false,'code','changed','message','잔량이나 보류 상태가 달라져 자동 취소할 수 없습니다');
  end if;
  if exists(select 1 from public.momos_stock_moves where reverses in(s,t) or
               (mms_id in(a.id,b.id) and id not in(s,t) and (at is null or at>=o.at)))
     or exists(select 1 from public.momos_adjust where ref_id in (a.id,b.id) and id not in(o.id,i.id) and (at is null or at>=o.at)) then
    return jsonb_build_object('ok',false,'code','used','message','수불 누락이나 후속 사용이 있어 실측 대조가 필요합니다');
  end if;
  -- 짧은 관리자 정정 중 새 지시가 끼어들지 않게 한다. 지시 작성 중이면 즉시 중단한다.
  -- 묶음 지시의 각 번호를 비교한다. 전체 날짜가 있으면 네 자리만 같은 다른 달·연도는 제외한다.
  full_rx:='(^|[^0-9])('||o.batch_full||'|'||i.batch_full||'|'||
            replace(o.batch_full,'-','')||'|'||replace(i.batch_full,'-','')||'|'||
            short_a||'|'||short_b||')([^0-9]|$)';
  legacy_rx:='(^|[^0-9])('||right(short_a,4)||'|'||right(short_b,4)||')([^0-9]|$)';
  lock table public.momos_orders in share mode nowait;
  if exists(select 1 from public.momos_orders w left join public.momos_products p on p.id=w.product_id
    where coalesce(nullif(btrim(w.status::text),''),'대기') in ('대기','진행중','생산중','일시정지','작업중','보류','중지') and
     ((p.id is null or p.bean is null or p.bean=a.bean) and
        (concat_ws(' ',w.serial_full,w.batch_plan,w.serial) ~ full_rx or
         (concat_ws(' ',w.serial_full,w.batch_plan,w.serial) !~ '(^|[^0-9])([0-9]{4}-[0-9]{2}-[0-9]{2}-[0-9]{2}|[0-9]{8}|[0-9]{10})([^0-9]|$)'
          and concat_ws(' ',w.serial_full,w.serial) ~ legacy_rx))
       or (w.order_no<>'' and position(w.order_no in o.note)>0))) then
    return jsonb_build_object('ok',false,'code','order','message','대기 또는 진행 중인 작업지시가 연결되어 있습니다');
  end if;
  who:=public.actor_name(null::uuid);
  memo:=format('%s → %s · 실물 분리 확인 · %s',o.batch_full,i.batch_full,btrim(p_reason));
  u:=gen_random_uuid(); v:=gen_random_uuid(); at_time:=clock_timestamp();
  update public.momos_mms set stock_kg=case when id=a.id then o.before else i.before end
    where (id=a.id and stock_kg=o.after) or (id=b.id and stock_kg=i.after);
  get diagnostics n=row_count;
  if n<>2 then raise exception 'carry undo conflict';end if;
  insert into public.momos_adjust(id,kind,ref_id,bean,batch_code,batch_full,roast_date,batch,adj_date,before,after,delta,note,"user",at,undo_of_carry,undo_peer)
    select case when id=o.id then u else v end,'합치기 취소',ref_id,bean,batch_code,batch_full,roast_date,batch,today_k,
      after,before,-delta,memo,who,at_time,id,case when id=o.id then i.id else o.id end from public.momos_adjust where id in(o.id,i.id);
  perform public.put_stock_move('원두','carry_undo',u,null,null,a.id,a.bean,-o.delta,'kg','합치기 취소',memo,today_k,who,s);
  perform public.put_stock_move('원두','carry_undo',v,null,null,b.id,b.bean,-i.delta,'kg','합치기 취소',memo,today_k,who,t);
  if (select count(*) from public.momos_stock_moves where ref_type='carry_undo' and
       ((ref_id=u and mms_id=a.id and reverses=s and qty=-o.delta) or (ref_id=v and mms_id=b.id and reverses=t and qty=-i.delta)))<>2
     then raise exception 'carry undo ledger mismatch';end if;
  perform public.write_audit('배치 합치기 취소',o.bean,format('%s · %s kg · %s / %s',memo,i.delta,o.id,i.id),who);
  return jsonb_build_object('ok',true,'replay',false,'out_id',o.id,'in_id',i.id,'undo_out',u,'undo_in',v);
exception when lock_not_available then
  return jsonb_build_object('ok',false,'code','busy','message','다른 작업 처리 중입니다. 재고를 새로고침하세요');
end
$undo$;
revoke all on function public.admin_undo_carry(uuid,uuid,text,numeric,numeric,boolean) from public, anon, authenticated;
grant execute on function public.admin_undo_carry(uuid,uuid,text,numeric,numeric,boolean) to authenticated;
commit;
