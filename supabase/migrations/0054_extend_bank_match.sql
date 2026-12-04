-- Adding expectations to a bank movement already matched (#146): the bank amount stays, the new
-- expectations join the operation (a cumulative payment from now on) and the largest expectation
-- already matched gives up what they take. Undo of an automatic match restores them too.
create function extend_bank_match(p_account uuid, p_ref text, p_ids uuid[]) returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_current uuid[];
  v_largest uuid;
  v_added bigint;
  v_batch uuid;
  r transactions%rowtype;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if coalesce(cardinality(p_ids), 0) = 0 then raise exception 'invalid input' using errcode = '22023'; end if;
  if p_account not in (select visible_account_ids()) then raise exception 'match not found' using errcode = 'P0002'; end if;

  select array_agg(id order by id) into v_current from transactions
  where account_id = p_account and (bank_ref = p_ref or bank_batch_ref = p_ref) and source <> 'bank';
  if v_current is null then raise exception 'match not found' using errcode = 'P0002'; end if;
  perform 1 from transactions where id = any(v_current) or id = any(p_ids) for update;
  if (select count(*) from transactions
      where id = any(p_ids) and account_id = p_account and bank_ref is null and bank_batch_ref is null
        and parent_transaction_id is null and not (id = any(v_current))) <> cardinality(p_ids) then
    raise exception 'expectation not available' using errcode = 'P0002';
  end if;

  -- The bank data of the operation, from any row already matched.
  select * into r from transactions where id = v_current[1];
  select sum(amount_cents) into v_added from transactions where id = any(p_ids);
  select id into v_largest from transactions where id = any(v_current) order by abs(amount_cents) desc, id limit 1;

  -- An automatic match keeps its undo: the new rows are snapshotted in the same sync batch.
  select ch.batch_id into v_batch from bank_sync_batch_changes ch join bank_sync_batches b on b.id = ch.batch_id
  where ch.transaction_id = any(v_current) order by b.created_at desc limit 1;
  if v_batch is not null then perform snapshot_bank_rows(v_batch, p_ids); end if;

  update transactions set amount_cents = amount_cents - v_added, updated_at = now()
  where id = v_largest and sign(amount_cents - v_added) = sign(amount_cents);
  if not found then raise exception 'difference too large' using errcode = '22023'; end if;

  update transactions set bank_ref = null, bank_batch_ref = p_ref, updated_at = now() where id = any(v_current);
  update transactions
  set bank_batch_ref = p_ref, bank_booked_on = r.bank_booked_on, bank_description = r.bank_description,
      bank_counterparty_iban = r.bank_counterparty_iban, booked_on = case when status = 'planned' then r.booked_on else booked_on end,
      status = 'booked', updated_at = now()
  where id = any(p_ids);
  update transactions f set status = 'booked', booked_on = p.booked_on, updated_at = now()
  from transactions p where f.parent_transaction_id = p.id and p.id = any(p_ids) and f.status = 'planned';
  return cardinality(p_ids);
end $$;
revoke execute on function extend_bank_match(uuid, text, uuid[]) from public, anon;
grant execute on function extend_bank_match(uuid, text, uuid[]) to authenticated;
