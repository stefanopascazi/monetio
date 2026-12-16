-- Movement totals for several accounts (#33): p_account becomes p_accounts, null or empty = all.
drop function if exists transaction_totals(uuid, date, date, uuid, uuid, text, transaction_status);

create function transaction_totals(
  p_household uuid,
  p_from date default null,
  p_to date default null,
  p_accounts uuid[] default null,
  p_category uuid default null,
  p_search text default null,
  p_status transaction_status default null
) returns table (count bigint, income_cents bigint, expense_cents bigint)
language sql stable security invoker set search_path = public as $$
  with rows as (
    select t.* from transactions t
    where t.household_id = p_household
      and (p_from is null or t.booked_on >= p_from)
      and (p_to is null or t.booked_on <= p_to)
      and (coalesce(cardinality(p_accounts), 0) = 0 or t.account_id = any(p_accounts))
      and (p_category is null or t.category_id = p_category)
      and (p_status is null or t.status = p_status)
      and (p_search is null or t.description ilike '%' || p_search || '%')
  ),
  counted as (
    select * from rows
    where status = 'booked'
      and not (kind = 'transfer' and (counterpart_account_id is null or counterpart_account_id in (select id from accounts)))
  )
  select
    (select count(*) from rows),
    coalesce((select sum(amount_cents) from counted where amount_cents >= 0), 0)::bigint,
    coalesce((select -sum(amount_cents) from counted where amount_cents < 0), 0)::bigint
$$;
revoke execute on function transaction_totals from anon;
grant execute on function transaction_totals to authenticated;
