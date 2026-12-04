-- Reconciliation engine (#144): a single expectation may now be reconciled with a bank amount that
-- differs from the estimate (strong identity evidence), so the row takes the bank amount; the transfer
-- mirror trigger carries it to the other leg. The bank's own text and counterparty IBAN are kept on
-- every row the bank touched, as evidence for learning (#145).
alter table transactions
  add column bank_description text check (length(bank_description) <= 300),
  add column bank_counterparty_iban text check (length(bank_counterparty_iban) <= 34);

drop function reconcile_bank_rows(uuid, uuid[], text, date);
drop function reconcile_bank_rows(uuid, uuid[], text, date, uuid);

-- p_amount_cents applies to a single row only: a cumulative payment matches the exact sum.
create function reconcile_bank_rows(p_account uuid, p_ids uuid[], p_ref text, p_booked_on date, p_batch uuid,
                                    p_amount_cents bigint default null, p_bank_description text default null,
                                    p_counterparty_iban text default null) returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_single boolean := cardinality(p_ids) = 1;
begin
  if coalesce(cardinality(p_ids), 0) = 0 then return 0; end if;
  if (select count(*) from transactions
      where id = any(p_ids) and account_id = p_account and bank_ref is null and bank_batch_ref is null) <> cardinality(p_ids) then
    return 0;
  end if;
  -- Never flip the sign of an expectation.
  if v_single and p_amount_cents is not null and exists (
    select 1 from transactions where id = p_ids[1] and sign(amount_cents) <> sign(p_amount_cents)
  ) then
    return 0;
  end if;

  perform snapshot_bank_rows(p_batch, p_ids);

  update transactions
  set bank_ref = case when v_single then p_ref end,
      bank_batch_ref = case when v_single then null else p_ref end,
      amount_cents = case when v_single and p_amount_cents is not null then p_amount_cents else amount_cents end,
      booked_on = case when status = 'planned' then p_booked_on else booked_on end,
      bank_booked_on = p_booked_on,
      bank_description = left(p_bank_description, 300),
      bank_counterparty_iban = p_counterparty_iban,
      status = 'booked',
      updated_at = now()
  where id = any(p_ids);

  update transactions f
  set status = 'booked', booked_on = p.booked_on, updated_at = now()
  from transactions p
  where f.parent_transaction_id = p.id and p.id = any(p_ids) and f.status = 'planned';

  return cardinality(p_ids);
end $$;
revoke execute on function reconcile_bank_rows(uuid, uuid[], text, date, uuid, bigint, text, text) from public, anon, authenticated;

-- Old signature kept for a worker still running the previous release (no batch recorded).
create function reconcile_bank_rows(p_account uuid, p_ids uuid[], p_ref text, p_booked_on date) returns integer
language sql security definer set search_path = public as $$
  select reconcile_bank_rows(p_account, p_ids, p_ref, p_booked_on, null::uuid)
$$;
revoke execute on function reconcile_bank_rows(uuid, uuid[], text, date) from public, anon, authenticated;

-- Same as 0036, passing the bank amount and text of single reconciliations.
create or replace function confirm_bank_sync(p_bank_account uuid, p_from date, p_balance_cents bigint, p_balance_on date, p_decisions jsonb)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_account uuid;
  v_household uuid;
  v_batch uuid;
  v_inserted integer := 0;
  v_reconciled integer := 0;
  v_review integer := 0;
  v_n integer;
  d jsonb;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if p_from is null or jsonb_typeof(p_decisions) <> 'array' then raise exception 'invalid input' using errcode = '22023'; end if;

  select ba.account_id, c.household_id into v_account, v_household
  from bank_accounts ba join bank_connections c on c.id = ba.connection_id
  where ba.id = p_bank_account and c.user_id = auth.uid() and c.status = 'active'
    and ba.account_id is not null and ba.sync_confirmed_at is null
  for update of ba;
  if v_account is null then raise exception 'bank account not available' using errcode = 'P0002'; end if;

  v_batch := open_bank_sync_batch(p_bank_account, 'preview');

  for d in select * from jsonb_array_elements(p_decisions) loop
    if d->>'type' = 'insert' then
      insert into transactions (household_id, account_id, kind, status, source, amount_cents, booked_on, description, bank_ref,
                                category_id, created_by, bank_sync_batch_id)
      values (v_household, v_account,
              case when (d->>'amount_cents')::bigint >= 0 then 'income' else 'expense' end::transaction_kind,
              'booked', 'bank', (d->>'amount_cents')::bigint, (d->>'booked_on')::date, d->>'description', d->>'ref',
              (select id from categories where id = (d->>'category_id')::uuid and household_id = v_household),
              auth.uid(), v_batch)
      on conflict (account_id, bank_ref) where bank_ref is not null do nothing;
      get diagnostics v_n = row_count;
      v_inserted := v_inserted + v_n;
    elsif d->>'type' = 'reconcile' and jsonb_typeof(d->'transaction_ids') = 'array' then
      v_n := reconcile_bank_rows(v_account, array(select jsonb_array_elements_text(d->'transaction_ids'))::uuid[],
                                 d->>'ref', (d->>'booked_on')::date, v_batch, (d->>'amount_cents')::bigint, d->>'description');
      if v_n > 0 then v_reconciled := v_reconciled + 1; end if;
    elsif d->>'type' in ('review', 'exclude') then
      insert into bank_sync_reviews (household_id, account_id, bank_ref, booked_on, amount_cents, description, reason,
                                     candidate_transaction_id, resolved_at, resolution, batch_id)
      values (v_household, v_account, d->>'ref', (d->>'booked_on')::date, (d->>'amount_cents')::bigint, d->>'description',
              case when d->>'type' = 'exclude' then 'excluded' else d->>'reason' end,
              (select id from transactions where id = (d->>'candidate_id')::uuid and account_id = v_account),
              case when d->>'type' = 'exclude' then now() end,
              case when d->>'type' = 'exclude' then 'ignored' end,
              v_batch)
      on conflict (account_id, bank_ref) do nothing;
      get diagnostics v_n = row_count;
      v_review := v_review + v_n;
    end if;
  end loop;

  -- A confirmed preview is always kept, even empty: undoing it brings the preview back.
  update bank_sync_batches set inserted = v_inserted, reconciled = v_reconciled, review = v_review where id = v_batch;

  update bank_accounts
  set sync_from = p_from, sync_confirmed_at = now(), last_synced_at = now(), last_error = null,
      bank_balance_cents = p_balance_cents, bank_balance_on = p_balance_on
  where id = p_bank_account;
end $$;
