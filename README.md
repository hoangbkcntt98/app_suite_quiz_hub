# Independent apps

The five Next.js apps can run as Docker Compose services with an existing
PostgreSQL database or the optional local PostgreSQL service. Quiz Hub uses
SQLite when `DATABASE_URL` is not configured. Compose publishes the apps only
on localhost so the existing host Nginx can continue to proxy requests to them.

| Folder | Domain root app | Notes |
| --- | --- | --- |
| `manga-web/` | Manga Web | PostgreSQL and Manga migrations |
| `lifequest/` | LifeQuest | PostgreSQL, uploads, and VAPID settings |
| `japanese-lab/` | Japanese Lab | Reads Manga Web's PostgreSQL data |
| `batch-job-management/` | BatchJobManagement | Separate UI/API; Python jobs stay in parent `jobs/` |
| `quiz-hub/` | Quiz Hub | Topic quizzes, review cards, and optional AI explanations |

Copy each `.env.example` to the env file used by Compose (`.env` for
Batch Job Management, Japanese Lab, and LifeQuest; `.env.local` for Manga Web).
Keep production secrets outside git. Manga Web and Japanese Lab share `DATABASE_URL`
and the Manga authentication tables; on different subdomains, configure
`MANGA_AUTH_COOKIE_DOMAIN` to a shared parent domain if browser sessions must
cross between them.

## Docker Compose

1. Use `.env.compose.example` as the template for the root `.env` and set the
   public URLs and base paths.
2. Set `DATABASE_URL` in each PostgreSQL app's env file above to a PostgreSQL instance
   reachable from the containers. Compose no longer overrides these values.
3. Run `sudo docker compose up -d --build` to start the five apps.
   They are available to host Nginx at `127.0.0.1:3009` (Manga Web),
   `:3011` (Japanese Lab), `:3010` (LifeQuest), `:3008` (Batch Job Management),
   and `:3012` (Quiz Hub).

Start Quiz Hub alone with `docker compose up -d --build quiz-hub`. Set
`DATABASE_URL` in `quiz-hub/.env` to use PostgreSQL; otherwise data lives in the
`quiz_hub_data` SQLite volume. The same env file also configures OpenAI and
9Router. See `quiz-hub/README.md` for setup.

The host Nginx can protect all app routes with one HTTPS Basic Auth realm.
See `docker/nginx/app-suite-auth.server.conf.example` for the server-level
directives. Manage app-suite credentials in `/etc/nginx/.app-suite.htpasswd`,
outside the repository. This login does not replace app-specific sign-in.

To start the bundled PostgreSQL service as well, set a strong, URL-safe
`POSTGRES_PASSWORD` in the root `.env` and set the apps' `DATABASE_URL` values
to `postgresql://app_suite:<password>@postgres:5432/app_suite_db?schema=app_suite`.
Use the values from `POSTGRES_USER` and `POSTGRES_DB` if you changed the defaults.
Run `sudo docker compose --profile local-db up -d --build`. PostgreSQL is exposed
only on `127.0.0.1:5432` for the existing host-side Python scheduler.

PostgreSQL data is persisted in the `postgres_data` volume; LifeQuest uploads
and Manga images use the existing app folders as bind mounts. Japanese Lab
mounts `/var/www/web-data/outputs` read-only; make sure it exists before starting
the service. For video paths stored under `/var/www/app-suite/jobs/outputs`, set
`VIDEO_PATH_SOURCE_FOLDER=/var/www/app-suite/jobs` and
`VIDEO_PATH_REPLACE_FOLDER=/var/www/web-data` in `japanese-lab/.env`.

On a fresh host, the first start with `local-db` creates an empty database. It
does not import the existing production database or migrate its data. Before switching
traffic, back up and restore existing data into this service (or deliberately
configure the apps to use the existing database), then apply each app's
migrations. Do not run `sudo docker compose down -v` unless you intend to delete
these persistent volumes.

Batch Job Management's UI/API runs in Compose, but its Python scheduler remains
a separate worker and needs its own Python runtime, workspace, and database
configuration as described below.

Batch Job Management needs `BATCH_JOB_WORKSPACE_ROOT` set to the absolute path of
the checkout containing `jobs/`. The existing scheduler remains a separate
worker process from the parent checkout and must use the same database settings,
workspace root, and job table names as the UI. Generated files, uploads, and
credentials remain outside app folders.

For apps with a `db-migrations/` directory, apply those SQL
files to the existing database before directing traffic to the new deployments;
do not create a new database if the current apps already contain production
data.
