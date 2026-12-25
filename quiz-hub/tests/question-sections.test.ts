import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, test } from "node:test";
import { Pool } from "pg";
import { POST } from "../app/api/quiz/route";
import { assignLevel, checkDb, openQuestion, setQuestionSection } from "../lib/db";
import type { PlayOptions, QuestionSection, QuizQuestion } from "../lib/types";
import { QuizError } from "../lib/validation";

const directory = mkdtempSync(join(tmpdir(), "quiz-hub-question-sections-"));
const path = join(directory, "legacy.sqlite");
process.env.DATABASE_URL = "";
process.env.QUIZ_HUB_DB_PATH = path;
const cache = globalThis as typeof globalThis & { quizHubSqlite?: DatabaseSync };
function closeAppConnection() {
  cache.quizHubSqlite?.close();
  delete cache.quizHubSqlite;
}
after(() => {
  closeAppConnection();
  rmSync(directory, { recursive: true });
});

const parent = { topicId: 1, levelId: 1 };
const sibling = { topicId: 1, levelId: 2 };
const other = { topicId: 2, levelId: 3 };
const original = { ...parent, questionId: 1 };

async function post<T = unknown>(input: Record<string, unknown>, status = 200): Promise<T> {
  const response = await POST(new Request("http://quiz.test/api/quiz", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input),
  }));
  const body = await response.json();
  assert.equal(response.status, status, JSON.stringify(body));
  return body;
}

const edit = (sectionId: number, assigned = true, scope = original, status = 200) =>
  post({ action: "setQuestionSection", ...scope, sectionId, assigned }, status);
const list = (scope = original, status = 200) => post<QuestionSection[]>({ action: "listQuestionSections", ...scope }, status);
const assigned = async (scope = original) => (await list(scope)).filter((section) => section.assigned).map(({ id }) => id);
const round = (options: PlayOptions) => post<QuizQuestion[]>({ action: "play", ...options });
const sortedIds = (questions: QuizQuestion[]) => questions.map(({ id }) => id).sort((a, b) => a - b);

