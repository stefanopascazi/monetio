-- Lighter worker run history (#151): successful runs are aggregated per job and hour instead of one
-- row per run (push-deliver and vps-alerts run every minute); job_runs keeps failures only.
-- admin_health keeps its output shape, so the console (#47) needs no change.

create table job_runs_hourly (
  job text not null,
  hour timestamptz not null,
  runs integer not null check (runs > 0),
  total_ms bigint not null check (total_ms >= 0),
  max_ms integer not null check (max_ms >= 0),
  last_started_at timestamptz not null,
  last_duration_ms integer not null check (last_duration_ms >= 0),
  primary key (job, hour)
);
create index on job_runs_hourly (hour);
alter table job_runs_hourly enable row level security;
revoke all on job_runs_hourly from anon, authenticated;

-- Move the existing successes into the aggregate, then drop them from job_runs.
insert into job_runs_hourly (job, hour, runs, total_ms, max_ms, last_started_at, last_duration_ms)
select job, date_trunc('hour', started_at at time zone 'UTC') at time zone 'UTC', count(*), sum(duration_ms), max(duration_ms),
       max(started_at), (array_agg(duration_ms order by started_at desc))[1]
from job_runs where status = 'success'
group by 1, 2;
delete from job_runs where status = 'success';

comment on table job_runs is 'Failed worker runs only (#151); successes are in job_runs_hourly. Kept 30 days.';

create or replace function admin_health() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v jsonb;
begin
  if not is_sysadmin() then raise exception 'not a sysadmin' using errcode = '42501'; end if;
  select jsonb_build_object(
    'generated_at', now(),
    'jobs', coalesce((
      select jsonb_agg(j order by j->>'job') from (
        select jsonb_build_object(
          'job', names.job,
          'last_success_at', l.last_success_at,
          -- Latest of the last failure and the last aggregated success.
          'last_run', (
            select jsonb_build_object('started_at', r.started_at, 'duration_ms', r.duration_ms, 'status', r.status, 'error', r.error)
            from (
              (select f.started_at, f.duration_ms, f.status, f.error from job_runs f
               where f.job = names.job order by f.started_at desc limit 1)
              union all
              (select h.last_started_at, h.last_duration_ms, 'success', null from job_runs_hourly h
               where h.job = names.job order by h.hour desc limit 1)
            ) r order by r.started_at desc limit 1),
          'runs_24h', coalesce(s.runs, 0) + coalesce(f.runs, 0),
          'failures_24h', coalesce(f.runs, 0),
          'avg_duration_ms_24h', round((coalesce(s.total_ms, 0) + coalesce(f.total_ms, 0))::numeric
                                       / nullif(coalesce(s.runs, 0) + coalesce(f.runs, 0), 0))
        ) as j
        from (select name as job from job_locks union select job from job_runs union select job from job_runs_hourly) names
        left join job_locks l on l.name = names.job
        left join lateral (
          select sum(h.runs) as runs, sum(h.total_ms) as total_ms from job_runs_hourly h
          where h.job = names.job and h.hour > now() - interval '24 hours') s on true
        left join lateral (
          select count(*) as runs, sum(r.duration_ms) as total_ms from job_runs r
          where r.job = names.job and r.started_at > now() - interval '24 hours') f on true
      ) x), '[]'::jsonb),
    'recent_failures', coalesce((
      select jsonb_agg(jsonb_build_object('job', f.job, 'started_at', f.started_at, 'duration_ms', f.duration_ms, 'error', f.error) order by f.started_at desc)
      from (select * from job_runs where status = 'failed' order by started_at desc limit 20) f), '[]'::jsonb),
    'push', jsonb_build_object(
      'pending_over_1h', (select count(*) from push_outbox where sent_at is null and created_at < now() - interval '1 hour'),
      'failed_attempts_7d', (select count(*) from push_outbox where attempts > 0 and created_at > now() - interval '7 days'),
      'recent_errors', coalesce((
        select jsonb_agg(jsonb_build_object('created_at', e.created_at, 'attempts', e.attempts, 'error', left(e.last_error, 160)) order by e.created_at desc)
        from (select created_at, attempts, last_error from push_outbox
              where attempts > 0 and last_error is not null order by created_at desc limit 10) e), '[]'::jsonb)
    ),
    'bank', jsonb_build_object(
      'active', (select count(*) from bank_connections where status = 'active'),
      'expired', (select count(*) from bank_connections where status = 'expired' or (status = 'active' and valid_until <= now())),
      'revoked', (select count(*) from bank_connections where status = 'revoked'),
      'expiring_14d', coalesce((
        select jsonb_agg(jsonb_build_object('aspsp', c.aspsp_name, 'valid_until', c.valid_until) order by c.valid_until)
        from bank_connections c
        where c.status = 'active' and c.valid_until > now() and c.valid_until <= now() + interval '14 days'), '[]'::jsonb),
      'account_errors', coalesce((
        select jsonb_agg(jsonb_build_object('aspsp', c.aspsp_name, 'last_synced_at', a.last_synced_at, 'error', a.last_error) order by c.aspsp_name)
        from bank_accounts a join bank_connections c on c.id = a.connection_id
        where a.last_error is not null), '[]'::jsonb)
    )
  ) into v;
  return v;
end $$;
