# 14 — Configuration

All configurable settings are controlled via environment variables in the `.env` file.
A subset of active settings can also be viewed at runtime in the **Settings page** in the web UI.

---

## Table of Contents

- [Settings Page (Web UI)](#settings-page-web-ui)
- [The .env File](#the-env-file)
- [Database Settings](#database-settings)
- [LLM Provider Settings](#llm-provider-settings)
- [Server Settings](#server-settings)
- [Feature Flags](#feature-flags)
- [Docker Configuration](#docker-configuration)
- [Production Deployment Tips](#production-deployment-tips)

---

## Settings Page (Web UI)

The **Settings** page (`/settings`) provides a centralised view of all project configuration.
Open it from the gear icon on the right of the top bar.

Tabs: **General**, **LLM**, **Voice**, **Workflow**, **QA Rules**, **Activity**.
Glossary is a link on the game page, not a Settings tab.

### General tab

Settings in the **General** tab are stored in your browser’s `localStorage`.
They have no server-side effect but pre-fill language selectors across all pages
(Mods, Editor, Coherence …).

| Setting                 | localStorage key     | Default |
| ----------------------- | -------------------- | ------- |
| Default source language | `transynth-src-lang` | `en`    |
| Default target language | `transynth-tgt-lang` | `uk`    |
| UI language             | `ui-lang`            | `uk`    |
| Theme                   | `transynth-theme`    | `dark`  |

### LLM tab

The **vLLM server pool** (hosts, parallelism, optional API keys) is editable
here and stored in `project_settings`. Provider choice and model names still
come from `.env` and are shown as read-only. The OpenAI API key is never sent
to the browser; only whether it is configured is shown.

### Voice tab

TTS server URL is `TTS_BASE_URL` in `.env` (read-only here). **audio-intel**
(`AUDIO_INTEL_BASE_URL`) is not on this tab: Whisper for Disco spoken spans,
separate from TTS. Parallelism, line-reference mode, and per-game timing
match are stored in `project_settings`. See [Voice](09-voice.md).

### Workflow tab

Persisted in `project_settings`: auto-approve on save, propagate identical
strings, hide ignored by default, QA end-punctuation / min word count,
`import.skip_tes4`, RAG example count and minimum similarity, pipeline wait
and health-check intervals. The tab also has the RAG index rebuild action.

### QA Rules tab

Embedded editor for `qa_rules`. There is no `/qa-rules` route.

### Activity tab

Operator activity log (imports, jobs, handoffs). Filters and CSV export live
here. Diff’s **Open full activity log** deep-links to this tab. There is no
`/activity` route.

**System log** is a separate top-bar page (`/system-log`): LLM, TTS, job, and
system lines. It is not a Settings tab.

---

## The .env File

Copy `.env.example` to `.env` in the project root and fill in the required values:

```bash
cp .env.example .env
```

The `.env` file is never committed to version control.
All settings have defaults where possible; only required settings must be provided.

```env
# --- LLM Provider ---
# vllm (default) | openai
LLM_PROVIDER=vllm

# Fallback provider if primary is unavailable (none | vllm | openai)
LLM_FALLBACK=none

# --- vLLM / OpenAI-compatible local inference ---
VLLM_BASE_URL=http://localhost:8000
VLLM_MODEL=meta-llama/Meta-Llama-3-8B-Instruct
# VLLM_API_KEY=
# Optional: multiple identical vLLM servers (JSON array). Per-server limits override LLM_MAX_PARALLEL.
# VLLM_SERVERS=[{"host":"http://localhost:8000","maxParallel":4,"apiKey":""},{"host":"http://localhost:8001","maxParallel":2,"apiKey":"secret"}]
# VLLM_EMBED_MODEL=

# --- OpenAI (only if LLM_PROVIDER=openai) ---
# OPENAI_API_KEY=sk-...
# OPENAI_TRANSLATE_MODEL=gpt-4.1-mini
# OPENAI_EMBED_MODEL=text-embedding-3-large

# --- Database ---
DATABASE_URL=postgresql://transynth:transynth@localhost:5433/transynth

# --- Translation ---
# Number of strings sent to LLM per batch
BATCH_SIZE=30

# --- Logging ---
# Log level: error | warn | info | debug | trace (default: info)
LOG_LEVEL=info

# --- Upload limits ---
# Optional multipart cap in megabytes. Unset = no practical application-level limit.
# UPLOAD_MAX_FILE_SIZE_MB=10240

# Directory for log files (default: ./logs/)
# LOG_DIR=./logs/

# --- Debug ---
# DEBUG=1

# --- Voice / audio-intel ---
# TTS_BASE_URL=http://localhost:8080
# AUDIO_INTEL_BASE_URL=http://localhost:8080
# AUDIO_INTEL_CACHE_DIR=./data/cache/audio-intel
# Optional in-stack Whisper: COMPOSE_PROFILES=…,embedded-audio-intel
# AUDIO_INTEL_BASE_URL=http://localhost:8014
# DOCKER_AUDIO_INTEL_BASE_URL=http://audio-intel:9000
```

---

## Database Settings

| Variable       | Default                                                     | Description                  |
| -------------- | ----------------------------------------------------------- | ---------------------------- |
| `DATABASE_URL` | `postgresql://transynth:transynth@localhost:5433/transynth` | PostgreSQL connection string |

The connection string format is:

```
postgresql://USERNAME:PASSWORD@HOST:PORT/DBNAME
```

Example: `postgresql://transynth:transynth@localhost:5433/transynth`

When using **Docker Compose**, the `web` and `cli` services override `DATABASE_URL` to
`postgresql://transynth:transynth@db:5432/transynth` inside the container network.
Your host `.env` should keep the `localhost:5433` URL for local scripts such as `npm run db:init`.
You do not need to set it manually when running the full stack with `docker compose up`.

---

## LLM Provider Settings

| Variable                      | Default                                   | Description                                                           |
| ----------------------------- | ----------------------------------------- | --------------------------------------------------------------------- |
| `LLM_PROVIDER`                | `vllm`                                    | Primary LLM provider: `openai` or `vllm`                              |
| `LLM_FALLBACK`                | `none`                                    | Fallback provider if primary fails: `none`, `openai`, or `vllm`       |
| `OPENAI_API_KEY`              | _(required for OpenAI)_                   | Your OpenAI API key                                                   |
| `OPENAI_TRANSLATE_MODEL`      | `gpt-4.1-mini`                            | OpenAI model used for translation                                     |
| `OPENAI_EMBED_MODEL`          | `text-embedding-3-large`                  | OpenAI model used for embeddings                                      |
| `VLLM_BASE_URL`               | `http://localhost:8000`                   | vLLM / OpenAI-compatible API endpoint (legacy single-server mode)     |
| `VLLM_SERVERS`                | _(optional)_                              | JSON array of chat servers: `[{host, maxParallel, apiKey}, …]`        |
| `VLLM_API_KEY`                | _(optional)_                              | API key when the inference server requires authentication             |
| `LLM_MAX_PARALLEL`            | `2`                                       | Max concurrent chat requests (single-server mode only)                |
| `VLLM_MODEL`                  | _(required for vLLM)_                     | Model name served by vLLM, e.g. `meta-llama/Meta-Llama-3-8B-Instruct` |
| `VLLM_EMBED_BASE_URL`         | _(same as chat)_                          | Separate embedding server; otherwise `VLLM_BASE_URL`                  |
| `VLLM_EMBED_MODEL`            | `Snowflake/snowflake-arctic-embed-l-v2.0` | Embedding model when `VLLM_EMBED_BASE_URL` is used                    |
| `DOCKER_VLLM_BASE_URL`        | _(unset)_                                 | Chat URL for Compose `web`/`worker` (`http://vllm-gemma:8000`)        |
| `DOCKER_VLLM_EMBED_BASE_URL`  | _(unset)_                                 | Embed URL inside Compose (`http://tei-embed:80`)                      |
| `DOCKER_AUDIO_INTEL_BASE_URL` | _(unset)_                                 | Whisper URL for Compose `web`/`worker` (`http://audio-intel:9000`)    |

> Chat temperature, decay, max tokens, retries, and HTTP timeout are env-set:
> `LLM_TEMPERATURE` (default `0.3`), `LLM_TEMPERATURE_DECAY`, `LLM_MAX_TOKENS`,
> `LLM_MAX_ATTEMPTS` (default `5`), `LLM_REQUEST_TIMEOUT_SEC`.
>
> When `VLLM_SERVERS` is set, chat requests are load-balanced across the listed
> hosts. Each entry needs `host`, `maxParallel`, and `apiKey`. Total chat concurrency
> is the sum of per-server limits; `LLM_MAX_PARALLEL` is ignored in that mode.
> Embeddings still use `VLLM_EMBED_BASE_URL` or the first server host.

---

## Services and Queues

Every external service the pipeline calls — the vLLM chat pool, embeddings, Fish Speech,
audio-intel (transcription and, on the same instance, separation jobs) and the
bethesda-tools sidecar — is an **endpoint of a kind** in one registry:

| Kind       | Env bootstrap                    | Called for                            |
| ---------- | -------------------------------- | ------------------------------------- |
| `llm`      | `VLLM_SERVERS` / `VLLM_BASE_URL` | translate, verify, skip/gender detect |
| `embed`    | `VLLM_EMBED_BASE_URL`            | RAG indexing and retrieval            |
| `tts`      | `TTS_BASE_URL`                   | voice synthesis                       |
| `asr`      | `AUDIO_INTEL_BASE_URL`           | Disco spoken spans, take alignment    |
| `separate` | (the `asr` hosts)                | separation jobs (`separate=true`)     |
| `tools`    | `BETHESDA_TOOLS_URL`             | FaceFX LIP, xWMA                      |

Resolution per kind, first non-empty wins: rows of that kind in the project setting
`services.endpoints` (**Settings → Services**), then for `llm` the older `llm.vllm_servers`
setting, then the environment. A row is `{kind, host, maxParallel, apiKey, managed}`;
several rows of one kind form a pool: each call goes to the least-loaded healthy host under
that host's limit, a host that refuses connections leaves the pool until its health probe
passes, and a job that needs an unavailable kind waits (`pipeline.dependency_wait_timeout_sec`)
before failing. `GET /api/services` returns every kind with its endpoints, where they come
from, a fresh health verdict and pool load.

Jobs are routed by **resource**: `worker/src/core/jobKinds.ts` declares for every job kind
the queue it runs on and the service kinds it needs. The `cpu` queue (imports, TM apply,
exports) runs `JOB_CONCURRENCY` jobs at once; `llm`, `tts`, `asr` and `separate` are serial,
one job each, so a service sees one job at a time while its pool parallelises inside the
job. `JOB_CONCURRENCY_<QUEUE>` overrides one queue; `WORKER_QUEUES=tts,asr` makes a worker
process serve only those queues, so a worker can sit next to the GPU host that runs them.
Queue names are unchanged (`transynth-jobs`, `-llm`, `-voice`, plus `-asr`, `-separate`).

### Fleet controller

On one GPU the services do not all fit at once, so something has to swap them by demand.
`npm run fleet` (compose profile `fleet`) is that something. `fleet.yml` (see
`fleet.example.yml`) lists hosts (an `ssh` target, the GPUs with their VRAM, which kinds are
allowed) and services (one or more compose services of one project on one host and GPU,
the compose `files` to load, its `url`, the VRAM it holds, a `priority`, `idleUnloadSec`,
`startTimeoutSec`). The controller runs `docker compose` on the host over ssh, because
compose reads its files where it runs; a docker `context` instead of `ssh` only works for a
host whose compose files the controller can read itself. Every `pollSec` the
controller reads the queues (and the kinds jobs signal they are waiting for: a Disco voice
job or import transcribing with audio-intel writes `transynth:fleet:want:asr` while it waits,
so a service no queue declares still comes up), probes `/health` of each service, and
applies four rules: a
wanted kind with no healthy provider gets its highest-priority service started if the VRAM
fits; if not, residents that nobody wants, that carry no load, that idled past their own
limit are stopped, lowest priority first; nothing else is stopped (priority orders the
eviction, it never protects an idle resident). A service without `gpu`
is CPU-only (bethesda-tools): it takes no VRAM and contends with nothing, and `keep: true`
holds a service up whether or not a queue needs it, since nothing declares `tools` as
demand. Several entries of one kind on several hosts are several instances; the pool
spreads calls over every healthy one. The host the controller runs on can be in the inventory
too, with `gpus: []`, reached over ssh like any other; that is how bethesda-tools runs only
through the fleet (its compose profile left out of `COMPOSE_PROFILES`, `BETHESDA_TOOLS_URL`
unset). Services that are up and
healthy are written into `services.endpoints` as `managed` rows. Managed rows add to
whatever the kind already has (hand-written rows, the legacy vLLM list, env), so a server
configured by hand keeps serving next to the ones the controller runs. Web and worker re-read those settings every
`SERVICES_SETTINGS_POLL_SEC` (30 s) so the rows take effect without a restart. `GET /api/fleet` returns the last snapshot (services,
GPUs with committed and measured VRAM, demand, the action log); `POST
/api/fleet/services/<name>/start|stop` holds a service up or down for an hour, `DELETE
/api/fleet/services/<name>/override` hands it back to the scheduler. Nothing is installed
on the hosts: Docker, the NVIDIA toolkit, the checked-out compose projects and an ssh key
for the controller suffice. The ssh target is resolved by the controller's own
`~/.ssh/config`, so inside the `fleet` container mount that file and the key read-only.

A service whose project is built from its own repository can be pinned to a release:
`release: v0.7.0` (or `release: { tag: v0.7.0, build: [server] }` to rebuild only some of
its compose services). The controller then deploys it instead of the operator. When the
checkout in `compose.dir` was last built from another tag, it runs `git fetch --tags`,
checks the tag out, `docker compose build`, and replaces the containers — in place when
the service is running (containers whose image did not change are left alone, so an engine
keeps its model), or ready for the next start when it is stopped. The checkout remembers
the release in its own git config (`fleet.release`), written last, so a step that fails is
retried after the service's `startTimeoutSec` and the old containers stay runnable
meanwhile. A deployment never interrupts work: a running service whose kinds are in demand
keeps its release until the demand is gone. To deploy a new version, change the tag in
`fleet.yml` and restart the controller; `GET /api/fleet` shows `release.wanted`,
`release.deployed` and the last error per service. The checkout needs an `origin` remote
the host can fetch, and uncommitted changes to tracked files there stop the checkout —
the controller reports that and does not discard them.

## Server Settings

| Variable                  | Default        | Description                                                                                                     |
| ------------------------- | -------------- | --------------------------------------------------------------------------------------------------------------- |
| `PORT`                    | `3000`         | Backend HTTP server port                                                                                        |
| `HOST`                    | `127.0.0.1`    | Backend bind address. Docker Compose sets `0.0.0.0` inside the container. See [SECURITY.md](../../SECURITY.md). |
| `UPLOAD_MAX_FILE_SIZE_MB` | unset          | Optional multipart upload cap in megabytes; unset = no practical limit                                          |
| `WEB_PORT`                | same as `PORT` | Host publish port in Docker Compose                                                                             |

> `PORT` and `HOST` are read from `process.env` (not `CONFIG` in `src/config.ts`).
> In development Vite proxies `/api` using `PORT`, so the frontend needs no
> address of its own. A build served from somewhere other than the API can be
> pointed at it with `VITE_API_URL` (`web-ui/src/api/client.ts`), which is
> baked in at build time and empty by default.

Also in `.env.example` (not repeated in the tables above): `NEXUS_API_KEY`
(Discover / Nexus download), `TRANSYNTH_CLI_TOKEN` / `TRANSYNTH_API_URL`
(remote [Vortex Sync](16-vortex-sync.md)), `REDIS_URL` (job queue; Compose sets
`redis://redis:6379`), `TTS_BASE_URL` (Fish Speech), `DATA_DIR`,
`BETHESDA_TOOLS_URL` / `DOCKER_BETHESDA_TOOLS_URL`, `AUDIO_INTEL_BASE_URL`
(Whisper for Disco, default `http://localhost:8080`; in Compose —
`DOCKER_AUDIO_INTEL_BASE_URL`), and `AUDIO_INTEL_CACHE_DIR` (default
`data/cache/audio-intel`). The full list is the example file.

---

## Feature Flags

There are no feature flags in the current version.
All features are enabled by default and cannot be selectively disabled via environment variables.

---

## Docker Configuration

The project ships with `docker-compose.yml` (web, worker, redis),
`docker/compose.db.yml` (Postgres, profile `embedded-db`),
`docker/compose.vllm.yml` (Gemma chat, profile `embedded-vllm`),
`docker/compose.embed.yml` (Arctic embed, profile `embedded-embed`), and
`docker/compose.audio-intel.yml` (Whisper STT, profile `embedded-audio-intel`),
and `docker/compose.bethesda-tools.yml` (FaceFX / xWMA, profile `embedded-bethesda-tools`).
Add the profiles to `COMPOSE_PROFILES` and set `DOCKER_VLLM_*` /
`DOCKER_AUDIO_INTEL_BASE_URL` / `DOCKER_BETHESDA_TOOLS_URL`, or the containers call `host.docker.internal`.
How to enable:
[Getting Started](01-getting-started.md#optional-embedded-gemma-and-rag),
[embedded audio-intel](01-getting-started.md#optional-embedded-audio-intel),
[LLM Translation](06-llm-translation.md#embedded-vllm-and-embed).
See also [SECURITY.md](../../SECURITY.md).
Production with an external vLLM pool leaves the model profiles unset.

### Starting the Stack

```bash
docker compose up -d
```

### Running Database Init

```bash
docker compose run --rm web npm run db:init
```

### Resetting Database (Development Only)

Use this command to fully wipe the current database and recreate schema objects
from `sql/schema.sql`:

```bash
npm run db:reset -- --yes
```

What it does:

- `DROP SCHEMA public CASCADE`
- `CREATE SCHEMA public`
- re-runs schema initialization

Use this only for development databases.

### Stopping

```bash
docker compose down
```

### Data Persistence

Embedded Postgres data lives in `./data/postgres` on the host (see
`docker/compose.db.yml`). It survives `docker compose down`. Do not use
`docker compose down -v` unless you intend to wipe it.

**Backup and restore:**

```bash
./scripts/backup.sh    # auto-detects Docker vs local pg_dump
./scripts/restore.sh <backup_file.sql.gz>
```

Both auto-detect whether the `db` Compose service is running and fall back to
a local `pg_dump` / `psql` otherwise (`--docker` / `--local` forces a mode).
`backup.sh` writes a timestamped, gzipped dump to
`${DATA_DIR:-./data}/backups/transynth_YYYYMMDD_HHMMSS.sql.gz`. `restore.sh`
**drops and recreates** the target database — it asks for confirmation first.

Equivalent manual commands, e.g. against an external Postgres:

```bash
docker compose exec db pg_dump -U transynth transynth | gzip > backup.sql.gz
gunzip -c backup.sql.gz | docker compose exec -T db psql -U transynth transynth
```

**Access the database from the host machine:**

The Docker stack maps PostgreSQL to port **5433** on the host (see `docker/compose.db.yml`):

```yaml
services:
  db:
    ports:
      - '5433:5432'
```

Then connect with any PostgreSQL client (e.g. pgAdmin, DBeaver) to `localhost:5433`
using the credentials from your `DATABASE_URL`.

---

## Production Deployment Tips

The Compose `web` image already builds the React UI. There is no separate
Vite service in production.

1. **External Postgres (typical production):** omit `COMPOSE_PROFILES` and
   `DOCKER_DATABASE_URL`. Point `DATABASE_URL` at your server. Start only
   `web`, `worker`, and `redis`.
2. **Do not overwrite a live `.env`** with `.env.example`.
3. **Reverse proxy:** terminate TLS in front of `WEB_PORT`. See [SECURITY.md](../../SECURITY.md).
   This is a trusted-LAN app — do not put the raw port on the public internet.
4. **Backups:** run `./scripts/backup.sh` on a schedule (cron/Task Scheduler).
   Never `docker compose down -v` on a machine that holds translation data.
5. **Deploy** by `git pull` and rebuilding the `web` image. `web` and `worker`
   share that image — restart both. Or let the host deploy itself — below.

### Continuous Deployment

CI (`.github/workflows/ci.yml`) runs the checks on every pull request: format,
lint and types, the unit tests, the SQL tests and the device tests run as
separate jobs side by side. A push to `main` whose tree is exactly the tree a
green pull-request run already tested (a merge of an up-to-date branch) skips
the checks and goes straight to the image; a diverged merge or a direct push
runs them again. On a green `main` commit CI publishes
`ghcr.io/<owner>/transynth:<commit sha>` (plus `:latest`), and
`ghcr.io/<owner>/transynth-bethesda-tools` when `services/bethesda-tools`
changed. The host pulls — CI never connects to it, so it can stay on a LAN.

`scripts/deploy.sh` runs on the host every minute from a systemd timer.
When `origin/main` has a new commit whose image is published, it checks the
commit out, backs up the database if `sql/` changed, pulls, stops the services
(the schema file is one transaction over every table and deadlocks against a
running app session otherwise), runs `npm run db:init`, starts the services on
the new image and waits for `web` to turn
healthy. If any step fails it restores the previous commit and image and
skips that commit until the next push. The schema is **not** rolled back, so a
migration must keep the previous release working.

One-time host setup:

1. Packages published from a public repo are public. For a private one,
   `docker login ghcr.io` on the host with a `read:packages` token.
2. Turn the deploy directory into a clean checkout, owned by the user the
   service runs as (root) — the unit has no `HOME`, so a `safe.directory`
   exception in the global git config does not apply:
   `git remote set-url origin https://github.com/<owner>/transynth.git`,
   `git fetch origin`, `git checkout --detach origin/main`,
   `chown -R -h root:root .`.
3. Add to `.env`:

   ```bash
   TRANSYNTH_IMAGE=ghcr.io/<owner>/transynth
   BETHESDA_TOOLS_IMAGE=ghcr.io/<owner>/transynth-bethesda-tools:latest
   # Postgres outside this Compose project (default: scripts/backup.sh auto-detect)
   DEPLOY_BACKUP_CONTAINER=<postgres container>
   ```

4. Run `bash scripts/deploy.sh` once by hand and watch it finish.
5. Install `docker/systemd/transynth-deploy.{service,timer}` into
   `/etc/systemd/system` (adjust `WorkingDirectory`), then
   `systemctl enable --now transynth-deploy.timer`.

The log is `journalctl -u transynth-deploy`. Roll back with
`bash scripts/deploy.sh <older commit>`; retry a failed commit with
`--force`. See the header of `scripts/deploy.sh` for all settings.

---

← [Coherence Checker](13-coherence.md) | [Home](README.md) | [Technology Stack](15-technology-stack.md) →
