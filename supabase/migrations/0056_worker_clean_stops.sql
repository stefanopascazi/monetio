-- Clean worker stops (#156): the worker records its start time on SIGTERM/SIGINT, so the VPS alerts
-- can tell a planned restart (systemctl, needrestart after unattended-upgrades) from a crash or OOM kill.
create table worker_clean_stops (
  worker_started_at timestamptz primary key,
  stopped_at timestamptz not null default now()
);
create index on worker_clean_stops (stopped_at);
alter table worker_clean_stops enable row level security;
revoke all on worker_clean_stops from anon, authenticated;

comment on table worker_clean_stops is 'Worker processes that stopped on a signal (#156). Kept 7 days by the vps-alerts job.';
