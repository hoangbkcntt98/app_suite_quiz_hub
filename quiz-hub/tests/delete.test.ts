import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createLevel, createQuestion, createTopic, dashboard, deleteLevel, deleteQuestion, deleteTopic, openQuestion,
  questionList, rate, review, saveExplanation,
} from "../lib/db";
import { withDb } from "../lib/storage";
import { lastQuestionPageOffset, QUESTION_PAGE_SIZE, type QuestionInput } from "../lib/types";
import { actionInput, QuizError, validate } from "../lib/validation";

// Never use the app's configured database, or create a SQLite data file.
process.env.DATABASE_URL = "";
process.env.QUIZ_HUB_DB_PATH = ":memory:";

const ai = { aiEnabled: false, aiProviders: [], aiDefaultProvider: null };
const missing = (error: unknown) => error instanceof QuizError && error.status === 404;

async function seedTopic(name: string) {
  const topic = await createTopic(name);
  const level = await createLevel(topic.id, "Level 1");
  return { topicId: topic.id, levelId: level.id };
}

async function addQuestion(topicId: number, levelId: number, question: string) {
  const input: QuestionInput = { question, type: "single", answers: [
    { text: "Yes", correct: true, note: "Example note" },
    { text: "No", correct: false },
  ] };
  const { id } = await createQuestion(topicId, levelId, input);
  await saveExplanation(id, "test", "Example explanation");
  return id;
}

function dependents(id: number) {
  return withDb(async ({ tables, rows }) => Promise.all([tables.answers, tables.explanations, tables.questionLevels]
    .map(async (table) => (await rows(`SELECT 1 FROM ${table} WHERE question_id = ?`, [id])).length)));
}

test("delete validation requires explicit confirmation and valid scoped IDs", () => {
  for (const action of ["deleteTopic", "deleteLevel", "deleteQuestion"]) {
    const scope = action === "deleteTopic" ? {} : { topicId: 1 };
    const payload = { action, id: 1, ...scope };
    for (const invalid of [payload, { ...payload, confirmed: false }, { ...payload, confirmed: "true" },
      { ...payload, id: 0, confirmed: true }, { ...payload, id: "1", confirmed: true },
      { ...payload, id: 2_147_483_648, confirmed: true }]) {
      assert.throws(() => validate(actionInput, invalid), QuizError);
    }
    assert.deepEqual(validate(actionInput, { ...payload, confirmed: true }), { ...payload, confirmed: true });
    if (action !== "deleteTopic") assert.throws(() => validate(actionInput, { action, id: 1, confirmed: true }), QuizError);
  }
});

test("topic deletion removes linked and unassigned questions, every level and all dependents", async () => {
  const { topicId, levelId } = await seedTopic("Cascade topic");
  const extra = await createLevel(topicId, "Level 2");
  const linked = await addQuestion(topicId, levelId, "Linked to target");
  const unassigned = await addQuestion(topicId, extra.id, "Unassigned in target");
  await deleteLevel(topicId, extra.id);
  const other = await seedTopic("Untouched topic");
  const untouched = await addQuestion(other.topicId, other.levelId, "Untouched");
  await review(linked, true);
  await rate(unassigned, "hard");

  assert.deepEqual(await deleteTopic(topicId), { id: topicId });
  await assert.rejects(deleteTopic(topicId), missing);
  for (const id of [linked, unassigned]) {
    assert.deepEqual(await dependents(id), [0, 0, 0]);
    await assert.rejects(openQuestion(id), missing);
  }
  assert.equal((await questionList({ topicId, offset: 0 })).total, 0);
  assert.equal((await withDb(({ tables, rows }) => rows(`SELECT 1 FROM ${tables.levels} WHERE topic_id = ?`, [topicId]))).length, 0);
  const after = await dashboard(ai);
  assert.ok(!after.topics.some((topic) => topic.id === topicId));
  assert.deepEqual({ ...after.totals }, { questions: 1, reviews: 0, rated: 0 });
  assert.deepEqual(await dependents(untouched), [2, 1, 1]);
});

