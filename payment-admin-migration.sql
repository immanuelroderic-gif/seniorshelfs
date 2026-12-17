-- SeniorShelf payment/admin migration (run AFTER the original supabase-schema.sql)
-- Uses manual QRIS verification. This does NOT integrate with a payment gateway.

create extension if not exists pgcrypto;

-- Admin identity is assigned manually by the project owner in SQL Editor.
create table if not exists public.admin_users (
  user_id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.admin_users enable row level security;
drop policy if exists "Admins can view own admin record" on public.admin_users;
create policy "Admins can view own admin record" on public.admin_users
  for select to authenticated using (user_id = auth.uid());

create or replace function public.is_seniorshelf_admin()
returns boolean language sql stable security definer set search_path = public
as $$ select exists (select 1 from public.admin_users a where a.user_id = auth.uid()); $$;
revoke all on function public.is_seniorshelf_admin() from public;
grant execute on function public.is_seniorshelf_admin() to authenticated;

alter table public.orders add column if not exists payment_status text not null default 'pending'
  check (payment_status in ('pending','review','paid','rejected','refunded'));
alter table public.orders add column if not exists completed_at timestamptz;

create table if not exists public.payments (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null unique references public.orders(id) on delete restrict,
  buyer_id uuid not null references public.profiles(id) on delete restrict,
  amount numeric(12,2) not null check (amount > 0),
  proof_path text not null,
  status text not null default 'review' check (status in ('review','verified','rejected')),
  submitted_at timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewed_by uuid references public.profiles(id) on delete set null,
  admin_note text not null default ''
);
create index if not exists payments_status_submitted_idx on public.payments(status, submitted_at desc);
alter table public.payments enable row level security;
drop policy if exists "Buyer views own payments" on public.payments;
create policy "Buyer views own payments" on public.payments for select to authenticated
  using (buyer_id = auth.uid() or public.is_seniorshelf_admin());
drop policy if exists "Buyer submits payment proof for own pending order" on public.payments;
create policy "Buyer submits payment proof for own pending order" on public.payments for insert to authenticated
  with check (
    buyer_id = auth.uid() and status = 'review' and reviewed_at is null and reviewed_by is null
    and exists (select 1 from public.orders o where o.id = order_id and o.buyer_id = auth.uid()
      and o.payment_status in ('pending','rejected') and o.total_amount = amount)
  );
-- Clients cannot update payment verification fields directly. Admin uses RPC below.
drop policy if exists "Admin updates payment proof review" on public.payments;

create table if not exists public.seller_payouts (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete restrict,
  seller_id uuid not null references public.profiles(id) on delete restrict,
  amount numeric(12,2) not null check (amount > 0),
  status text not null default 'pending' check (status in ('pending','completed','held')),
  transfer_reference text not null default '',
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  completed_by uuid references public.profiles(id) on delete set null,
  unique(order_id, seller_id)
);
create index if not exists seller_payouts_status_created_idx on public.seller_payouts(status, created_at desc);
alter table public.seller_payouts enable row level security;
drop policy if exists "Seller views own payouts and admin views all" on public.seller_payouts;
create policy "Seller views own payouts and admin views all" on public.seller_payouts for select to authenticated
  using (seller_id = auth.uid() or public.is_seniorshelf_admin());

-- Private bucket for payment screenshots; proof paths are <buyer-uid>/<order-uuid>/<filename>.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('payment-proofs','payment-proofs',false,5242880,array['image/jpeg','image/png','image/webp'])
on conflict (id) do update set public = false, file_size_limit = 5242880, allowed_mime_types = array['image/jpeg','image/png','image/webp'];
drop policy if exists "Buyer uploads own payment proofs" on storage.objects;
create policy "Buyer uploads own payment proofs" on storage.objects for insert to authenticated
  with check (bucket_id = 'payment-proofs' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists "Buyer and admin read payment proofs" on storage.objects;
create policy "Buyer and admin read payment proofs" on storage.objects for select to authenticated
  using (bucket_id = 'payment-proofs' and ((storage.foldername(name))[1] = auth.uid()::text or public.is_seniorshelf_admin()));

-- Checkout records an order only. Chats are created only after admin verifies payment.
create or replace function public.checkout_cart(product_ids uuid[])
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_user uuid := auth.uid(); v_order uuid; v_expected integer; v_changed integer; v_total numeric(12,2);
begin
  if v_user is null then raise exception 'Please log in before checkout.'; end if;
  if product_ids is null or cardinality(product_ids) = 0 then raise exception 'Your cart is empty.'; end if;
  if cardinality(product_ids) <> (select count(distinct item_id) from unnest(product_ids) as ids(item_id)) then raise exception 'Duplicate items in checkout.'; end if;
  v_expected := cardinality(product_ids);
  if (select count(*) from public.cart_items ci where ci.user_id = v_user and ci.product_id = any(product_ids)) <> v_expected then raise exception 'Refresh your cart before checkout.'; end if;
  update public.products set status = 'reserved', updated_at = now()
    where id = any(product_ids) and status = 'active' and seller_id <> v_user;
  get diagnostics v_changed = row_count;
  if v_changed <> v_expected then raise exception 'One or more items are no longer available. Refresh your cart.'; end if;
  select coalesce(sum(price),0) into v_total from public.products where id = any(product_ids) and status = 'reserved';
  insert into public.orders (buyer_id,status,total_amount,payment_status) values (v_user,'placed',v_total,'pending') returning id into v_order;
  insert into public.order_items (order_id,product_id,seller_id,product_name,price)
    select v_order,p.id,p.seller_id,p.name,p.price from public.products p where p.id = any(product_ids);
  delete from public.cart_items where user_id = v_user and product_id = any(product_ids);
  return v_order;
end; $$;
revoke all on function public.checkout_cart(uuid[]) from public;
grant execute on function public.checkout_cart(uuid[]) to authenticated;

create or replace function public.submit_payment_proof(p_order_id uuid, p_proof_path text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_user uuid := auth.uid(); v_order public.orders%rowtype; v_payment uuid;
begin
  if v_user is null then raise exception 'Please log in.'; end if;
  if p_proof_path is null or split_part(p_proof_path,'/',1) <> v_user::text or split_part(p_proof_path,'/',2) <> p_order_id::text then raise exception 'Invalid proof path.'; end if;
  select * into v_order from public.orders where id=p_order_id and buyer_id=v_user for update;
  if not found then raise exception 'Order not found.'; end if;
  if v_order.payment_status not in ('pending','rejected') then raise exception 'This order is not awaiting payment proof.'; end if;
  insert into public.payments(order_id,buyer_id,amount,proof_path,status)
    values(p_order_id,v_user,v_order.total_amount,p_proof_path,'review')
    on conflict(order_id) do update set proof_path=excluded.proof_path, amount=excluded.amount, status='review', submitted_at=now(), reviewed_at=null, reviewed_by=null, admin_note=''
    returning id into v_payment;
  update public.orders set payment_status='review' where id=p_order_id;
  return v_payment;
end; $$;
revoke all on function public.submit_payment_proof(uuid,text) from public;
grant execute on function public.submit_payment_proof(uuid,text) to authenticated;

create or replace function public.admin_review_payment(p_payment_id uuid, p_decision text, p_note text default '')
returns void language plpgsql security definer set search_path = public as $$
declare v_payment public.payments%rowtype; v_rows integer;
begin
  if not public.is_seniorshelf_admin() then raise exception 'Admin access required.'; end if;
  if p_decision not in ('verified','rejected') then raise exception 'Invalid payment decision.'; end if;
  select * into v_payment from public.payments where id=p_payment_id for update;
  if not found or v_payment.status <> 'review' then raise exception 'Payment not found or already reviewed.'; end if;
  update public.payments set status=p_decision, reviewed_at=now(), reviewed_by=auth.uid(), admin_note=left(coalesce(p_note,''),1000) where id=p_payment_id;
  update public.orders set payment_status=case when p_decision='verified' then 'paid' else 'rejected' end where id=v_payment.order_id;
  if p_decision='verified' then
    insert into public.conversations(order_item_id,buyer_id,seller_id,product_id)
      select oi.id,o.buyer_id,oi.seller_id,oi.product_id from public.order_items oi join public.orders o on o.id=oi.order_id
      where oi.order_id=v_payment.order_id on conflict(order_item_id) do nothing;
  end if;
end; $$;
revoke all on function public.admin_review_payment(uuid,text,text) from public;
grant execute on function public.admin_review_payment(uuid,text,text) to authenticated;

create or replace function public.buyer_mark_order_completed(p_order_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_order public.orders%rowtype;
begin
  select * into v_order from public.orders where id=p_order_id and buyer_id=auth.uid() for update;
  if not found then raise exception 'Order not found.'; end if;
  if v_order.payment_status <> 'paid' then raise exception 'Payment must be verified before completing an order.'; end if;
  if v_order.status='completed' then return; end if;
  update public.orders set status='completed', completed_at=now() where id=p_order_id;
  insert into public.seller_payouts(order_id,seller_id,amount)
    select oi.order_id,oi.seller_id,sum(oi.price) from public.order_items oi where oi.order_id=p_order_id group by oi.order_id,oi.seller_id
    on conflict(order_id,seller_id) do nothing;
  update public.products p set status='sold',updated_at=now() from public.order_items oi where oi.order_id=p_order_id and p.id=oi.product_id;
end; $$;
revoke all on function public.buyer_mark_order_completed(uuid) from public;
grant execute on function public.buyer_mark_order_completed(uuid) to authenticated;

create or replace function public.admin_complete_payout(p_payout_id uuid, p_transfer_reference text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_seniorshelf_admin() then raise exception 'Admin access required.'; end if;
  update public.seller_payouts set status='completed', transfer_reference=left(coalesce(p_transfer_reference,''),200), completed_at=now(), completed_by=auth.uid()
    where id=p_payout_id and status='pending';
  if not found then raise exception 'Payout not found or already completed.'; end if;
end; $$;
revoke all on function public.admin_complete_payout(uuid,text) from public;
grant execute on function public.admin_complete_payout(uuid,text) to authenticated;

-- Admin can inspect all order chats and join a buyer/seller chat for support.
drop policy if exists "Participants view conversations" on public.conversations;
create policy "Participants and admin view conversations" on public.conversations for select to authenticated
  using (buyer_id=auth.uid() or seller_id=auth.uid() or public.is_seniorshelf_admin());
drop policy if exists "Participants view messages" on public.messages;
create policy "Participants and admin view messages" on public.messages for select to authenticated
  using (public.is_seniorshelf_admin() or exists(select 1 from public.conversations c where c.id=conversation_id and (c.buyer_id=auth.uid() or c.seller_id=auth.uid())));
drop policy if exists "Participants send messages" on public.messages;
create policy "Participants and admin send messages" on public.messages for insert to authenticated
  with check (sender_id=auth.uid() and (public.is_seniorshelf_admin() or exists(select 1 from public.conversations c where c.id=conversation_id and (c.buyer_id=auth.uid() or c.seller_id=auth.uid()))));

-- Realtime is optional; add messages only if the publication exists.
do $$ begin alter publication supabase_realtime add table public.messages; exception when duplicate_object then null; when undefined_object then null; end $$;


-- Admin can read all orders and order items for support/reconciliation.
drop policy if exists "Admin views all orders" on public.orders;
create policy "Admin views all orders" on public.orders for select to authenticated using (public.is_seniorshelf_admin());
drop policy if exists "Admin views all order items" on public.order_items;
create policy "Admin views all order items" on public.order_items for select to authenticated using (public.is_seniorshelf_admin());

-- IMPORTANT: after creating your account, promote ONLY your own account by running this separately:
-- insert into public.admin_users(user_id) values ('YOUR-AUTH-USER-UUID') on conflict do nothing;
-- Find the UUID in Authentication > Users. Never expose service_role keys in frontend code.
