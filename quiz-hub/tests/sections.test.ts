import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, test } from "node:test";
import { Pool } from "pg";
import { POST } from "../app/api/quiz/route";
import { checkDb, createQuestion, getExplanation, openQuestion, play } from "../lib/db";
import { withDb } from "../lib/storage";
import { MAX_SECTION_PROMPT_LENGTH, type LevelSection, type SectionPrompt } from "../lib/types";
import { actionInput, QuizError, validate } from "../lib/validation";

// Never use a configured database. Install this pre-Sections fixture before the first app request.
const directory = mkdtempSync(join(tmpdir(), "quiz-hub-sections-"));
const path = join(directory, "legacy.sqlite");
process.env.DATABASE_URL = "";
process.env.QUIZ_HUB_DB_PATH = path;
const sqliteCache = globalThis as typeof globalThis & { quizHubSqlite?: DatabaseSync };

function closeAppConnection() {
  sqliteCache.quizHubSqlite?.close();
  delete sqliteCache.quizHubSqlite;
}

after(() => {
  closeAppConnection();
  rmSync(directory, { recursive: true });
});

const parent = { topicId: 1, levelId: 1 };
const sibling = { topicId: 1, levelId: 2 };
const other = { topicId: 2, levelId: 3 };

async function post<T = unknown>(input: Record<string, unknown>, status = 200): Promise<T> {
  const response = await POST(new Request("http://quiz.test/api/quiz", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input),
  }));
  const body = await response.json();
  assert.equal(response.status, status, JSON.stringify(body));
  return body;
}

function list(scope = parent) {
  return post<LevelSection[]>({ action: "listSections", ...scope });
}

function create(sectionName: string, percentage?: number | null, scope = parent) {
  return post<LevelSection>({ action: "createSection", ...scope, sectionName, percentage }, 201);
}

function update(id: number, sectionName: string, percentage?: number | null) {
  return post<LevelSection>({ action: "updateSection", ...parent, id, sectionName, percentage });
}

test("section inputs require a trimmed name, a scoped parent, and a finite percentage when supplied", () => {
  const input = { action: "createSection", ...parent, sectionName: "  Basics  " };
  for (const percentage of [undefined, null, 0, 12.75, 100]) {
    assert.deepEqual(validate(actionInput, { ...input, percentage }), {
      ...input, sectionName: "Basics", percentage: percentage ?? null,
    });
  }
  for (const percentage of [-0.01, 100.01, Infinity, -Infinity, NaN, "0", " ", true]) {
    assert.throws(() => validate(actionInput, { ...input, percentage }), QuizError);
  }
  for (const patch of [{ sectionName: undefined }, { sectionName: " \t " }, { topicId: 0 }, { levelId: "1" }]) {
    assert.throws(() => validate(actionInput, { ...input, ...patch }), QuizError);
  }
  assert.throws(() => validate(actionInput, { ...input, action: "updateSection" }), QuizError);
  assert.throws(() => validate(actionInput, { ...input, action: "deleteSection", id: 1, confirmed: false }), QuizError);
});

