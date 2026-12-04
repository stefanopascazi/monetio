-- Bank movements already stored as new are merged into the expectation they pay (#144): by the worker
-- when the engine is sure (undoable with the sync batch), or by a person confirming a due item.
-- The bank row goes away, the expectation keeps its rule and category and takes the bank's data.

-- Rows a batch deleted, restored by undo_bank_sync. Written only by security definer functions.
create table bank_sync_batch_deletions (
  id bigserial primary key,
  batch_id uuid not null references bank_sync_batches(id) on delete cascade,
  row_data jsonb not null
);
create index bank_sync_batch_deletions_batch_id_idx on bank_sync_batch_deletions (batch_id);
alter table bank_sync_batch_deletions enable row level security;

-- A plain bank row (no rule, no transfer) merged into p_ids, which must be open rows of the same
-- account. Returns 0 and changes nothing when either side is no longer available.
create function merge_bank_row(p_account uuid, p_row uuid, p_ids uuid[], p_batch uuid) returns integer
language plpgsql security definer set search_path = public as $$
declare
  b transactions%rowtype;
  v_single boolean := cardinality(p_ids) = 1;
  v_n integer;
begin
  if coalesce(cardinality(p_ids), 0) = 0 or p_row = any(p_ids) then return 0; end if;
  select * into b from transactions
  where id = p_row and account_id = p_account and source = 'bank' and bank_ref is not null
    and recurring_rule_id is null and contribution_rule_id is null and transfer_group_id is null and parent_transaction_id is null
  for update;
  if b.id is null then return 0; end if;
  if (select count(*) from transactions
      where id = any(p_ids) and account_id = p_account and bank_ref is null and bank_batch_ref is null) <> cardinality(p_ids) then
    return 0;
  end if;
  -- A cumulative payment must match the sum exactly; a single row takes the bank amount (same sign).
  if v_single then
    if exists (select 1 from transactions where id = p_ids[1] and sign(amount_cents) <> sign(b.amount_cents)) then return 0; end if;
  elsif (select sum(amount_cents) from transactions where id = any(p_ids)) <> b.amount_cents then
    return 0;
  end if;

  if p_batch is not null then
    insert into bank_sync_batch_deletions (batch_id, row_data) values (p_batch, to_jsonb(b));
  end if;
  delete from transactions where id = b.id;

  v_n := reconcile_bank_rows(p_account, p_ids, b.bank_ref, b.booked_on, p_batch,
                             case when v_single then b.amount_cents end, coalesce(b.bank_description, b.description), b.bank_counterparty_iban);
  -- The checks above mirror reconcile_bank_rows: a refusal here would lose the bank row.
  if v_n = 0 then raise exception 'merge refused after delete' using errcode = '55000'; end if;
  -- Execution date stays as the movement's date, the bank booking day as recorded by the sync (#133).
  update transactions set booked_on = b.booked_on, bank_booked_on = coalesce(b.bank_booked_on, b.booked_on)
  where id = any(p_ids);
  return v_n;
end $$;
revoke execute on function merge_bank_row(uuid, uuid, uuid[], uuid) from public, anon, authenticated;

-- The same for a person: links a bank row to a movement they just recorded for a due item.
create function link_bank_row(p_row uuid, p_transaction uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_account uuid;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  select account_id into v_account from transactions
  where id = p_row and account_id in (select visible_account_ids());
  if v_account is null or not exists (
    select 1 from transactions where id = p_transaction and account_id = v_account
  ) then
    raise exception 'movement not found' using errcode = 'P0002';
  end if;
  if merge_bank_row(v_account, p_row, array[p_transaction], null) = 0 then
    raise exception 'movement not available' using errcode = 'P0002';
  end if;
end $$;
revoke execute on function link_bank_row(uuid, uuid) from public, anon;
grant execute on function link_bank_row(uuid, uuid) to authenticated;

-- Same as 0036, restoring the bank rows the batch merged.
create or replace function undo_bank_sync(p_batch uuid) returns integer
language plpgsql security definer set search_path = public as $$
declare
  b bank_sync_batches%rowtype;
  n integer;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '42501'; end if;

  select bsb.* into b from bank_sync_batches bsb
  join bank_accounts ba on ba.id = bsb.bank_account_id
  join bank_connections c on c.id = ba.connection_id
  where bsb.id = p_batch and bsb.undone_at is null and c.user_id = auth.uid()
  for update of bsb;
  if b.id is null then raise exception 'batch not found' using errcode = 'P0002'; end if;
  if exists (select 1 from bank_sync_batches where account_id = b.account_id and undone_at is null and created_at > b.created_at) then
    raise exception 'newer batch first' using errcode = '55000';
  end if;

  -- Merged or reconciled movements: previous values back, no bank reference (the mirror trigger
  -- carries amount, date and status to the other side of a transfer).
  update transactions t
  set amount_cents = ch.prev_amount_cents, booked_on = ch.prev_booked_on, status = ch.prev_status,
      bank_ref = null, bank_batch_ref = null, updated_at = now()
  from bank_sync_batch_changes ch
  where ch.batch_id = b.id and ch.transaction_id = t.id;

  -- Inserted movements later turned into transfers with an older movement keep that movement,
  -- turned back into a plain income/expense (as undo_import does).
  update transactions o set
      kind = case when o.amount_cents > 0 then 'income'::transaction_kind else 'expense'::transaction_kind end,
      counterpart_account_id = null,
      transfer_group_id = null
    from transactions i
    where i.bank_sync_batch_id = b.id and i.transfer_group_id is not null
      and o.transfer_group_id = i.transfer_group_id and o.id <> i.id
      and o.bank_sync_batch_id is distinct from b.id and o.parent_transaction_id is null;
  delete from transactions where bank_sync_batch_id = b.id;
  get diagnostics n = row_count;

  -- Bank rows merged into expectations by this batch come back as they were (#144).
  insert into transactions
  select (jsonb_populate_record(null::transactions, d.row_data)).*
  from bank_sync_batch_deletions d where d.batch_id = b.id
  on conflict do nothing;
  delete from bank_sync_batch_deletions where batch_id = b.id;

  delete from bank_sync_reviews where batch_id = b.id;
  delete from bank_sync_batch_changes where batch_id = b.id;

  -- The bank account goes back to before the batch: a preview is asked again, a worker run re-reads.
  if b.kind = 'preview' then
    update bank_accounts
    set sync_from = null, sync_confirmed_at = null, last_synced_at = null, last_error = null,
        bank_balance_cents = null, bank_balance_on = null
    where id = b.bank_account_id and account_id = b.account_id;
  else
    update bank_accounts set last_synced_at = b.previous_synced_at
    where id = b.bank_account_id and account_id = b.account_id;
  end if;

  update bank_sync_batches set undone_at = now(), undone_by = auth.uid() where id = b.id;
  return n;
end $$;
