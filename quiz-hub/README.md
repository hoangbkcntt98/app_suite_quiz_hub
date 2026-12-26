# Quiz Hub

Build a question bank by topic, take quizzes, and review with flip cards.

## Run with Docker

From the directory containing `docker-compose.yml`:

```sh
docker compose up -d --build quiz-hub
docker compose ps quiz-hub
```

The app runs at `http://localhost:3012` by default. Set `DATABASE_URL` in `quiz-hub/.env`
to use PostgreSQL; otherwise, the app uses SQLite in the `quiz_hub_data` volume.
For development, use Node.js 22.13+ and run `npm ci` and `npm run dev` from `quiz-hub`.
The default local SQLite file is in `quiz-hub/data/`.

To proxy the app under `/quiz-hub`, set `NEXT_PUBLIC_QUIZ_HUB_BASE_PATH=/quiz-hub`
in the root `.env` file before rebuilding. Nginx must forward the full path, including
`/quiz-hub`. Leave the base path empty when using a dedicated subdomain. For example HTTPS
and authentication settings, see `docker/nginx/quiz-hub.location.conf.example` and
`docker/nginx/app-suite-auth.server.conf.example`. Check the configuration with `nginx -t`
before reloading.

The service shares a question bank and a review deck; it does not have individual accounts.
Protect **both the UI and API** with proxy authentication or keep access on a private network.
Compose binds the exposed port to loopback only.

## PostgreSQL

Example `quiz-hub/.env` configuration (replace the connection details with your own):

```dotenv
DATABASE_URL=postgresql://quiz_user:replace-me@postgres.example.com:5432/app_suite_db?schema=app_suite
```

The app creates `quiz_hub_*` tables in the specified schema (`public` by default).
The schema must already exist, and the database user must be able to use it and create tables.
After changing `.env`, run `docker compose up -d --force-recreate quiz-hub`.
Existing SQLite data stays in the old volume and is **not migrated automatically**.
Back up that volume before switching databases.

## Using Quiz Hub

1. Add a topic, then add a level or certification, such as JLPT N1 or AWS Cloud Practitioner.
   Choose a level or certification when creating a question in **Question Bank**. Existing
   unassigned questions can be organized using **Assign a level or certification**.
   A question can also include one optional PNG, JPEG, GIF, or WebP image up to 1 MB. The image
   is stored with the question and is shown before its main question and answer prompt.
   You can upload an image or generate one from an image prompt. Video prompts can generate a
   five-second video, which is shown alongside the image before the main question.
2. Choose optional topic, level, section, and difficulty filters. A round draws up to 5, 10 (default),
   50, or 100 matching questions at random. **Unlimited** includes every match in random order.
3. Select your answers and choose **Reveal answers** to see the result and notes. Multiple-answer
   questions require every correct option and no incorrect ones. Skipped questions count as wrong
   when you finish the round.
4. Bookmark questions from either side of the card. Rate difficulty on the answer side and use
   the filters in **Review** to revisit saved questions.

In **Topics**, expand **Sections** under a level or certification to add, edit, or delete
optional sections. Section names must be unique within that level, ignoring case. Leave a
percentage blank if it is unspecified, or enter a number from 0 to 100, including decimals.
Percentages do not have to add up to 100 and do not weight quizzes.

Choose **Manage section assignments in Question Bank** to see existing questions for that
level or certification. Open **Manage section assignments** on a question and check or
uncheck sections to add or remove links. A question can belong to several sections.
Unlinking or deleting a section keeps the question. Moving a question to a different level
or certification removes its old section links.

In **Question Bank > Create Prompt For Section**, choose a topic and level or certification.
Each existing section has its own optional question-writing prompt. Save edits per section;
clear a prompt and save to remove it. Saving a prompt does not generate questions.
Use **Browse Prompt** to preview a saved prompt from any topic and level. Choose **Use prompt**
to copy it into a section draft, or display it as a writing reference in **Create a question**.
The source prompt stays unchanged.
Click **Test Prompt** to send the current text (including unsaved edits) to the configured
default AI provider and see its output. Testing does not save the prompt or add questions.

In **Play**, select a level or certification with sections to choose a specific section.
**All sections** keeps the normal round behavior, including questions without section
assignments. Review does not use sections.

## Exams

In **Exams > Create exam**, choose **Draw questions** to choose a topic/level or draw from
the whole bank with an exact count (1–100). Or select **Manual add questions**: it starts
with an empty exam and **Browse questions** filters the bank by topic, certification/level,
session, and optional text before adding individual questions. Remove a question from the
configuration list at any time. Name the exam and optionally enter a test duration in hours
and minutes (zero means unlimited). Keep the suggested bank sessions or group the questions
into your own sessions. Apply points to the whole exam or to one session, then override
individual questions as needed. Points support two decimal places. Saving freezes the
questions, answer keys, order and weights independently of the bank.

Start **Test** to use the configured limit or **Practice** to work without a countdown.
Answers, position and review flags are saved to the attempt. **Pause** freezes the clock;
simply closing the page does not. **Your attempts** uses a browser cookie to reopen work
and results. Flags belong to that attempt, not the shared Review deck.