test("SQLite upgrades an old schema, scopes section CRUD, and cascades only owned sections", async (t) => {
  const fixture = new DatabaseSync(path);
  t.after(() => fixture.close());
  fixture.exec(readFileSync("tests/fixtures/sections-legacy.sql", "utf8"));
  const schema = () => fixture.prepare("SELECT type, name, sql FROM sqlite_schema ORDER BY name").all();
  const existingSchema = schema();
  const data = (...tables: string[]) => tables.map((table) => fixture.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all().map((row) => {
    if (table === "questions") return Object.fromEntries(Object.entries(row).filter(([key]) =>
      !["notes", "main_question", "image", "image_prompt", "video_prompt", "video_url", "reviewed_by", "error_flag"].includes(key)));
    return row;
  }));
  const existingTables = ["topics", "topic_levels", "questions", "question_levels", "answers", "explanations"];
  const existingData = data(...existingTables);
  let first: LevelSection;
  let siblingSection: LevelSection;
  let otherSection: LevelSection;

  await t.test("additive initialization preserves existing schema and data and enforces the new constraints", async () => {
    assert.equal(existingSchema.some(({ name }) => name === "level_sections"), false);
    await checkDb();
    assert.deepEqual(await list(), []);
    const upgraded = schema();
    const additions = upgraded.filter(({ name }) => !existingSchema.some((entry) => entry.name === name));
    assert.deepEqual(upgraded.filter((entry) => !additions.includes(entry) && entry.name !== "questions"),
      existingSchema.filter((entry) => entry.name !== "questions"));
    assert.ok(fixture.prepare("PRAGMA table_info(questions)").all().some(({ name }) => name === "notes"));
    assert.deepEqual(additions.map(({ type, name }) => [type, name]), [
      ["index", "attempt_owner_idx"], ["table", "exam_attempts"], ["table", "exam_items"], ["table", "exams"],
      ["table", "level_sections"], ["index", "level_sections_name_idx"], ["index", "level_sections_scope_idx"],
      ["table", "push_subscriptions"], ["index", "push_subscriptions_owner_idx"],
      ["table", "question_comments"], ["index", "question_comments_question_idx"], ["index", "question_levels_scope_idx"],
      ["table", "question_sections"], ["index", "question_sections_section_idx"],
      ["index", "questions_error_flag_idx"],
      ["table", "section_generation_prompts"],
      ["index", "sqlite_autoindex_exam_items_1"], ["index", "sqlite_autoindex_push_subscriptions_1"],
      ["index", "sqlite_autoindex_question_comments_1"], ["index", "sqlite_autoindex_question_sections_1"],
      ["table", "study_schedules"], ["index", "study_schedules_owner_idx"],
    ]);
    assert.deepEqual(data(...existingTables), existingData);
    await withDb(async ({ rows, tables }) => {
      const insert = `INSERT INTO ${tables.sections}(topic_id, level_id, name, name_key, percentage) VALUES (?, ?, ?, ?, ?)`;
      await assert.rejects(rows(insert, [other.topicId, parent.levelId, "Test", "test", null]), /FOREIGN KEY constraint failed/u);
      await assert.rejects(rows(insert, [parent.topicId, parent.levelId, "Test", "test", 101]), /CHECK constraint failed/u);
      assert.deepEqual(await rows("PRAGMA foreign_key_check"), []);
    });
  });

  await t.test("CRUD round-trips null, zero and decimals without affecting quiz selection", async () => {
    const options = { ...parent, count: "unlimited", difficulty: "medium" } as const;
    const round = await play(options);
    assert.deepEqual(round.map(({ id }) => id), [1]);
    first = await create("  Learner's Guide  ");
    const zero = await create("Receipts", 0);
    const decimal = await create("Practice", 12.75);
    const full = await create("Setup", 100);
    assert.deepEqual(first, { id: first.id, sectionName: "Learner's Guide", percentage: null });
    assert.deepEqual([zero.percentage, decimal.percentage, full.percentage], [0, 12.75, 100]);
    assert.deepEqual(await list(), [first, decimal, zero, full]);
    first = await update(first.id, "  Guide  ", 88.125);
    assert.deepEqual(first, { id: first.id, sectionName: "Guide", percentage: 88.125 });
    assert.equal((await update(first.id, "Guide", 0)).percentage, 0);
    first = await update(first.id, "Guide", null);
    assert.equal(first.percentage, null);
    assert.equal((await update(zero.id, "Receipts")).percentage, null);
    assert.deepEqual(await post({ action: "deleteSection", ...parent, id: zero.id }, 400), {
      error: "confirmed: Confirm the deletion before continuing.",
    });
    assert.deepEqual(await post({ action: "deleteSection", ...parent, id: zero.id, confirmed: true }), { id: zero.id });
    await post({ action: "deleteSection", ...parent, id: zero.id, confirmed: true }, 404);
    assert.deepEqual(await list(), [first, decimal, full]);
    assert.deepEqual(await play(options), round);
    assert.deepEqual(data(...existingTables), existingData);
    // Reopen as a fresh app instance; initialization is idempotent with existing sections.
    closeAppConnection();
    await checkDb();
    assert.deepEqual(await list(), [first, decimal, full]);
  });

  await t.test("names are unique per level and both parent IDs are required to reach a section", async () => {
    await post({ action: "createSection", ...parent, sectionName: "  gUiDe  " }, 409);
    await post({ action: "createSection", ...parent, sectionName: "\uFF27uide" }, 409);
    const practice = (await list()).find(({ sectionName }) => sectionName === "Practice")!;
    await post({ action: "updateSection", ...parent, id: practice.id, sectionName: "  GUIDE  " }, 409);
    assert.deepEqual((await list()).find(({ id }) => id === practice.id), practice);
    first = await update(first.id, "GUIDE");
    siblingSection = await create("Guide", null, sibling);
    otherSection = await create("Guide", 0, other);
    for (const wrong of [{ ...parent, topicId: other.topicId }, { ...parent, levelId: 999 }]) {
      await post({ action: "createSection", ...wrong, sectionName: "Wrong parent" }, 404);
      await post({ action: "listSections", ...wrong }, 404);
    }
    for (const wrong of [sibling, other, { ...parent, topicId: other.topicId }]) {
      await post({ action: "updateSection", ...wrong, id: first.id, sectionName: "Wrong scope" }, 404);
      await post({ action: "deleteSection", ...wrong, id: first.id, confirmed: true }, 404);
    }
    assert.deepEqual((await list())[0], first);
    assert.deepEqual(await list(sibling), [siblingSection]);
    assert.deepEqual(await list(other), [otherSection]);
  });

  await t.test("section prompts persist independently and reject writes outside their section scope", async () => {
    const prompts = (scope = parent) => post<SectionPrompt[]>({ action: "listSectionPrompts", ...scope });
    const set = (sectionId: number, prompt: string, scope = parent, status = 200) =>
      post({ action: "saveSectionPrompt", ...scope, sectionId, prompt }, status);
    assert.deepEqual(await prompts(), (await list()).map((section) => ({ ...section, prompt: "" })));
    await set(first.id, "  Draft questions.\nInclude examples.  ");
    await set(siblingSection.id, "Sibling instructions", sibling);
    await set(first.id, "Wrong level", sibling, 404);
    await set(first.id, "Wrong topic", { ...parent, topicId: other.topicId }, 404);
    await set(first.id, "x".repeat(MAX_SECTION_PROMPT_LENGTH + 1), parent, 400);
    closeAppConnection();
    assert.equal((await prompts()).find(({ id }) => id === first.id)?.prompt, "Draft questions.\nInclude examples.");
    await set(first.id, "Revised");
    assert.equal((await prompts())[0].prompt, "Revised");
    await set(first.id, "   ");
    assert.equal((await prompts())[0].prompt, "");
    const temporary = await create("Temporary");
    await set(temporary.id, "Temporary prompt");
    await post({ action: "deleteSection", ...parent, id: temporary.id, confirmed: true });
    assert.deepEqual(fixture.prepare("SELECT section_id FROM section_generation_prompts").all().map(({ section_id }) => section_id),
      [siblingSection.id]);
    assert.equal((await prompts(sibling))[0].prompt, "Sibling instructions");
  });

  await t.test("deleting a question leaves sections alone; deleting a level or topic cleans up its sections", async () => {
    const question = await createQuestion(parent.topicId, parent.levelId, {
      question: "Temporary question", type: "single",
      answers: [{ text: "A", correct: true }, { text: "B", correct: false }],
    });
    const before = await list();
    await post({ action: "deleteQuestion", topicId: parent.topicId, id: question.id, confirmed: true });
    assert.deepEqual(await list(), before);
    const original = await openQuestion(1);
    await post({ action: "deleteLevel", topicId: other.topicId, id: parent.levelId, confirmed: true }, 404);
    assert.deepEqual(await list(), before);
    await post({ action: "deleteLevel", topicId: parent.topicId, id: parent.levelId, confirmed: true });
    await post({ action: "listSections", ...parent }, 404);
    assert.deepEqual(await openQuestion(1), { ...original, level: null, levelId: null });
    assert.deepEqual(data("questions", "answers", "explanations"), [existingData[2], existingData[4], existingData[5]]);
    assert.equal(await getExplanation(1, "synthetic-model"), "Synthetic explanation");
    assert.deepEqual(await list(sibling), [siblingSection]);
    assert.deepEqual(await list(other), [otherSection]);

    // This topic has no questions; the other topic's questions and sections must survive.
    await post({ action: "deleteTopic", id: other.topicId, confirmed: true });
    await post({ action: "listSections", ...other }, 404);
    assert.deepEqual(await list(sibling), [siblingSection]);
    assert.deepEqual(fixture.prepare("SELECT id FROM level_sections ORDER BY id").all().map(({ id }) => id), [siblingSection.id]);
    assert.deepEqual(data("questions", "answers", "explanations"), [existingData[2], existingData[4], existingData[5]]);
  });
});

