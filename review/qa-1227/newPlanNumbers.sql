-- Patch only the verified new-plan branch. No backfill, no new grants, no stock writes.
DO $migration$
DECLARE
  f regprocedure := 'public.save_roast_weights(uuid,jsonb,jsonb,text)'::regprocedure;
  original text := pg_catalog.pg_get_functiondef(f);
  anchor constant text := $anchor$    get diagnostics v_lines = row_count;
    if v_lines <> v_count or
       (select count(distinct seq) from public.momos_roast_lines where plan_id=v_id) <> v_count then
      raise exception '신규 배치 순번이 일치하지 않습니다.';
    end if;
$anchor$;
  patch constant text := $delta$    -- Reserve numbers only on lines fitted by the above new-plan operation.
    declare
      new_bean text := p_plan->>'bean';
      new_day date := (p_plan->>'plan_date')::date;
      last_no numeric;
      reserved numeric[];
    begin
      perform pg_advisory_xact_lock(hashtextextended(
        jsonb_build_array('roast.batch_no',new_bean,p_plan->>'plan_date')::text,0));

      -- Both machines and all plans share a bean/day numbering sequence. Include
      -- received and pending numbers, even if older rows only identify their header.
      select floor(coalesce(max(n),0)),coalesce(array_agg(n),array[]::numeric[]) into last_no,reserved
        from (
          select m.batch::numeric as n from public.momos_mms m
           where m.bean=new_bean and m.roast_date=new_day and m.batch is not null
          union all
          select l.batch_no::numeric from public.momos_roast_lines l
            left join public.momos_roasting p on p.id=l.plan_id
           where l.plan_id is distinct from v_id and l.batch_no is not null
             and coalesce(nullif(l.bean,''),p.bean)=new_bean
             and coalesce(l.roast_date,p.plan_date)=new_day
        ) occupied where n>0;
      select greatest(last_no,coalesce(max(batch_no::numeric),0)) into last_no
        from public.momos_roast_lines where plan_id=v_id;
      if last_no + (select count(*) from public.momos_roast_lines
                     where plan_id=v_id and batch_no is null) > 99 then
        raise exception '해당 원두의 로스팅일 배치 순번이 99를 초과합니다. 날짜와 배치 수를 확인하세요.';
      end if;

      with numbered as (
        select id,last_no + row_number() over(order by seq,id) as n
          from public.momos_roast_lines where plan_id=v_id and batch_no is null
      )
      update public.momos_roast_lines l set batch_no=numbered.n
        from numbered where l.id=numbered.id and l.plan_id=v_id and l.batch_no is null
         and not coalesce(l.done,false) and l.mms_id is null;
      if (select count(distinct batch_no) from public.momos_roast_lines
           where plan_id=v_id and bean=new_bean and roast_date=new_day
             and batch_no between 1 and 99 and batch_no=trunc(batch_no::numeric)
             and not (batch_no::numeric=any(reserved))) <> v_count then
        raise exception '신규 배치 번호가 중복되거나 원두와 로스팅일이 맞지 않습니다. 다시 확인하세요.';
      end if;
    end;
$delta$;
BEGIN
  IF strpos(original,anchor||patch)>0 THEN RETURN; END IF;
  IF strpos(original,anchor||'  else')=0
     OR length(original)-length(replace(original,anchor,''))<>length(anchor) THEN
    RAISE EXCEPTION 'save_roast_weights 신규 계획 검증 절이 변경되어 배치 번호 패치를 중단합니다.';
  END IF;
  EXECUTE replace(original,anchor,anchor||patch);
END;
$migration$;
