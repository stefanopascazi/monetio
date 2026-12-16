-- Trash (#106): deleting a movement, a recurring rule or a contribution moves a snapshot here for 30
-- days. The rows themselves are really deleted, so balances, projections, statistics, the advisor and
-- the integrity checks ignore them with no extra filter. Restoring re-inserts the snapshot with the
-- same ids. Accounts and categories are never deleted: archiving already covers them.

create table trash_items (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references households(id) on delete cascade,
  -- Account of the deleted item: the trash shows it only to who can see that account.
  account_id uuid not null references accounts(id) on delete cascade,
  kind text not null check (kind in ('transaction', 'rule', 'contribution')),
  label text not null,
  amount_cents bigint,
  item_date date,
  -- Rows to put back; never exposed to clients (column grants below).
  payload jsonb not null,
  deleted_by uuid references auth.users(id) on delete set null,
  deleted_at timestamptz not null default now()
);
create index trash_items_household on trash_items (household_id, deleted_at desc);
create index trash_items_deleted_at on trash_items (deleted_at);
alter table trash_items enable row level security;
create policy trash_items_select on trash_items for select
  using (household_id in (select my_household_ids()) and account_id in (select visible_account_ids()));
revoke all on trash_items from anon, authenticated;
grant select (id, household_id, account_id, kind, label, amount_cents, item_date, deleted_by, deleted_at) on trash_items to authenticated;

-- Bank refs of deleted movements: the sync treats them as known, so they are never imported again.
-- Kept after the trash is emptied; removed only when the movement is restored.
create table bank_ref_tombstones (
  account_id uuid not null references accounts(id) on delete cascade,
  bank_ref text not null,
  created_at timestamptz not null default now(),
  primary key (account_id, bank_ref)
);
alter table bank_ref_tombstones enable row level security;
create policy bank_ref_tombstones_select on bank_ref_tombstones for select using (account_id in (select visible_account_ids()));
revoke insert, update, delete on bank_ref_tombstones from anon, authenticated;

-- Sets `field` to null when the row it points to no longer exists (e.g. a rule deleted meanwhile).
create function trash_clear_missing(p_row jsonb, p_field text, p_table regclass) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_found boolean;
begin
  if p_row->>p_field is null then return p_row; end if;
  execute format('select exists (select 1 from %s where id = $1)', p_table) into v_found using (p_row->>p_field)::uuid;
  return case when v_found then p_row else jsonb_set(p_row, array[p_field], 'null'::jsonb) end;
end $$;
revoke execute on function trash_clear_missing from public, anon, authenticated;

-- Moves a movement to the trash with the other side of its transfer and its fee rows.
create function trash_transaction(p_id uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  t transactions;
  v_ids uuid[];
  v_rows jsonb;
  v_changes jsonb;
  v_item uuid;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  select * into t from transactions where id = p_id and account_id in (select visible_account_ids()) for update;
  if t.id is null then raise exception 'movement not found' using errcode = 'P0002'; end if;
  if t.parent_transaction_id is not null then raise exception 'fee rows follow their payment' using errcode = '22023'; end if;

  -- Both sides of a transfer, also a side on an account the caller cannot see.
  select array_agg(id) into v_ids from transactions
  where parent_transaction_id is null
    and (id = t.id or (t.transfer_group_id is not null and transfer_group_id = t.transfer_group_id));
  -- Payments first, then their fee rows: the restore inserts in this order.
  select jsonb_agg(to_jsonb(x) order by x.parent_transaction_id nulls first, x.id) into v_rows
  from transactions x where x.id = any(v_ids) or x.parent_transaction_id = any(v_ids);
  select coalesce(jsonb_agg(to_jsonb(c)), '[]'::jsonb) into v_changes
  from bank_sync_batch_changes c where c.transaction_id in (select (r->>'id')::uuid from jsonb_array_elements(v_rows) r);

  insert into bank_ref_tombstones (account_id, bank_ref)
  select distinct (r->>'account_id')::uuid, ref
  from jsonb_array_elements(v_rows) r, unnest(array[r->>'bank_ref', r->>'bank_batch_ref']) ref
  where ref is not null
  on conflict do nothing;

  insert into trash_items (household_id, account_id, kind, label, amount_cents, item_date, payload, deleted_by)
  values (t.household_id, t.account_id, 'transaction', t.description, t.amount_cents, t.booked_on,
          jsonb_build_object('transactions', v_rows, 'batch_changes', v_changes), auth.uid())
  returning id into v_item;

  -- Fee rows go with the FK cascade.
  delete from transactions where id = any(v_ids);
  return v_item;
end $$;
revoke execute on function trash_transaction from public, anon;
grant execute on function trash_transaction to authenticated;

-- Moves a recurring rule to the trash with its overrides; its movements stay and are relinked on restore.
create function trash_rule(p_id uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  r recurring_rules;
  v_item uuid;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  select * into r from recurring_rules where id = p_id and account_id in (select visible_account_ids()) for update;
  if r.id is null then raise exception 'rule not found' using errcode = 'P0002'; end if;
  insert into trash_items (household_id, account_id, kind, label, amount_cents, payload, deleted_by)
  values (r.household_id, r.account_id, 'rule', r.description, r.amount_cents,
          jsonb_build_object(
            'rule', to_jsonb(r),
            'overrides', coalesce((select jsonb_agg(to_jsonb(o)) from rule_occurrence_overrides o where o.rule_id = r.id), '[]'::jsonb),
            'linked', coalesce((select jsonb_agg(id) from transactions where recurring_rule_id = r.id), '[]'::jsonb)),
          auth.uid())
  returning id into v_item;
  delete from recurring_rules where id = r.id;
  return v_item;
end $$;
revoke execute on function trash_rule from public, anon;
grant execute on function trash_rule to authenticated;

-- Moves a contribution to the trash; its movements stay and are relinked on restore.
create function trash_contribution(p_id uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  c contribution_rules;
  v_item uuid;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  select * into c from contribution_rules where id = p_id and from_account_id in (select visible_account_ids()) for update;
  if c.id is null then raise exception 'contribution not found' using errcode = 'P0002'; end if;
  insert into trash_items (household_id, account_id, kind, label, amount_cents, payload, deleted_by)
  values (c.household_id, c.from_account_id, 'contribution', c.description, c.fixed_cents,
          jsonb_build_object(
            'contribution', to_jsonb(c),
            'linked', coalesce((select jsonb_agg(id) from transactions where contribution_rule_id = c.id), '[]'::jsonb)),
          auth.uid())
  returning id into v_item;
  delete from contribution_rules where id = c.id;
  return v_item;
end $$;
revoke execute on function trash_contribution from public, anon;
grant execute on function trash_contribution to authenticated;

-- Trash item the caller can see, locked.
create function trash_item_for_caller(p_id uuid) returns trash_items
language plpgsql security definer set search_path = public as $$
declare
  i trash_items;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  select * into i from trash_items
  where id = p_id and household_id in (select my_household_ids()) and account_id in (select visible_account_ids())
  for update;
  if i.id is null then raise exception 'trash item not found' using errcode = 'P0002'; end if;
  return i;
end $$;
revoke execute on function trash_item_for_caller from public, anon, authenticated;

-- Puts an item back as it was, with the same ids. References to rows deleted meanwhile are cleared;
-- a movement recorded again since (same occurrence or bank ref) blocks the restore (23505).
create function restore_trash_item(p_id uuid) returns text
language plpgsql security definer set search_path = public as $$
declare
  i trash_items;
  x jsonb;
  v_row jsonb;
begin
  i := trash_item_for_caller(p_id);

  if i.kind = 'transaction' then
    for x in select * from jsonb_array_elements(i.payload->'transactions') loop
      v_row := trash_clear_missing(x, 'category_id', 'categories');
      v_row := trash_clear_missing(v_row, 'recurring_rule_id', 'recurring_rules');
      v_row := trash_clear_missing(v_row, 'contribution_rule_id', 'contribution_rules');
      v_row := trash_clear_missing(v_row, 'counterpart_account_id', 'accounts');
      v_row := trash_clear_missing(v_row, 'import_batch_id', 'import_batches');
      v_row := trash_clear_missing(v_row, 'bank_sync_batch_id', 'bank_sync_batches');
      v_row := trash_clear_missing(v_row, 'created_by', 'auth.users');
      insert into transactions select (jsonb_populate_record(null::transactions, v_row)).*;
      delete from bank_ref_tombstones
      where account_id = (x->>'account_id')::uuid and bank_ref in (x->>'bank_ref', x->>'bank_batch_ref');
    end loop;
    insert into bank_sync_batch_changes
    select (jsonb_populate_record(null::bank_sync_batch_changes, c)).*
    from jsonb_array_elements(i.payload->'batch_changes') c
    where exists (select 1 from bank_sync_batches b where b.id = (c->>'batch_id')::uuid)
    on conflict do nothing;

  elsif i.kind = 'rule' then
    v_row := trash_clear_missing(i.payload->'rule', 'category_id', 'categories');
    v_row := trash_clear_missing(v_row, 'counterpart_account_id', 'accounts');
    v_row := trash_clear_missing(v_row, 'created_by', 'auth.users');
    insert into recurring_rules select (jsonb_populate_record(null::recurring_rules, v_row)).*;
    insert into rule_occurrence_overrides
    select (jsonb_populate_record(null::rule_occurrence_overrides, trash_clear_missing(o, 'created_by', 'auth.users'))).*
    from jsonb_array_elements(i.payload->'overrides') o
    on conflict do nothing;
    update transactions set recurring_rule_id = (v_row->>'id')::uuid
    where id in (select (l #>> '{}')::uuid from jsonb_array_elements(i.payload->'linked') l) and recurring_rule_id is null;

  else
    v_row := trash_clear_missing(i.payload->'contribution', 'spending_account_id', 'accounts');
    v_row := trash_clear_missing(v_row, 'created_by', 'auth.users');
    insert into contribution_rules select (jsonb_populate_record(null::contribution_rules, v_row)).*;
    update transactions set contribution_rule_id = (v_row->>'id')::uuid
    where id in (select (l #>> '{}')::uuid from jsonb_array_elements(i.payload->'linked') l) and contribution_rule_id is null;
  end if;

  delete from trash_items where id = i.id;
  return i.kind;
end $$;
revoke execute on function restore_trash_item from public, anon;
grant execute on function restore_trash_item to authenticated;

-- "Elimina definitivamente": the item can no longer be restored (bank tombstones stay).
create function purge_trash_item(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  i trash_items;
begin
  i := trash_item_for_caller(p_id);
  delete from trash_items where id = i.id;
end $$;
revoke execute on function purge_trash_item from public, anon;
grant execute on function purge_trash_item to authenticated;