test("PostgreSQL startup submits the additive DDL under the existing schema lock", async (t) => {
  const queries: { sql: string; values?: unknown[] }[] = [];
  let releases = 0;
  const client = {
    async query(sql: string, values?: unknown[]) { queries.push({ sql, values }); return { rows: [] }; },
    release() { releases += 1; },
  };
  t.mock.method(Pool.prototype, "connect", async () => client);
  // The pool is mocked before enabling the PostgreSQL branch. No server is contacted.
  process.env.DATABASE_URL = "postgres://localhost/quiz_hub_test?schema=synthetic";
  t.after(() => { process.env.DATABASE_URL = ""; });
  await checkDb();
  await checkDb();
  assert.equal(releases, 3);
  assert.deepEqual(queries.map(({ sql }) => sql.trim().split(/\s/u)[0]), [
    "BEGIN", "SELECT", "CREATE", "ALTER", "ALTER", "ALTER", "ALTER", "ALTER", "ALTER", "ALTER", "ALTER", "CREATE", "WITH", "COMMIT", "SELECT", "SELECT",
  ]);
  assert.deepEqual(queries[1], { sql: "SELECT pg_advisory_xact_lock(hashtext($1))", values: ["quiz-hub:synthetic"] });
  const ddl = queries[2].sql;
  assert.match(ddl, /CREATE TABLE IF NOT EXISTS "synthetic"\.quiz_hub_section_generation_prompts \(\s*section_id INTEGER PRIMARY KEY REFERENCES "synthetic"\.quiz_hub_level_sections\(id\) ON DELETE CASCADE/u);
  assert.match(ddl, /CREATE TABLE IF NOT EXISTS "synthetic"\.quiz_hub_level_sections \(/u);
  assert.match(ddl, /percentage DOUBLE PRECISION CHECK\(percentage BETWEEN 0 AND 100\)/u);
  assert.match(ddl, /FOREIGN KEY \(level_id, topic_id\) REFERENCES "synthetic"\.quiz_hub_topic_levels\(id, topic_id\) ON DELETE CASCADE/u);
  assert.match(ddl, /CREATE UNIQUE INDEX IF NOT EXISTS quiz_hub_level_sections_name_idx ON "synthetic"\.quiz_hub_level_sections\(topic_id, level_id, name_key\)/u);
  assert.match(queries[12].sql, /pg_sequence_last_value/u);
  assert.deepEqual(queries[12].values, [
    '"synthetic".quiz_hub_topics', '"synthetic".quiz_hub_topic_levels', '"synthetic".quiz_hub_level_sections',
    '"synthetic".quiz_hub_questions', '"synthetic".quiz_hub_answers', '"synthetic".quiz_hub_exams', '"synthetic".quiz_hub_exam_attempts',
    '"synthetic".quiz_hub_study_schedules',
  ]);
});
