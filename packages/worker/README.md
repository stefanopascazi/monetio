# @monetio/worker

Worker Node per i job che Vercel non può ospitare (#42). Gira sulla VPS come servizio systemd, esegue un job alla volta.

## Struttura

- `src/scheduler/`: coda seriale (concorrenza 1) e scheduler a intervalli.
- `src/jobs/`: job registrati in `registry.ts`, lock su DB (`job_locks`, migrazione 0018) e runner con heartbeat.
- `src/heartbeat.ts`: ping a Healthchecks.io (`HEALTHCHECK_URL_<JOB>`).
- `deploy/`: unità systemd, limite journald, provisioning e script di attivazione dei rilasci.

Il codice condiviso arriva dal root (es. `scripts/db/ssl.ts`) e viene incluso nel bundle. Il worker non deve importare `next` o `server-only`.

## Comandi (dal root)

- `npx vitest run --project worker`: unit test.
- `npm run worker:typecheck`: controllo tipi.
- `npm run worker:build`: bundle in `packages/worker/dist/worker.mjs`, autosufficiente (sulla VPS basta Node 24).

## Separazione da Vercel

- `.vercelignore` esclude `packages/worker`; `tsconfig.json` del root lo esclude dal typecheck di Next.
- Il deploy dell'app (`.github/workflows/app.yml`) non parte se il push tocca solo `packages/worker` o gli altri workflow.
- Il deploy del worker parte da `.github/workflows/worker.yml` solo per modifiche al worker.

## Primo setup della VPS

1. Installa Tailscale e fai `tailscale up`.
2. Copia `deploy/` sulla VPS ed esegui `sudo bash provision.sh`; opzioni `PUBLIC_SSH=1` (SSH anche su IP pubblico) e `KEEP_PASSWORD_AUTH=1` (login con password), es. `sudo PUBLIC_SSH=1 bash provision.sh` (utente `monetio`, swap, ufw solo su tailnet, fail2ban, unattended-upgrades, Node 24 privato in `/opt/node24`, il Node di sistema resta intatto, systemd).
3. Compila `/etc/monetio-worker.env` partendo da `deploy/worker.env.example`.
4. Genera una chiave SSH per la CI e aggiungi la pubblica a `/home/monetio/.ssh/authorized_keys`.
5. Su GitHub (environment `production`): secrets `TS_OAUTH_CLIENT_ID`, `TS_OAUTH_SECRET` (OAuth client Tailscale con tag `tag:ci`), `VPS_SSH_KEY`, `VPS_KNOWN_HOSTS` (`ssh-keyscan <host-tailscale>`), variabile `VPS_HOST`.

I rilasci stanno in `/opt/monetio-worker/releases/<sha>`, con `current` come symlink; `activate.sh` fa rollback se il servizio non resta attivo. Log: `journalctl -u monetio-worker -f`.

## Backup (#48)

Job `backup`, giornaliero dopo le 01:00 UTC. L'ultimo successo è salvato in `job_locks.last_success_at`, quindi un riavvio o un deploy non lo rilanciano. La catena è `pg_dump` (schemi `public` e `auth`) | `zstd -3` | `age` | `rclone rcat`, con upload su R2 in streaming e nessun file locale. La domenica e il giorno 1 viene fatta anche una copia lato server in `weekly/` e `monthly/`.

- Retention con le lifecycle rules del bucket: `daily/` 7 giorni, `weekly/` 28, `monthly/` 180, `manual/` 30.
- Backup su richiesta dalla console sysadmin (#105): job `backup-manual`, che prende la richiesta da `admin_job_requests` entro un minuto e carica in `manual/`. È un job separato, quindi non conta come backup giornaliero. La chiave del file finisce nell'esito della richiesta.
- Elenco per la console: job `backup-list` ogni ora e dopo ogni upload (`rclone lsjson`), salvato in `backup_objects` (solo chiave, dimensione e data). Il token R2 della VPS deve poter elencare il bucket.
- Sulla VPS c'è solo la chiave pubblica `age`. La privata sta nel password manager e nel secret GitHub del test di ripristino.
- Il job si attiva compilando le variabili `BACKUP_*` e `RCLONE_CONFIG_R2_*` in `/etc/monetio-worker.env` (vedi `deploy/worker.env.example`).
- Ripristino: `npm run db:restore`, procedura e disaster recovery in `docs/restore.md` (#108). Il test mensile (`.github/workflows/backup-restore-test.yml`, giorno 3 o a mano) usa lo stesso comando su Postgres e GoTrue usa e getta e verifica conteggi, permessi e RLS.

## Errori (Sentry, #48)

Con `SENTRY_DSN` impostato in `/etc/monetio-worker.env`, i job falliti vengono inviati a Sentry con il tag `job` e la release (SHA del commit). Raccoglie solo errori: niente tracing, niente OpenTelemetry. Gli eventi passano da `lib/observability/scrub-event.ts`, che toglie email, IBAN, importi e valori delle righe Postgres. Senza DSN il reporting è spento.

Verifica della consegna, da lanciare a mano sulla VPS:

```bash
sudo systemd-run --pipe --wait -p User=monetio -p EnvironmentFile=/etc/monetio-worker.env /opt/node24/bin/node /opt/monetio-worker/current/worker.mjs --sentry-test
```

## Notifiche push (#28)

Job `push-deliver`, ogni minuto. Le notifiche passano dalla tabella `push_outbox` (migrazione 0023): chi le produce inserisce una riga (con `dedup_key` per non duplicarle), il worker la invia a tutte le `push_subscriptions` dell'utente con `web-push` e segna `sent_at`.

- Una subscription che risponde 404/410 viene cancellata. Gli altri errori vengono ritentati: al massimo 5 tentativi entro 24 ore.
- Le righe consegnate o abbandonate vengono cancellate dopo 30 giorni.
- Per attivarlo: genera le chiavi con `npx web-push generate-vapid-keys`, compila `VAPID_*` in `/etc/monetio-worker.env` e imposta su Vercel `NEXT_PUBLIC_VAPID_PUBLIC_KEY` con la stessa chiave pubblica. Serve un redeploy, perché la chiave viene inclusa nel build.
- Il pulsante "Invia notifica di prova" in Impostazioni accoda una riga (al massimo una al minuto) e verifica tutto il percorso.

### Eventi e campanella

Job `notify-events`, giornaliero alle 07:00 UTC (08:00 o 09:00 in Italia). Per ogni membro e per ogni nucleo carica i dati come li vede quell'utente: le query girano con ruolo `authenticated` e i claim JWT dell'utente, quindi la RLS applica la stessa visibilità dell'app. Poi calcola gli eventi con `lib/notifications/events.ts` e li mette in `push_outbox`; la `dedup_key` evita i doppioni tra un giorno e l'altro.

- Eventi: scadenza in arrivo (N giorni prima) e superata (solo entro 7 giorni), rimanenza di fine mese sotto soglia, conto senza movimenti da X giorni, stima mensile superata.
- Ogni riga appare subito nella campanella (`/notifiche`). Il push rispetta l'orario silenzioso (`push_after`) e i tipi silenziati, che arrivano solo nella campanella.
- Il job gira anche senza chiavi VAPID: la campanella funziona comunque.
- Il worker include codice di `lib/` (calcoli condivisi con l'app): `worker.yml` lo ridistribuisce anche quando cambia `lib/domain`, `lib/data`, `lib/notifications` o `lib/banking`.
- Vercel applica le migration alla fine del build, dopo il deploy del worker: il bundle contiene il nome dell'ultima migration e i job restano in pausa (log `waiting for migration, jobs paused`) finché non risulta in `_migrations`. Come rete di sicurezza, gli errori "tabella/colonna inesistente" sono tollerati per 15 minuti dall'avvio.

## Metriche della VPS (#104)

Il worker campiona la macchina ogni minuto e scrive in `vps_metrics` (migrazione 0046): CPU, carico, RAM, swap, disco della root, traffico di rete (escluso loopback), uptime, RSS e avvio del worker. La console sysadmin le legge con `admin_vps()`.

- Il campionamento gira fuori dalla coda dei job (`src/metrics/loop.ts`): un backup o un sync lunghi non lasciano buchi che sembrerebbero una VPS silenziosa.
- Parte solo dove esiste `/proc` (VPS, WSL, container); su Windows o macOS resta spento.
- Nessun processo in più: solo letture di `/proc` e una insert al minuto. RSS del worker con il campionatore attivo: 125 MB in produzione (25 nov 2026), 80–85 MB in locale su node:24; il limite è `MemoryMax=300M`.
- Job `vps-metrics-rollup`, ogni ora: aggregati orari in `vps_metrics_hourly`, campioni al minuto tenuti 7 giorni, aggregati 35 giorni.
- Se la VPS si ferma, l'avviso in tempo reale arriva da Healthchecks.io (`db-ping`); la console mostra "heartbeat mancante" dopo 5 minuti senza campioni.

### Allarmi

Job `vps-alerts`, ogni minuto (migrazione 0047). La valutazione è pura (`src/metrics/alerts.ts`), lo store scrive in `vps_alerts` e accoda le push in `push_outbox` (tipo `vps_alert`) per ogni sysadmin.

- Soglie in `vps_alert_settings`, modificabili dalla console: CPU media oltre il 90% per 15 minuti, RAM oltre il 90% per 10 minuti, swap oltre il 50%, disco oltre l'85%, traffico degli ultimi 15 minuti oltre 5 volte la media dei 7 giorni (e oltre 50 MB). Un allarme rientra qualche punto sotto la soglia, per non oscillare.
- Eventi, registrati una volta sola: silenzio (più di 5 minuti senza campioni, segnalato al ritorno), riavvio del worker con lo stesso rilascio (crash o memoria esaurita; un rilascio nuovo è un deploy), riavvio della macchina. Su SIGTERM/SIGINT il worker scrive il proprio avvio in `worker_clean_stops` (migrazione 0056, tenuta 7 giorni): il riavvio che segue, per esempio `systemctl restart` o `needrestart` dopo gli aggiornamenti automatici, non manda push (#156).
- Push all'apertura e al rientro di ogni allarme e per ogni evento, disattivabili dalla console. Allarmi chiusi ed eventi restano 90 giorni.
