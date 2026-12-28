-- Reset this fixture between cases, after both transactions finish.
do $seed$
begin
  if not exists(select 1 from pg_constraint where conrelid='public.momos_cfe_lots'::regclass
                and conname='qa12_fixture_quantities') then
    raise exception 'Fixture missing';
  end if;
  truncate public.momos_cfe_lots,public.momos_cfe_outs,public.momos_tallies,
           public.momos_orders,public.momos_shipments,public.audit_qa;
  insert into public.momos_orders(id,work_date,product_id,status,qty_done,log_id) values
    (qa_id(4), date '2026-12-28',qa_id(2),'출고완료',100,qa_id(11)),
    (qa_id(8), date '2026-12-28',qa_id(2),'출고완료',100,qa_id(12));
  insert into public.momos_shipments(id,order_id,product_id,qty) values
    (qa_id(3),qa_id(4),qa_id(2),100),(qa_id(7),qa_id(8),qa_id(2),100);
  insert into public.momos_tallies(date,product_id,qty) values
    (date '2026-12-28',qa_id(2),100);
  insert into public.momos_cfe_lots(id,order_id,shipment_id,product_id,qty,left_qty,serial,mfg_date,in_date) values
    (qa_id(1),qa_id(4),qa_id(3),qa_id(2),100,100,'QA-A',date '2026-12-28',date '2026-12-28'),
    (qa_id(6),qa_id(8),qa_id(7),qa_id(2),100,100,'QA-B',date '2026-12-28',date '2026-12-28');
end
$seed$;
