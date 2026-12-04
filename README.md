# MonetIO

A household money app: one place where a family tracks accounts, income and expenses together, sees what is due and
knows where the balance is heading. Designed to feel like a friendly family app, not a bank.

> **Proprietary software.** The source is public for reference only. Copying, running, modifying or redistributing
> it requires written permission. See [LICENSE](LICENSE).

## Features

- **Household sharing**: several members, each item visible to everyone or kept private.
- **Accounts and transactions**: multiple accounts, categories, recurring rules and instalments.
- **Due dates and projections**: upcoming payments and the projected balance over the coming months.
- **Analysis**: spending by category, trends and statistics.
- **Bank sync (PSD2)**: account linking through Enable Banking, daily sync and reconciliation of bank movements with
  planned ones (auto-match with undo, manual matching in the *Da abbinare* page).
- **Import and export**: Excel/CSV import from bank statements and spreadsheets, data export.
- **AI assistant**: household budget planning with Claude, within the legal scope in [`docs/ai-advisor.md`](docs/ai-advisor.md)
  (no advice on investments, credit, insurance or taxes).
- **Notifications** and a **PWA** shell, phone first, light and dark themes.

The UI is in Italian. The [user manual](https://claude.ai/artifact/BeLueZC9VQ7wwGQTq57ENa) explains every feature
(source in `docs/user-manual/index.html`, writing rules in `docs/user-manual/STANDARD.md`).

## Tech stack

| Area | Technology |
| --- | --- |
| App | Next.js 16 (App Router, Cache Components), React 19, TypeScript |
| Styling | Tailwind CSS 4, `@monetio/ui` design system |
| Data and auth | Supabase (Postgres, GoTrue, PostgREST, Row Level Security) |
| Background jobs | Vercel Cron, `@monetio/worker` (Node service on a VPS) |
| Banking | Enable Banking API |
| AI | Anthropic Claude |
| Observability | Sentry, Vercel Analytics, Healthchecks.io |
| Tests | Vitest, Testing Library |
| CI/CD | GitHub Actions, Vercel |

## Repository layout

```
app/              Next.js routes (pages, server actions, API, cron endpoints)
components/       UI components grouped by feature
hooks/            Reusable React hooks
lib/              Domain logic and services (banking, advisor, import, data, notifications...)
packages/ui/      @monetio/ui design system (tokens, components, artifact build)
packages/worker/  @monetio/worker background jobs (systemd service)
supabase/         Migrations and database tests
scripts/          DB, import, auth, banking and Docker helper scripts
docker/           Configuration for the local self-hosted Supabase stack
docs/             Project documentation and user manual
```

More details: [`packages/ui/README.md`](packages/ui/README.md), [`packages/worker/README.md`](packages/worker/README.md),
[`docs/ci-deploy.md`](docs/ci-deploy.md), [`docs/restore.md`](docs/restore.md),
[`docs/sysadmin-console.md`](docs/sysadmin-console.md).

## Requirements

- Node.js 24
- Docker (on Windows, Docker inside WSL is supported)

## Run with Docker (local, self-contained)

The repo ships a Docker Compose stack with the app and a minimal self-hosted Supabase
(Postgres, GoTrue auth, PostgREST, a Caddy gateway and Mailpit). It never touches production.

```bash
docker compose up -d --build
```

| Service | URL |
| --- | --- |
| App | http://localhost:3000 |
| Emails (signup, invites, password reset) | http://localhost:8025 |
| Supabase API gateway | http://localhost:8000 |
| Postgres | `postgres://postgres:monetio-local-password@localhost:54322/postgres?sslmode=disable` |

- Migrations in `supabase/migrations` run automatically (`migrate` service) on every `up`.
- A `cron` service replaces the Vercel Cron and calls `/api/cron/sync` daily.
- Defaults are local-only demo secrets. To change them, copy `.env.docker.example` to `.env`
  and run `node scripts/docker/gen-keys.ts` for a new JWT secret and matching keys.
- Invite a member: `docker compose run --rm migrate node scripts/dev/invite.ts you@example.com`.
- Reset everything (deletes local data): `docker compose down -v`.

## Local development

Development always runs against the local Docker stack.

### Environment files

| File | In git | Used by | Content |
| --- | --- | --- | --- |
| `.env.example` | yes | template | Docker stack values (local-only demo secrets) and empty placeholders |
| `.env.local` | no | `npm run dev` (Next) and the DB scripts | copy of `.env.example` plus your dev keys (e.g. `ANTHROPIC_API_KEY`) |
| `.env.prod` | no | only when named explicitly | production Supabase/Postgres values |

First setup: `cp .env.example .env.local`, then fill in the keys you need. Never put production values in `.env.local`.
To run a command against production on purpose: `node scripts/dev/with-env.ts .env.prod <command>`; the DB scripts then
skip `.env.local`, and a warning lists names `.env.prod` lacks (Next would take them from `.env.local`).

### Start

```bash
npm install
npm run stack:dev     # docker-compose.dev.yml: Supabase services only (no app, no cron)
npm run db:migrate    # applies pending migrations to the connected database (here: the stack)
npm run dev           # Next dev on http://localhost:3000
```

First login: `npm run db:import -- <file.xlsx> --ste-email you@example.com` (optional sample data), then
`npm run auth:invite -- you@example.com --link` prints a one-time link to choose the password.

`db:migrate`, `db:import` and `auth:invite` read `.env.local` only for variables not already set, never on Vercel
(the project variables point them at the production database) and never with an explicit env file.

Other stack scripts: `stack:up` (full stack with app and cron), `stack:down`.
The `stack:*` scripts find Docker on the PATH or, on Windows, inside WSL (`MONETIO_WSL_DISTRO` picks the distro;
without systemd, start the daemon with `wsl -u root -e service docker start`).
`docker-compose.yml` includes `docker-compose.dev.yml`, so both share the same project and data.

## Scripts

| Script | Purpose |
| --- | --- |
| `dev`, `build`, `start` | Next.js development server, production build and server |
| `lint`, `typecheck` | ESLint; TypeScript for app and worker |
| `test`, `test:watch` | Unit tests (Vitest) |
| `test:db` | Database tests against the local stack |
| `db:migrate`, `db:restore`, `db:import` | Apply migrations, restore a backup, import spreadsheets |
| `auth:invite`, `admin:grant` | Invite a household member, grant admin rights |
| `worker:build`, `worker:once` | Build the worker bundle, run its jobs once |
| `bank:*` | Banking tools: ASPSP list, reconciliation report, rematch, connection probe |
| `ds:tokens`, `ds:artifact` | Build design tokens and the design system artifact |

## Deploy

Deploys go through GitHub Actions (`.github/workflows/app.yml`): tests on every push, then a Vercel deploy only if they
pass (preview for branches, production for `main`). Git deployments are off in `vercel.json`. Production migrations run
in the Vercel build (`buildCommand`: build, then `db:migrate`). Secrets: `VERCEL_TOKEN`, `VERCEL_ORG_ID`,
`VERCEL_PROJECT_ID` (setup in [`docs/ci-deploy.md`](docs/ci-deploy.md)).
Preview deployments share the production database, so `db:migrate` skips them; concurrent runs wait on an advisory lock.

The worker is deployed separately to a VPS (`.github/workflows/worker.yml`, see `packages/worker/README.md`).

## Contributing

This is a private family project. Issues are welcome; pull requests are accepted only by prior agreement.

## License

Copyright (c) 2026 Stefano Pascazi. All rights reserved. Proprietary license: see [LICENSE](LICENSE).