test("SQLite section membership upgrades, validates, filters, and cleans up synthetic rows", async (t) => {
  const db = new DatabaseSync(path);
  t.after(() => db.close());
  db.exec(readFileSync("tests/fixtures/sections-legacy.sql", "utf8"));
  // Simulate a database where section CRUD is already present, but membership is not.
  db.exec(`
    CREATE TABLE level_sections (
      id INTEGER PRIMARY KEY, topic_id INTEGER NOT NULL, level_id INTEGER NOT NULL,
      name TEXT NOT NULL, name_key TEXT NOT NULL, percentage REAL CHECK(percentage BETWEEN 0 AND 100),
      FOREIGN KEY (level_id, topic_id) REFERENCES topic_levels(id, topic_id) ON DELETE CASCADE
    ) STRICT;
    CREATE UNIQUE INDEX level_sections_name_idx ON level_sections(topic_id, level_id, name_key);
    INSERT INTO level_sections VALUES
      (1, 1, 1, 'Basics', 'basics', 0), (2, 1, 1, 'Practice', 'practice', 100),
      (3, 1, 2, 'Sibling', 'sibling', NULL), (4, 2, 3, 'Other', 'other', NULL),
      (5, 1, 1, 'Unused', 'unused', NULL);
    INSERT INTO questions VALUES
      (2, 1, 'Legacy unassigned?', 'single', 0, NULL), (3, 2, 'Other question?', 'single', 0, NULL);
    INSERT INTO question_levels VALUES (3, 2, 3);
    INSERT INTO answers VALUES (3, 2, 1, 'Yes', 1, NULL), (4, 3, 1, 'Yes', 1, NULL);
  `);
  const storedTables = ["topics", "topic_levels", "level_sections", "questions", "question_levels", "answers", "explanations"];
  const snapshot = () => storedTables.map((table) => db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all().map((row) => {
    if (table === "questions") return Object.fromEntries(Object.entries(row).filter(([key]) =>
      !["notes", "main_question", "image", "image_prompt", "video_prompt", "video_url", "reviewed_by", "error_flag"].includes(key)));
    return row;
  }));
  const links = () => db.prepare("SELECT * FROM question_sections ORDER BY question_id, section_id").all();
  const before = snapshot();
  const schema = () => db.prepare("SELECT name, sql FROM sqlite_schema ORDER BY name").all();
  const oldSchema = schema();
  let hardId: number;
  let unlinkedId: number;

  await t.test("upgrade preserves legacy questions, answers, explanations, assignments, and sections", async () => {
    await checkDb();
    assert.deepEqual(snapshot(), before);
    assert.deepEqual(schema().filter(({ name }) => oldSchema.some((entry) => entry.name === name) && name !== "questions"),
      oldSchema.filter(({ name }) => name !== "questions"));
    assert.ok(db.prepare("PRAGMA table_info(questions)").all().some(({ name }) => name === "notes"));
    assert.deepEqual(links(), []);
    assert.deepEqual(await list(), [
      { id: 1, sectionName: "Basics", percentage: 0, assigned: false },
      { id: 2, sectionName: "Practice", percentage: 100, assigned: false },
      { id: 5, sectionName: "Unused", percentage: null, assigned: false },
    ]);
  });

  await t.test("attachment and unlink are scoped, idempotent, and allow multiple memberships", async () => {
    const expected = { questionId: 1, sectionId: 1, assigned: true };
    assert.deepEqual(await Promise.all([edit(1), edit(1)]), [expected, expected]);
    await edit(2);
    assert.deepEqual(await assigned(), [1, 2]);
    assert.equal(links().length, 2);
    const priorLinks = links();
    for (const wrong of [{ ...original, topicId: 2 }, { ...original, levelId: 2 }, { ...original, questionId: 2 }]) {
      await list(wrong, 404);
      await edit(1, true, wrong, 404);
      await edit(1, false, wrong, 404);
    }
    for (const id of [3, 4, 999]) {
      await edit(id, true, original, 404);
      await edit(id, false, original, 404);
    }
    for (const patch of [{ questionId: 0 }, { levelId: null }, { sectionId: "1" }, { assigned: "false" }]) {
      await post({ action: "setQuestionSection", ...original, sectionId: 1, assigned: true, ...patch }, 400);
    }
    const insert = db.prepare("INSERT INTO question_sections(question_id, section_id, topic_id, level_id) VALUES (?, ?, ?, ?)");
    assert.throws(() => insert.run(1, 1, 1, 1), /UNIQUE constraint failed/u);
    for (const row of [[1, 3, 1, 1], [1, 3, 1, 2], [1, 4, 2, 3], [3, 1, 2, 3], [2, 1, 1, 1]]) {
      assert.throws(() => insert.run(...row), /FOREIGN KEY constraint failed/u);
    }
    assert.deepEqual(links(), priorLinks);

    const beforeUnlink = await openQuestion(1);
    await Promise.all([edit(2, false), edit(2, false)]);
    assert.deepEqual(await assigned(), [1]);
    const afterUnlink = await openQuestion(1);
    assert.deepEqual(afterUnlink.sections, ["Basics"]);
    assert.deepEqual(
      { ...afterUnlink, sections: [] },
      { ...beforeUnlink, sections: [] },
    );
    await edit(2);
    assert.deepEqual(snapshot(), before);
    const upgraded = schema();
    closeAppConnection();
    await checkDb();
    assert.deepEqual(schema(), upgraded);
    assert.deepEqual(links(), priorLinks);
    assert.deepEqual(snapshot(), before);
  });

  await t.test("Play filters by section with difficulty and counts, while All sections and Review are unchanged", async () => {
    const question = { type: "single", answers: [{ text: "Yes", correct: true }, { text: "No", correct: false }] };
    ({ id: hardId } = await post<{ id: number }>({ action: "create", ...parent, question: { ...question, question: "Hard match?" } }, 201));
    await post({ action: "rate", id: hardId, difficulty: "hard" });
    ({ id: unlinkedId } = await post<{ id: number }>({ action: "create", ...parent, question: { ...question, question: "No section?" } }, 201));
    await edit(1, true, { ...parent, questionId: hardId });
    await edit(4, true, { ...other, questionId: 3 });
    assert.deepEqual(sortedIds(await round({ ...parent, count: "unlimited" })), [1, hardId, unlinkedId]);
    assert.deepEqual(sortedIds(await round({ count: "unlimited" })), [1, 2, 3, hardId, unlinkedId]);
    assert.deepEqual(sortedIds(await round({ ...parent, count: "unlimited", sectionId: 1 })), [1, hardId]);
    const limited = await round({ ...parent, count: 1, sectionId: 1, difficulty: "hard" });
    assert.deepEqual(sortedIds(limited), [hardId]);
    assert.ok(limited[0].answers.every((answer) => !("correct" in answer) && !("note" in answer)));
    assert.deepEqual(sortedIds(await round({ ...parent, count: 5, sectionId: 2 })), [1]);
    assert.equal((await round({ ...parent, count: 1, sectionId: 1 })).length, 1);
    assert.deepEqual(sortedIds(await round({ ...parent, count: 1, reviewOnly: true, difficulty: "medium" })), [1]);
    for (const filter of [{ sectionId: 1 }, { topicId: 1, sectionId: 1 }, { ...parent, levelId: null, sectionId: 1 },
      { levelId: 1, sectionId: 1 }, { ...parent, sectionId: 1, reviewOnly: true }, { ...parent, sectionId: 0 }]) {
      await post({ action: "play", count: 1, ...filter }, 400);
    }
    for (const filter of [{ ...parent, sectionId: 3 }, { ...parent, sectionId: 4 }, { ...other, sectionId: 1 },
      { topicId: 2, levelId: 1, sectionId: 1 }, { ...parent, sectionId: 999 }]) {
      await post({ action: "play", count: "unlimited", ...filter }, 404);
    }
    for (const filter of [{ sectionId: 5 }, { sectionId: 2, difficulty: "hard" }]) {
      assert.deepEqual(await post({ action: "play", ...parent, count: "unlimited", ...filter }, 404), {
        error: "No questions match these filters.",
      });
    }
  });

  await t.test("deletes and moves remove only affected links, leaving unrelated records intact", async () => {
    const question = await openQuestion(1);
    const hard = await openQuestion(hardId);
    const remove = (action: string, input: Record<string, unknown>) => post({ action, ...input, confirmed: true });
    await post({ action: "updateSection", ...parent, id: 1, sectionName: "Renamed", percentage: 25 });
    assert.equal((await list()).find(({ id }) => id === 1)?.assigned, true);
    await remove("deleteSection", { ...parent, id: 1 });
    assert.deepEqual(await assigned(), [2]);
    assert.deepEqual(await openQuestion(1), { ...question, sections: ["Practice"] });
    assert.deepEqual(await openQuestion(hardId), { ...hard, sections: [] });

    await post({ action: "assignLevel", id: 1, levelId: parent.levelId });
    assert.deepEqual(await assigned(), [2]);
    await post({ action: "assignLevel", id: 1, levelId: other.levelId }, 400);
    assert.deepEqual(await assigned(), [2]);
    db.exec(`
      CREATE TRIGGER reject_test_move BEFORE UPDATE OF level_id ON question_levels
      BEGIN SELECT RAISE(ABORT, 'Synthetic move failure'); END;
    `);
    try {
      await assert.rejects(assignLevel(1, sibling.levelId), /Synthetic move failure/u);
      assert.deepEqual(await assigned(), [2]);
    } finally {
      db.exec("DROP TRIGGER reject_test_move;");
    }
    await post({ action: "assignLevel", id: 1, levelId: sibling.levelId });
    await list(original, 404);
    const moved = { ...sibling, questionId: 1 };
    assert.deepEqual(await assigned(moved), []);
    assert.deepEqual(await openQuestion(1), { ...question, levelId: 2, level: "Sibling Level", sections: [] });
    await edit(3, true, moved);
    db.prepare("DELETE FROM question_levels WHERE question_id = ?").run(1);
    await list(moved, 404);
    assert.deepEqual(await openQuestion(1), { ...question, levelId: null, level: null, sections: [] });
    assert.deepEqual(links().map(({ question_id }) => question_id), [3]);

    await post({ action: "assignLevel", id: 1, levelId: sibling.levelId });
    await edit(3, true, moved);
    await remove("deleteLevel", { topicId: sibling.topicId, id: sibling.levelId });
    assert.deepEqual(await openQuestion(1), { ...question, levelId: null, level: null, sections: [] });
    assert.deepEqual(links().map(({ question_id }) => question_id), [3]);

    await edit(2, true, { ...parent, questionId: hardId });
    await remove("deleteQuestion", { topicId: parent.topicId, id: hardId });
    assert.deepEqual((await list({ ...parent, questionId: unlinkedId })).map(({ id }) => id), [2, 5]);
    assert.deepEqual(links().map(({ question_id }) => question_id), [3]);
    await edit(2, true, { ...parent, questionId: unlinkedId });
    await remove("deleteTopic", { id: other.topicId });
    assert.deepEqual(links().map(({ question_id }) => question_id), [unlinkedId]);
    assert.deepEqual(db.prepare("SELECT id FROM questions ORDER BY id").all().map(({ id }) => id), [1, 2, unlinkedId]);
    assert.deepEqual(db.prepare("SELECT * FROM explanations").all(), before[6]);
    assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
  });
});

