-- Integrity checks for bank reconciliation (#163): the checks of 0039/0040 predate the matching engine
-- (#143). Same privacy rule: ids, dates, counts and short hashes only, never amounts, texts or refs.

create or replace function integrity_findings()
returns table ("check" text, subject text, household_id uuid, details jsonb)
language sql stable security definer set search_path = public as $$
  -- A rule or contribution booked twice in the same month on the same account (weekly rules excluded).
  select 'rule_double_booking', concat('rule:', t.recurring_rule_id, ':', t.account_id, ':', to_char(date_trunc('month', t.occurrence_date), 'YYYY-MM')),
         t.household_id,
         jsonb_build_object('rule_id', t.recurring_rule_id, 'rule_type', 'recurring', 'account_id', t.account_id,
                            'month', to_char(date_trunc('month', t.occurrence_date), 'YYYY-MM'),
                            'transaction_ids', jsonb_agg(t.id order by t.occurrence_date))
  from transactions t join recurring_rules r on r.id = t.recurring_rule_id
  where t.parent_transaction_id is null and r.frequency <> 'weekly' and t.occurrence_date is not null
  group by t.household_id, t.recurring_rule_id, t.account_id, date_trunc('month', t.occurrence_date)
  having count(*) > 1
  union all
  select 'rule_double_booking', concat('contribution:', t.contribution_rule_id, ':', t.account_id, ':', to_char(date_trunc('month', t.occurrence_date), 'YYYY-MM')),
         t.household_id,
         jsonb_build_object('rule_id', t.contribution_rule_id, 'rule_type', 'contribution', 'account_id', t.account_id,
                            'month', to_char(date_trunc('month', t.occurrence_date), 'YYYY-MM'),
                            'transaction_ids', jsonb_agg(t.id order by t.occurrence_date))
  from transactions t
  where t.parent_transaction_id is null and t.contribution_rule_id is not null and t.occurrence_date is not null
  group by t.household_id, t.contribution_rule_id, t.account_id, date_trunc('month', t.occurrence_date)
  having count(*) > 1
  union all
  -- Linked transfer whose sides disagree, or a group without exactly two sides.
  select 'transfer_mismatch', g.transfer_group_id::text, min(g.household_id::text)::uuid,
         jsonb_build_object('transfer_group_id', g.transfer_group_id, 'transaction_ids', jsonb_agg(g.id order by g.id), 'sides', count(*))
  from transactions g
  where g.transfer_group_id is not null and g.parent_transaction_id is null
  group by g.transfer_group_id
  having count(*) <> 2
      or sum(g.amount_cents) <> 0
      or count(distinct g.booked_on) > 1
      or count(distinct g.status) > 1
      or bool_or(g.counterpart_account_id is null)
      or count(distinct g.account_id) <> 2
      or bool_or(not exists (
           select 1 from transactions o where o.transfer_group_id = g.transfer_group_id and o.id <> g.id
             and o.parent_transaction_id is null and o.account_id = g.counterpart_account_id))
  union all
  -- Movements that lost their anchor.
  select 'orphan_movement', t.id::text, t.household_id,
         jsonb_build_object('transaction_id', t.id, 'account_id', t.account_id, 'booked_on', t.booked_on, 'reason',
           case
             when a.household_id <> t.household_id then 'account_other_household'
             when c.household_id <> t.household_id then 'category_other_household'
             when t.status = 'planned' and t.source = 'rule' and t.recurring_rule_id is null then 'planned_rule_deleted'
             when t.status = 'planned' and t.source = 'contribution' and t.contribution_rule_id is null then 'planned_contribution_deleted'
             else 'planned_on_archived_account'
           end)
  from transactions t
  join accounts a on a.id = t.account_id
  left join categories c on c.id = t.category_id
  where t.parent_transaction_id is null and (
       a.household_id <> t.household_id
    or c.household_id <> t.household_id
    or (t.status = 'planned' and t.source = 'rule' and t.recurring_rule_id is null)
    or (t.status = 'planned' and t.source = 'contribution' and t.contribution_rule_id is null)
    or (t.status = 'planned' and a.archived_at is not null))
  union all
  -- Households nobody can administer.
  select 'household_without_admin', h.id::text, h.id,
         jsonb_build_object('members', (select count(*) from household_members m where m.household_id = h.id),
                            'linked_members', (select count(*) from household_members m where m.household_id = h.id and m.user_id is not null))
  from households h
  where not exists (select 1 from household_members m where m.household_id = h.id and m.role = 'admin' and m.user_id is not null)
  union all
  -- Monthly totals (trigger-maintained, they feed balances) that differ from the booked movements.
  select 'balance_drift', concat(d.account_id, ':', to_char(d.month, 'YYYY-MM')), max(d.household_id::text)::uuid,
         jsonb_build_object('account_id', d.account_id, 'month', to_char(d.month, 'YYYY-MM'), 'buckets', count(*))
  from (
    select coalesce(c.household_id, m.household_id) household_id, coalesce(c.account_id, m.account_id) account_id, coalesce(c.month, m.month) as month
    from (
      select household_id, account_id, date_trunc('month', booked_on)::date as month, category_id, kind, counterpart_account_id,
             sum(amount_cents) total, count(*) n
      from transactions where status = 'booked'
      group by 1, 2, 3, 4, 5, 6
    ) c
    full join monthly_totals m on m.account_id = c.account_id and m.month = c.month and m.kind = c.kind
      and m.category_id is not distinct from c.category_id and m.counterpart_account_id is not distinct from c.counterpart_account_id
    where c.total is distinct from m.total_cents or c.n is distinct from m.count
  ) d
  group by d.account_id, d.month
  union all
  -- The same bank movement counted twice on an account: on a row of its own (or a single match) and as
  -- a cumulative match. Refs are bank identifiers: only an 8-character hash leaves the database.
  select 'bank_double_count', concat(x.account_id, ':', md5(x.ref)), min(x.household_id::text)::uuid,
         jsonb_build_object('account_id', x.account_id, 'ref_hash', left(md5(x.ref), 8),
                            'transaction_ids', jsonb_agg(x.id order by x.id))
  from (
    select id, household_id, account_id, bank_ref as ref, false as cumulative from transactions where bank_ref is not null
    union all
    select id, household_id, account_id, bank_batch_ref, true from transactions where bank_batch_ref is not null
  ) x
  group by x.account_id, x.ref
  having bool_or(x.cumulative) and bool_or(not x.cumulative)
  union all
  -- A cumulative match left with one row (the others deleted or unmatched): its total no longer
  -- equals the bank movement.
  select 'bank_match_broken', concat('batch:', t.account_id, ':', md5(t.bank_batch_ref)), min(t.household_id::text)::uuid,
         jsonb_build_object('reason', 'cumulative_single_row', 'account_id', t.account_id, 'ref_hash', left(md5(t.bank_batch_ref), 8),
                            'transaction_ids', jsonb_agg(t.id))
  from transactions t
  where t.bank_batch_ref is not null
  group by t.account_id, t.bank_batch_ref
  having count(*) < 2
  union all
  -- Matching always books: a matched row still planned never reached the balance.
  select 'bank_match_broken', concat('planned:', t.id), t.household_id,
         jsonb_build_object('reason', 'matched_planned', 'account_id', t.account_id, 'transaction_id', t.id, 'booked_on', t.booked_on)
  from transactions t
  where (t.bank_ref is not null or t.bank_batch_ref is not null) and t.status = 'planned'
  union all
  -- Fee rows follow their payment (#160): same account, same status, matched only with it.
  select 'fee_detached', f.id::text, f.household_id,
         jsonb_build_object('fee_id', f.id, 'payment_id', p.id, 'account_id', f.account_id, 'booked_on', f.booked_on, 'reason',
           case
             when f.account_id <> p.account_id then 'other_account'
             when f.status <> p.status then 'status_differs'
             else 'matched_without_payment'
           end)
  from transactions f
  join transactions p on p.id = f.parent_transaction_id
  where f.account_id <> p.account_id
     or f.status <> p.status
     or (coalesce(f.bank_ref, f.bank_batch_ref) is not null and coalesce(p.bank_ref, p.bank_batch_ref) is null)
  union all
  -- Informational: "Non è questo" choices whose bank movement is gone (sync undone, movement deleted).
  select 'stale_rejection', j.account_id::text, min(j.household_id::text)::uuid,
         jsonb_build_object('account_id', j.account_id, 'rejections', count(*))
  from bank_match_rejections j
  where not exists (select 1 from transactions t
                    where t.account_id = j.account_id and (t.bank_ref = j.bank_ref or t.bank_batch_ref = j.bank_ref))
  group by j.account_id;
$$;
revoke execute on function integrity_findings from public, anon, authenticated;