A submission or expired timer locks answers. The summary lists correct, incorrect
(including unanswered), and flagged questions, with the weighted score. Select a
question to inspect your selections, correct answers and notes, then choose **Back to summary**.

## Local checks

From `quiz-hub`, run:

```sh
node node_modules/typescript/bin/tsc --noEmit --incremental false
node node_modules/eslint/bin/eslint.js app components lib tests eslint.config.mjs next.config.ts
```

Compile and run each test suite in its own process. Tests use synthetic SQLite data and
mock external calls; PostgreSQL initialization and membership transactions are checked
with a mocked client.

```sh
(
  test_dir=$(mktemp -d) || exit
  cleanup() { node -e 'require("node:fs").rmSync(process.argv[1], { recursive: true })' "$test_dir"; }
  trap cleanup EXIT
  node node_modules/typescript/bin/tsc --outDir "$test_dir" --module commonjs \
    --target es2022 --esModuleInterop --skipLibCheck --strict tests/*.test.ts || exit
  for suite in "$test_dir"/tests/*.test.js; do
    NODE_PATH="$PWD/node_modules" node "$suite" || exit
  done
)
```

## JSON and CSV imports

Download the templates from **Question Bank > Import from a file** or see `public/quiz-template.json`
and `public/quiz-template.csv`. Imports are limited to 500 questions and 1 MB per file. If any row
fails validation, nothing from that import is saved.

- **JSON:** Supply an array of questions or `{ "questions": [...] }`. A question uses `type`,
  `question`, `answers`, `topic`, and `level`. Each answer uses `text`, `correct` (a boolean), and
  an optional `note`.
- **CSV:** Use UTF-8, commas, and a header row. Columns include `question`, `type`, `answer_1`,
  `answer_2`, `correct`, `topic`, and `level`. Additional columns are `answer_3` through `answer_10`
  and `note_1` through `note_10`. List the correct answer positions starting at 1, such as `1` or
  `1;3`, and quote any values containing commas or line breaks.
- Both formats accept 2 to 10 answer options. A `single` question needs exactly one correct answer;
  a `multiple` question needs at least two. If a question omits `topic` or `level`, use the form's
  defaults, with the default level belonging to the question's topic. New topics and levels named
  in the file are created automatically.

## AI explanations and chat

The app reuses the server settings documented in `quiz-hub/.env.example`:

- **9Router:** `NINE_ROUTER_API_BASE` (ending in `/v1`), `NINE_ROUTER_MODEL`, and optionally
  `NINE_ROUTER_API_KEY`. If 9Router runs on the Docker host, the container must be able to reach
  it (for example, at `http://host.docker.internal:20128/v1`, not `localhost`).
- **OpenAI:** `OPENAI_API_KEY` and `OPENAI_MODEL`.
- If both are configured, use the **AI provider** selector. Set `QUIZ_HUB_AI_PROVIDER` to `openai`
  or `9router` to change the default; otherwise, OpenAI is preferred when both are configured.

## Question media generation

Image and video generation can each use their own OpenAI-compatible API. Configure
`QUIZ_HUB_IMAGE_API_BASE`, `QUIZ_HUB_IMAGE_API_KEY`, and `QUIZ_HUB_IMAGE_MODEL` for images, and
the equivalent `QUIZ_HUB_VIDEO_*` settings for videos. API base URLs must end in `/v1`. A blank
media API base/key falls back to `NINE_ROUTER_API_BASE`/`NINE_ROUTER_API_KEY`, so existing 9Router
configuration still works. Image results are downloaded and stored with the question; video
results retain the provider URL. Video creation polls the provider for up to two minutes and
requests a five-second video.

### OCI Object Storage

To persist generated and uploaded media outside the database, set
`QUIZ_HUB_OCI_MEDIA_WRITE_PAR_URL` to an OCI Object Storage write PAR scoped to a dedicated
object prefix. Quiz Hub uploads images to `images/` and generated videos to `videos/` below
`QUIZ_HUB_OCI_MEDIA_PREFIX`, then saves the resulting object URL in the question. Leave that
prefix blank to write directly under the bucket root.

Set `QUIZ_HUB_OCI_MEDIA_PUBLIC_BASE_URL` to a public/CDN URL or a read-only PAR with the same
object root for browser playback. If it is blank, the write PAR is also saved as the display URL;
this works, but is not safe because visitors can see a URL with write access.

On the answer side, **Explain with AI** generates an English explanation and caches it by question,
provider, model, and prompt language version. Older cache entries are retained but not reused.
**Chat with AI** lets you ask follow-up questions; each chat belongs to the current question and
provider, and is discarded when you leave the quiz session. The selected provider receives the
current question, topic, and graded options, plus the message you submit and up to four prior
exchanges for chat. Answer notes are never sent. Avoid sharing sensitive information. Provider
keys stay on the server.

The existing `/api/quiz` route handles both features. Chat requires a server-issued proof from an
opt-in `grade` request (`chatAccess: true`). Proofs are valid for the graded question contents on
the same running server process; after a server restart, reopen and grade the question again. This
is a grading guard, not authentication. The legacy `explain` action still accepts a question ID
without a proof for API compatibility, so proxy protection must still cover the entire API.
