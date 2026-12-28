-- For a fresh, disposable PostgreSQL 14+ database only.
-- These helpers model the row locks and ledger effects used by the public guard functions.
-- They never contact the app or read other databases.
do $check$
begin
  if to_regclass('public.momos_cfe_lots') is not null
     or to_regclass('public.momos_shipments') is not null
     or to_regclass('public.momos_orders') is not null
     or to_regclass('public.momos_tallies') is not null
     or to_regclass('public.momos_cfe_outs') is not null then
    raise exception 'Use a fresh, isolated database';
  end if;
end
$check$;

create function public.qa_id(n integer) returns uuid language sql immutable strict as $$
  select ('00000000-0000-4000-8000-' || lpad(n::text,12,'0'))::uuid
$$;
create function public.may(p_what text) returns boolean language sql stable as $$
  select coalesce(current_setting('qa.role',true),'ship') in ('ship','qc','admin')
         and p_what in ('ship','qc')
$$;

create table public.momos_orders (
  id uuid primary key, work_date date not null, product_id uuid not null,
  status text not null, qty_done numeric not null, log_id uuid
);
create table public.momos_shipments (
  id uuid primary key, order_id uuid, product_id uuid not null, qty numeric not null,
  cancelled_at timestamptz
);
create table public.momos_tallies (
  id uuid primary key default gen_random_uuid(), date date not null, product_id uuid not null,
  qty numeric not null
);
create table public.momos_cfe_lots (
  id uuid primary key default gen_random_uuid(), product_id uuid not null, order_id uuid,
  shipment_id uuid, qty numeric not null, left_qty numeric not null, src text not null default 'ship',
  is_buf boolean not null default false, serial text, mfg_date date, in_date date, at timestamptz default now(),
  constraint qa12_fixture_quantities check (qty >= left_qty and left_qty >= 0)
);
create table public.momos_cfe_outs (
  id uuid primary key default gen_random_uuid(), batch_id uuid not null, lot_id uuid not null,
  product_id uuid, out_date date, qty numeric not null, kind text, cancelled_at timestamptz
);
create table public.audit_qa (what text, lot_id uuid, qty numeric);

create function public.cfe_lot_out(
  p_lot_id uuid, p_qty numeric, p_kind text default 'dispatch', p_date date default null,
  p_note text default null, p_user_name text default null
) returns jsonb language plpgsql as $$
declare
  basis public.momos_cfe_lots%rowtype;
  token uuid := gen_random_uuid();
  taken numeric;
begin
  select * into basis from public.momos_cfe_lots where id=p_lot_id for update;
  if not found or basis.left_qty<=0 or not (p_qty>0) then
    return jsonb_build_object('ok',false,'code','unavailable');
  end if;
  taken:=least(basis.left_qty,p_qty);
  update public.momos_cfe_lots set left_qty=left_qty-taken where id=basis.id;
  insert into public.momos_cfe_outs(batch_id,lot_id,product_id,out_date,qty,kind)
    values(token,basis.id,basis.product_id,p_date,taken,p_kind);
  insert into public.audit_qa values(p_kind,basis.id,taken);
  return jsonb_build_object('ok',true,'qty',taken,'batch_id',token,'left',basis.left_qty-taken);
end
$$;

create function public.cfe_mark_buffer(
  p_lot_id uuid,p_qty numeric,p_buf boolean,p_user_name text default null
) returns jsonb language plpgsql as $$
declare
  basis public.momos_cfe_lots%rowtype;
  target uuid;
  taken numeric;
begin
  select * into basis from public.momos_cfe_lots where id=p_lot_id for update;
  if not found or basis.left_qty<=0 or p_qty<=0 or p_buf is null then
    return jsonb_build_object('ok',false,'code','unavailable');
  end if;
  if basis.is_buf=p_buf then return jsonb_build_object('ok',true,'moved',0); end if;
  taken:=least(p_qty,basis.left_qty);
  select id into target from public.momos_cfe_lots
   where product_id=basis.product_id and shipment_id is not distinct from basis.shipment_id
     and is_buf=p_buf and serial is not distinct from basis.serial and basis.src=momos_cfe_lots.src
     and mfg_date is not distinct from basis.mfg_date
   order by id limit 1 for update;
  if taken=basis.qty and target is null then
    update public.momos_cfe_lots set is_buf=p_buf where id=basis.id;
  else
    update public.momos_cfe_lots set qty=qty-taken,left_qty=left_qty-taken where id=basis.id;
    if target is null then
      insert into public.momos_cfe_lots(product_id,order_id,shipment_id,qty,left_qty,src,is_buf,serial,mfg_date,in_date)
        values(basis.product_id,basis.order_id,basis.shipment_id,taken,taken,basis.src,p_buf,basis.serial,basis.mfg_date,basis.in_date);
    else
      update public.momos_cfe_lots set qty=qty+taken,left_qty=left_qty+taken where id=target;
    end if;
    delete from public.momos_cfe_lots where id=basis.id and qty=0;
  end if;
  insert into public.audit_qa values(case when p_buf then 'reserve' else 'restore' end,basis.id,taken);
  return jsonb_build_object('ok',true,'moved',taken);
end
$$;
