-- Fixed submission values reproduce what each test operator saw before the other committed.
create function public.qa_auto(lot integer, demand numeric default 100)
returns jsonb language sql as $$
  select public.cfe_auto_buffer_checked(
    qa_id(case lot when 1 then 3 when 6 then 7 end),
    qa_id(case lot when 1 then 4 when 6 then 8 end),
    qa_id(2),date '2026-12-28',qa_id(case lot when 1 then 11 when 6 then 12 end),
    100,demand,jsonb_build_array(jsonb_build_object('id',qa_id(lot),'qty',100,'left_qty',100,'is_buf',false)),'QA')
$$;
create function public.qa_out(lot integer, amount numeric default 4, expected numeric default 100,
                              buf boolean default false, kind text default 'dispatch')
returns jsonb language sql as $$
  select public.cfe_lot_out_reviewed(qa_id(lot),amount,kind,date '2026-12-28',null,'QA',
    expected,buf,qa_id(case lot when 1 then 3 when 6 then 7 end))
$$;
