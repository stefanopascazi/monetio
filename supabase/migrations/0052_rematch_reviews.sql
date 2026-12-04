-- Re-matching also settles items waiting in "Da rivedere" (#144): the engine may now be sure of a
-- movement an older sync could not decide. resolved_batch_id remembers which sync batch settled it,
-- so undoing that batch puts the item back in the queue.
alter table bank_sync_reviews add column resolved_batch_id uuid references bank_sync_batches(id) on delete set null;

-- A queued bank movement reconciled with open expectations: they take its data, the item is settled.
create function settle_bank_review(p_review uuid, p_ids uuid[], p_batch uuid) returns integer
language plpgsql security definer set search_path = public as $$
declare
  r bank_sync_reviews%rowtype;
  v_n integer;
begin
  select * into r from bank_sync_reviews where id = p_review and resolved_at is null for update;
  if r.id is null then return 0; end if;
  v_n := reconcile_bank_rows(r.account_id, p_ids, r.bank_ref, r.booked_on, p_batch,
                             case when cardinality(p_ids) = 1 then r.amount_cents end, r.description, null);
  if v_n = 0 then return 0; end if;
  update bank_sync_reviews set resolved_at = now(), resolution = 'matched', resolved_batch_id = p_batch where id = r.id;
  return v_n;
end $$;
revoke execute on function settle_bank_review(uuid, uuid[], uuid) from public, anon, authenticated;

-- Same as 0051, putting back the queue items the batch settled.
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

  -- Items settled by this batch's re-matching go back to the queue.
  update bank_sync_reviews set resolved_at = null, resolution = null, resolved_batch_id = null where resolved_batch_id = b.id;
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
