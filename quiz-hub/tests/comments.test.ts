import assert from "node:assert/strict";
import { test } from "node:test";
import { createLevel, createQuestion, createTopic, deleteQuestion, flagError, openQuestion, play, saveQuestionComment } from "../lib/db";
import { QuizError, validate, actionInput } from "../lib/validation";

process.env.DATABASE_URL = "";
process.env.QUIZ_HUB_DB_PATH = ":memory:";

async function question() {
  const topic = await createTopic(`Comments ${Date.now()} ${Math.random()}`);
  const level = await createLevel(topic.id, "Level");
  const created = await createQuestion(topic.id, level.id, {
    question: "Which comment is saved?", type: "single",
    answers: [{ text: "This one", correct: true }, { text: "Not this one", correct: false }],
  });
  return { ...created, topicId: topic.id, levelId: level.id };
}

test("question comments are validated, private, saved, cleared, and cascade on deletion", async () => {
  const { id, topicId, levelId } = await question();
  assert.deepEqual(validate(actionInput, { action: "comment", id, comment: "  Remember this.  " }),
    { action: "comment", id, comment: "Remember this." });
  for (const comment of ["x".repeat(2001), null, 12]) {
    assert.throws(() => validate(actionInput, { action: "comment", id, comment }), QuizError);
  }

  assert.deepEqual(await saveQuestionComment("owner-a", id, "  Remember this.  "), { id, comment: "Remember this." });
  assert.equal((await openQuestion(id, "owner-a")).comment, "Remember this.");
  assert.equal((await openQuestion(id, "owner-b")).comment, null);
  const round = await play({ topicId, levelId, count: "unlimited" }, "owner-a");
  assert.equal(round.find((item) => item.id === id)?.comment, "Remember this.");
  assert.deepEqual(await saveQuestionComment("owner-a", id, ""), { id, comment: null });
  assert.equal((await openQuestion(id, "owner-a")).comment, null);

  await saveQuestionComment("owner-a", id, "Delete with question");
  await deleteQuestion(topicId, id);
  await assert.rejects(saveQuestionComment("owner-a", id, "Gone"),
    (error: unknown) => error instanceof QuizError && error.status === 404);
});

test("error flags validate, persist, and return with quiz questions", async () => {
  const { id, topicId, levelId } = await question();
  assert.deepEqual(validate(actionInput, { action: "flagError", id, errorFlagged: true }),
    { action: "flagError", id, errorFlagged: true });
  assert.throws(() => validate(actionInput, { action: "flagError", id, errorFlagged: "true" }), QuizError);
  assert.deepEqual(await flagError(id, true), { reviewed: false, errorFlagged: true, difficulty: null });
  assert.equal((await openQuestion(id)).errorFlagged, true);
  assert.equal((await play({ topicId, levelId, count: "unlimited" }))[0].errorFlagged, true);
  assert.deepEqual(await flagError(id, false), { reviewed: false, errorFlagged: false, difficulty: null });
});