test("PostgreSQL uses additive scoped constraints and parameterized membership transactions", async (t) => {
  const queries: { sql: string; values?: unknown[] }[] = [];
  const client = {
    async query(sql: string, values?: unknown[]) {
      queries.push({ sql: sql.trim().replace(/\s+/gu, " "), values });
      const found = /FOR UPDATE/u.test(sql) && !values?.includes(999);
      return { rows: found ? [{ id: 1 }] : [] };
    },
    release() {},
  };
  t.mock.method(Pool.prototype, "connect", async () => client);
  process.env.DATABASE_URL = "postgres://localhost/quiz_hub_test?schema=synthetic";
  t.after(() => { process.env.DATABASE_URL = ""; });
  const membership = { topicId: 11, levelId: 22, questionId: 33, sectionId: 44, assigned: true };
  await setQuestionSection(membership);
  const ddl = queries[2].sql;
  assert.equal(queries[1].sql, "SELECT pg_advisory_xact_lock(hashtext($1))");
  assert.match(ddl, /CREATE TABLE IF NOT EXISTS "synthetic"\.quiz_hub_question_sections \(/u);
  assert.match(ddl, /CREATE UNIQUE INDEX IF NOT EXISTS quiz_hub_question_levels_scope_idx ON "synthetic"\.quiz_hub_question_levels\(question_id, topic_id, level_id\)/u);
  assert.match(ddl, /CREATE UNIQUE INDEX IF NOT EXISTS quiz_hub_level_sections_scope_idx ON "synthetic"\.quiz_hub_level_sections\(id, topic_id, level_id\)/u);
  assert.match(ddl, /FOREIGN KEY \(question_id, topic_id, level_id\) REFERENCES "synthetic"\.quiz_hub_question_levels\(question_id, topic_id, level_id\) ON DELETE CASCADE/u);
  assert.match(ddl, /FOREIGN KEY \(section_id, topic_id, level_id\) REFERENCES "synthetic"\.quiz_hub_level_sections\(id, topic_id, level_id\) ON DELETE CASCADE/u);
  assert.doesNotMatch(ddl, /\b(?:ALTER|DELETE FROM|DROP|UPDATE)\b/u);
  const assignmentLock = {
    sql: 'SELECT question_id FROM "synthetic".quiz_hub_question_levels WHERE question_id = $1 AND topic_id = $2 AND level_id = $3 FOR UPDATE',
    values: [33, 11, 22],
  };
  const sectionLock = {
    sql: 'SELECT id FROM "synthetic".quiz_hub_level_sections WHERE topic_id = $1 AND level_id = $2 AND id = $3 FOR UPDATE',
    values: [11, 22, 44],
  };
  assert.deepEqual(queries.slice(14), [
    { sql: "BEGIN", values: undefined }, assignmentLock, sectionLock,
    {
      sql: 'INSERT INTO "synthetic".quiz_hub_question_sections(question_id, topic_id, level_id, section_id) VALUES ($1, $2, $3, $4) ON CONFLICT(question_id, section_id) DO NOTHING',
      values: [33, 11, 22, 44],
    },
    { sql: "COMMIT", values: undefined },
  ]);
  queries.length = 0;
  await setQuestionSection({ ...membership, assigned: false });
  assert.deepEqual(queries, [
    { sql: "BEGIN", values: undefined }, assignmentLock, sectionLock,
    {
      sql: 'DELETE FROM "synthetic".quiz_hub_question_sections WHERE question_id = $1 AND topic_id = $2 AND level_id = $3 AND section_id = $4',
      values: [33, 11, 22, 44],
    },
    { sql: "COMMIT", values: undefined },
  ]);
  queries.length = 0;
  await assert.rejects(setQuestionSection({ ...membership, sectionId: 999 }), (error) => error instanceof QuizError && error.status === 404);
  assert.deepEqual(queries, [
    { sql: "BEGIN", values: undefined }, assignmentLock, { ...sectionLock, values: [11, 22, 999] },
    { sql: "ROLLBACK", values: undefined },
  ]);
});