test("level deletion is scoped and preserves questions, answers, explanations and study status", async () => {
  const { topicId, levelId } = await seedTopic("Unlink topic");
  const other = await seedTopic("Different topic");
  const sibling = await createLevel(topicId, "Keep this level");
  const id = await addQuestion(topicId, levelId, "Unlink me");
  const kept = await addQuestion(topicId, sibling.id, "Keep my level");
  await review(id, true);
  await rate(id, "easy");

  await assert.rejects(deleteLevel(other.topicId, levelId), missing);
  assert.deepEqual(await dependents(id), [2, 1, 1]);
  assert.deepEqual(await deleteLevel(topicId, levelId), { id: levelId });
  await assert.rejects(deleteLevel(topicId, levelId), missing);
  assert.deepEqual(await dependents(id), [2, 1, 0]);
  assert.deepEqual(await dependents(kept), [2, 1, 1]);
  const { items, total } = await questionList({ topicId, levelId: null, reviewOnly: true, offset: 0 });
  assert.equal(total, 1);
  assert.deepEqual(items.map((item) => [item.id, item.levelId, item.difficulty]), [[id, null, "easy"]]);
  const topic = (await dashboard(ai)).topics.find((topic) => topic.id === topicId);
  assert.equal(topic?.count, 2);
  assert.deepEqual(topic?.levels, [{ ...sibling, count: 1 }]);
});

test("question deletion is scoped and supports a last-page fallback after shrinking the list", async () => {
  const { topicId, levelId } = await seedTopic("Paginated topic");
  const other = await seedTopic("Wrong topic");
  const ids: number[] = [];
  for (let index = 0; index <= QUESTION_PAGE_SIZE; index += 1) {
    ids.push(await addQuestion(topicId, levelId, `Question ${index + 1}`));
  }
  const filter = { topicId, levelId, offset: QUESTION_PAGE_SIZE };
  const lastPage = await questionList(filter);
  assert.equal(lastPage.total, QUESTION_PAGE_SIZE + 1);
  assert.deepEqual(lastPage.items.map((item) => item.id), [ids[0]]);
  await assert.rejects(deleteQuestion(other.topicId, ids[0]), missing);
  assert.deepEqual(await dependents(ids[0]), [2, 1, 1]);

  assert.deepEqual(await deleteQuestion(topicId, ids[0]), { id: ids[0] });
  await assert.rejects(deleteQuestion(topicId, ids[0]), missing);
  assert.deepEqual(await dependents(ids[0]), [0, 0, 0]);
  assert.deepEqual(await dependents(ids[1]), [2, 1, 1]);
  const outOfRange = await questionList(filter);
  assert.deepEqual(outOfRange, { items: [], total: QUESTION_PAGE_SIZE });
  const fallback = await questionList({ ...filter, offset: lastQuestionPageOffset(outOfRange.total) });
  assert.equal(fallback.items.length, QUESTION_PAGE_SIZE);
  assert.equal(lastQuestionPageOffset(0), 0);
  assert.equal(lastQuestionPageOffset(QUESTION_PAGE_SIZE * 2), QUESTION_PAGE_SIZE);
  assert.equal(lastQuestionPageOffset(QUESTION_PAGE_SIZE * 2 + 1), QUESTION_PAGE_SIZE * 2);
  const topic = (await dashboard(ai)).topics.find((topic) => topic.id === topicId);
  assert.equal(topic?.levels[0].count, QUESTION_PAGE_SIZE);
});

test("a failure at the parent delete rolls back topic and level child changes", async () => {
  const { topicId, levelId } = await seedTopic("Rollback topic");
  const id = await addQuestion(topicId, levelId, "Rollback");
  for (const [parent, remove] of [
    ["topics", () => deleteTopic(topicId)],
    ["levels", () => deleteLevel(topicId, levelId)],
  ] as const) {
    await withDb(({ tables, rows }) => rows(
      `CREATE TEMP TRIGGER reject_delete BEFORE DELETE ON ${tables[parent]} BEGIN SELECT RAISE(ABORT, 'test failure'); END`,
    ));
    try {
      await assert.rejects(remove(), /test failure/);
      assert.deepEqual(await dependents(id), [2, 1, 1]);
      assert.equal((await openQuestion(id)).levelId, levelId);
    } finally {
      await withDb(({ rows }) => rows("DROP TRIGGER reject_delete"));
    }
  }
});
