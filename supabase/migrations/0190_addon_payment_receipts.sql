-- Apply in a transaction. Only the verified platform webhook can issue paid credits.
create table public.addon_payment_receipts (
  session_id text primary key check (session_id like 'cs!_%' escape '!'),
  payment_intent text not null unique check (payment_intent like 'pi!_%' escape '!'),
  tenant_id uuid not null,
  addon_id uuid not null,
  credits integer not null check (credits > 0),
  subtotal_pence integer not null check (subtotal_pence > 0),
  created_at timestamptz not null default now()
);
alter table public.addon_payment_receipts enable row level security;
revoke all on public.addon_payment_receipts from public, anon, authenticated, service_role;
revoke insert, update, delete, truncate on public.tenant_addon_credits from public, anon, authenticated;

create function public.fulfil_addon_payment(
  p_session text, p_intent text, p_customer text, p_tenant uuid,
  p_addon uuid, p_credits integer, p_subtotal integer
) returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.tenants where id=p_tenant and stripe_customer_id=p_customer)
     or not exists (select 1 from public.addons where id=p_addon and billing_model='usage'
       and feature_keys && array['sms_messaging','uk_address_lookup','ai_blog_writing']::text[]
       and not feature_keys && array['extra_photo_storage','additional_users','photo_storage','community_mvp','shopping_lists']::text[]) then
    raise exception 'Invalid payment destination';
  end if;
  insert into public.addon_payment_receipts(session_id,payment_intent,tenant_id,addon_id,credits,subtotal_pence)
  values (p_session,p_intent,p_tenant,p_addon,p_credits,p_subtotal)
  on conflict do nothing;
  if not found then
    if exists (select 1 from public.addon_payment_receipts where session_id=p_session and payment_intent=p_intent
      and tenant_id=p_tenant and addon_id=p_addon and credits=p_credits and subtotal_pence=p_subtotal) then
      return false;
    end if;
    raise exception 'Conflicting payment receipt';
  end if;

  insert into public.tenant_addon_credits as balance (tenant_id,addon_id,credits_remaining,total_purchased)
    values (p_tenant,p_addon,p_credits,p_credits)
    on conflict (tenant_id,addon_id) do update set
      credits_remaining=balance.credits_remaining+excluded.credits_remaining,
      total_purchased=balance.total_purchased+excluded.total_purchased, updated_at=now();

  insert into public.tenant_addons as entitlement (tenant_id,addon_id,is_active,quantity,activated_at)
    values (p_tenant,p_addon,true,1,now())
    on conflict (tenant_id,addon_id) do update set
      is_active=true,activated_at=now(),deactivated_at=null where not entitlement.is_active;
  return true;
end $$;
revoke all on function public.fulfil_addon_payment(text,text,text,uuid,uuid,integer,integer) from public,anon,authenticated;
grant execute on function public.fulfil_addon_payment(text,text,text,uuid,uuid,integer,integer) to service_role;
