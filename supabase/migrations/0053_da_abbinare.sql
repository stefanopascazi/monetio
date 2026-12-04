-- "Da abbinare" (#146): every bank movement enters the ledger right away, so the balance always equals
-- the bank's. Matching a stored bank row with expectations happens afterwards: proposals, manual
-- matches and the undo of automatic ones. Pairs a person rejects are never proposed again.

create table bank_match_rejections (
  id bigserial primary key,
  household_id uuid not null references households(id) on delete cascade,
  account_id uuid not null references accounts(id) on delete cascade,
  bank_ref text not null,
  -- Transaction id of the expectation, or `v:<agenda key>` for an occurrence not recorded yet.
  expectation text not null check (length(expectation) <= 200),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (account_id, bank_ref, expectation)
);
alter table bank_match_rejections enable row level security;
create policy bank_match_rejections_select on bank_match_rejections for select using (account_id in (select visible_account_ids()));
revoke insert, update, delete on bank_match_rejections from anon, authenticated;

-- Items still waiting in the old "Da rivedere" queue enter the ledger as plain bank movements.
insert into transactions (household_id, account_id, kind, status, source, amount_cents, booked_on, bank_booked_on, description, bank_ref,
                          bank_description, bank_sync_batch_id)
select r.household_id, r.account_id, case when r.amount_cents >= 0 then 'income' else 'expense' end::transaction_kind,
       'booked', 'bank', r.amount_cents, r.booked_on, r.booked_on, r.description, r.bank_ref, left(r.description, 300), r.batch_id
from bank_sync_reviews r
where r.resolved_at is null
on conflict (account_id, bank_ref) where bank_ref is not null do nothing;
update bank_sync_reviews set resolved_at = now(), resolution = 'added' where resolved_at is null;

-- Same as 0050, with movements the preview was unsure about entering the ledger like new ones.
create or replace function confirm_bank_sync(p_bank_account uuid, p_from date, p_balance_cents bigint, p_balance_on date, p_decisions jsonb)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_account uuid;
  v_household uuid;
  v_batch uuid;
  v_inserted integer := 0;
  v_reconciled integer := 0;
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
    if d->>'type' in ('insert', 'review') then
      insert into transactions (household_id, account_id, kind, status, source, amount_cents, booked_on, description, bank_ref,
                                category_id, created_by, bank_sync_batch_id, bank_description)
      values (v_household, v_account,
              case when (d->>'amount_cents')::bigint >= 0 then 'income' else 'expense' end::transaction_kind,
              'booked', 'bank', (d->>'amount_cents')::bigint, (d->>'booked_on')::date, d->>'description', d->>'ref',
              (select id from categories where id = (d->>'category_id')::uuid and household_id = v_household),
              auth.uid(), v_batch, left(d->>'description', 300))
      on conflict (account_id, bank_ref) where bank_ref is not null do nothing;
      get diagnostics v_n = row_count;
      v_inserted := v_inserted + v_n;
    elsif d->>'type' = 'reconcile' and jsonb_typeof(d->'transaction_ids') = 'array' then
      v_n := reconcile_bank_rows(v_account, array(select jsonb_array_elements_text(d->'transaction_ids'))::uuid[],
                                 d->>'ref', (d->>'booked_on')::date, v_batch, (d->>'amount_cents')::bigint, d->>'description');
      if v_n > 0 then v_reconciled := v_reconciled + 1; end if;
    elsif d->>'type' = 'exclude' then
      -- Excluded by the owner: remembered so later syncs skip it, never in the ledger.
      insert into bank_sync_reviews (household_id, account_id, bank_ref, booked_on, amount_cents, description, reason,
                                     resolved_at, resolution, batch_id)
      values (v_household, v_account, d->>'ref', (d->>'booked_on')::date, (d->>'amount_cents')::bigint, d->>'description',
              'excluded', now(), 'ignored', v_batch)
      on conflict (account_id, bank_ref) do nothing;
    end if;
  end loop;

  -- A confirmed preview is always kept, even empty: undoing it brings the preview back.
  update bank_sync_batches set inserted = v_inserted, reconciled = v_reconciled, review = 0 where id = v_batch;

  update bank_accounts
  set sync_from = p_from, sync_confirmed_at = now(), last_synced_at = now(), last_error = null,
      bank_balance_cents = p_balance_cents, bank_balance_on = p_balance_on
  where id = p_bank_account;
end $$;

-- Plain bank row visible to the caller, locked; raises when it is not one.
create function visible_bank_row(p_row uuid) returns transactions
language plpgsql security definer set search_path = public as $$
declare
  b transactions%rowtype;
begin
  select * into b from transactions
  where id = p_row and account_id in (select visible_account_ids()) and source = 'bank' and bank_ref is not null
    and recurring_rule_id is null and contribution_rule_id is null and transfer_group_id is null and parent_transaction_id is null
  for update;
  if b.id is null then raise exception 'bank movement not available' using errcode = 'P0002'; end if;
  return b;
end $$;
revoke execute on function visible_bank_row(uuid) from public, anon, authenticated;

-- A person matches bank rows with expectations of the same account: one bank row paying one or more
-- expectations (the largest absorbs any difference: the bank amount counts), or several bank rows
-- paying one expectation (it takes the first payment, the others keep their own rows and its category).
create function match_bank_rows(p_rows uuid[], p_ids uuid[]) returns integer
language plpgsql security definer set search_path = public as $$
declare
  b transactions%rowtype;
  e transactions%rowtype;
  v_diff bigint;
  v_big uuid;
  v_first uuid;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if coalesce(cardinality(p_rows), 0) = 0 or coalesce(cardinality(p_ids), 0) = 0
     or (cardinality(p_rows) > 1 and cardinality(p_ids) > 1) then
    raise exception 'invalid input' using errcode = '22023';
  end if;
  b := visible_bank_row(p_rows[1]);
  if (select count(*) from transactions
      where id = any(p_ids) and account_id = b.account_id and bank_ref is null and bank_batch_ref is null
        and parent_transaction_id is null) <> cardinality(p_ids) then
    raise exception 'expectation not available' using errcode = 'P0002';
  end if;

  if cardinality(p_rows) = 1 then
    if cardinality(p_ids) > 1 then
      v_diff := b.amount_cents - (select sum(amount_cents) from transactions where id = any(p_ids));
      if v_diff <> 0 then
        select id into v_big from transactions where id = any(p_ids) order by abs(amount_cents) desc, id limit 1;
        update transactions set amount_cents = amount_cents + v_diff, updated_at = now()
        where id = v_big and sign(amount_cents + v_diff) = sign(amount_cents);
        if not found then raise exception 'difference too large' using errcode = '22023'; end if;
      end if;
    end if;
    if merge_bank_row(b.account_id, b.id, p_ids, null) = 0 then raise exception 'match refused' using errcode = 'P0002'; end if;
    return cardinality(p_ids);
  end if;

  -- Several bank rows, one expectation.
  for v_first in select id from unnest(p_rows) as id loop
    perform visible_bank_row(v_first);
    if not exists (select 1 from transactions where id = v_first and account_id = b.account_id) then
      raise exception 'bank movement not available' using errcode = 'P0002';
    end if;
  end loop;
  select * into e from transactions where id = p_ids[1];
  select id into v_first from transactions where id = any(p_rows) order by booked_on, id limit 1;
  if merge_bank_row(b.account_id, v_first, p_ids, null) = 0 then raise exception 'match refused' using errcode = 'P0002'; end if;
  update transactions set category_id = coalesce(category_id, e.category_id), updated_at = now()
  where id = any(p_rows) and id <> v_first;
  return cardinality(p_rows);
end $$;
revoke execute on function match_bank_rows(uuid[], uuid[]) from public, anon;
grant execute on function match_bank_rows(uuid[], uuid[]) to authenticated;

-- "Non è questo": the bank row is never proposed again with these expectations.
create function reject_bank_match(p_row uuid, p_expectations text[]) returns void
language plpgsql security definer set search_path = public as $$
declare
  b transactions%rowtype;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if coalesce(cardinality(p_expectations), 0) = 0 then raise exception 'invalid input' using errcode = '22023'; end if;
  b := visible_bank_row(p_row);
  insert into bank_match_rejections (household_id, account_id, bank_ref, expectation, created_by)
  select b.household_id, b.account_id, b.bank_ref, x, auth.uid() from unnest(p_expectations) as x
  on conflict do nothing;
end $$;
revoke execute on function reject_bank_match(uuid, text[]) from public, anon;
grant execute on function reject_bank_match(uuid, text[]) to authenticated;

-- Agenda key of a recorded occurrence, as the engine names it before it is recorded (`v:` + key).
create function occurrence_candidate_id(t transactions) returns text
language sql stable set search_path = public as $$
  select case
    when t.recurring_rule_id is not null then
      'v:r:' || t.recurring_rule_id || '|' ||
      case when (select frequency from recurring_rules where id = t.recurring_rule_id) = 'weekly'
           then t.occurrence_date::text else to_char(t.occurrence_date, 'YYYY-MM') end
    when t.contribution_rule_id is not null then 'v:c:' || t.contribution_rule_id || '|' || to_char(t.occurrence_date, 'YYYY-MM')
  end
$$;
revoke execute on function occurrence_candidate_id(transactions) from public, anon, authenticated;

-- Matches the worker made on its own in the last days (still in place), for "Annulla".
create function recent_auto_matches(p_since timestamptz)
returns table (account_id uuid, bank_ref text, matched_at timestamptz, transaction_ids uuid[])
language sql stable security definer set search_path = public as $$
  select t.account_id, coalesce(t.bank_ref, t.bank_batch_ref), max(b.created_at), array_agg(distinct t.id)
  from bank_sync_batch_changes ch
  join bank_sync_batches b on b.id = ch.batch_id and b.kind = 'worker' and b.undone_at is null and b.created_at >= p_since
  join transactions t on t.id = ch.transaction_id and (t.bank_ref is not null or t.bank_batch_ref is not null)
  where t.account_id in (select visible_account_ids())
  group by t.account_id, coalesce(t.bank_ref, t.bank_batch_ref)
$$;
revoke execute on function recent_auto_matches(timestamptz) from public, anon;
grant execute on function recent_auto_matches(timestamptz) to authenticated;

-- Undoes one automatic match: the bank movement is back as a plain row, the expectations as they were
-- (occurrences the sync recorded for it go back to the agenda), and the pairs are rejected.
create function unmatch_bank(p_account uuid, p_ref text) returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_ids uuid[];
  v_household uuid;
  v_amount bigint;
  v_on date;
  v_text text;
  v_iban text;
  v_batch uuid;
  v_deleted bigint;
  v_row jsonb;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if p_account not in (select visible_account_ids()) then raise exception 'match not found' using errcode = 'P0002'; end if;

  select array_agg(id order by id), min(household_id::text)::uuid, sum(amount_cents),
         min(coalesce(bank_booked_on, booked_on)), max(bank_description), max(bank_counterparty_iban)
    into v_ids, v_household, v_amount, v_on, v_text, v_iban
  from transactions
  where account_id = p_account and (bank_ref = p_ref or bank_batch_ref = p_ref) and source <> 'bank';
  if v_ids is null then raise exception 'match not found' using errcode = 'P0002'; end if;
  perform 1 from transactions where id = any(v_ids) for update;

  select ch.batch_id into v_batch from bank_sync_batch_changes ch join bank_sync_batches b on b.id = ch.batch_id
  where ch.transaction_id = any(v_ids) order by b.created_at desc limit 1;

  insert into bank_match_rejections (household_id, account_id, bank_ref, expectation, created_by)
  select v_household, p_account, p_ref,
         case when t.bank_sync_batch_id is not null then occurrence_candidate_id(t) else t.id::text end, auth.uid()
  from transactions t where t.id = any(v_ids)
  on conflict do nothing;

  -- Occurrences the sync recorded to settle this movement: removed with their other leg and fee.
  delete from transactions o using transactions t
  where t.id = any(v_ids) and t.bank_sync_batch_id is not null
    and (t.recurring_rule_id is not null or t.contribution_rule_id is not null)
    and (o.id = t.id or (t.transfer_group_id is not null and o.transfer_group_id = t.transfer_group_id));

  -- The others take back what they were before the match (the mirror trigger follows on transfers).
  update transactions t
  set amount_cents = coalesce(ch.prev_amount_cents, t.amount_cents), booked_on = coalesce(ch.prev_booked_on, t.booked_on),
      status = coalesce(ch.prev_status, t.status), bank_ref = null, bank_batch_ref = null, bank_booked_on = null,
      bank_description = null, bank_counterparty_iban = null, updated_at = now()
  from (select x.id, c.prev_amount_cents, c.prev_booked_on, c.prev_status
        from unnest(v_ids) as x(id)
        left join lateral (select c.* from bank_sync_batch_changes c join bank_sync_batches b on b.id = c.batch_id
                           where c.transaction_id = x.id order by b.created_at desc limit 1) c on true) ch
  where t.id = ch.id;
  delete from bank_sync_batch_changes where transaction_id = any(v_ids);

  -- The bank movement itself: as stored before a merge, else rebuilt from the bank's data.
  select id, row_data into v_deleted, v_row from bank_sync_batch_deletions
  where row_data->>'account_id' = p_account::text and row_data->>'bank_ref' = p_ref
  order by id desc limit 1;
  if v_row is not null then
    insert into transactions select (jsonb_populate_record(null::transactions, v_row)).* on conflict do nothing;
    delete from bank_sync_batch_deletions where id = v_deleted;
  else
    insert into transactions (household_id, account_id, kind, status, source, amount_cents, booked_on, bank_booked_on, description, bank_ref,
                              bank_description, bank_counterparty_iban, bank_sync_batch_id)
    values (v_household, p_account, case when v_amount >= 0 then 'income' else 'expense' end::transaction_kind, 'booked', 'bank',
            v_amount, v_on, v_on, coalesce(v_text, 'Operazione bancaria'), p_ref, v_text, v_iban, v_batch);
  end if;
  return cardinality(v_ids);
end $$;
revoke execute on function unmatch_bank(uuid, text) from public, anon;
grant execute on function unmatch_bank(uuid, text) to authenticated;
