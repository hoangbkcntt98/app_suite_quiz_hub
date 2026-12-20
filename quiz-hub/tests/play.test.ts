import assert from "node:assert/strict";
import { test } from "node:test";
import { createLevel, createQuestion, createTopic, deleteLevel, grade, play, rate, review } from "../lib/db";
import { gradeInBatches } from "../lib/session-grading";
import { GRADE_BATCH_SIZE, PLAY_COUNTS, type Difficulty, type PlayOptions } from "../lib/types";
import { actionInput, QuizError, validate } from "../lib/validation";

// Use only a new in-memory database, regardless of the app's configuration.
process.env.DATABASE_URL = "";
process.env.QUIZ_HUB_DB_PATH = ":memory:";

function requestPlay(options: PlayOptions) {
  const input = validate(actionInput, { action: "play", ...options });
  assert.equal(input.action, "play");
  return play(input);
}

async function add(topicId: number, levelId: number, question: string, difficulty?: Difficulty) {
  const { id } = await createQuestion(topicId, levelId, { question, type: "single", answers: [
    { text: `Yes: ${question}`, correct: true, note: "Only revealed after grading" },
    { text: `No: ${question}`, correct: false },
  ] });
  if (difficulty) await rate(id, difficulty);
  return id;
}

test("play validation accepts unlimited and finite counts while preserving the Review cap", () => {
  for (const count of ["unlimited", ...PLAY_COUNTS]) {
    const payload = { action: "play", count, topicId: 1, levelId: null, difficulty: "easy" };
    assert.deepEqual(validate(actionInput, payload), payload);
  }
  for (const count of [undefined, null, 0, -1, 101, 5.5, "100", "all"]) {
    assert.throws(() => validate(actionInput, { action: "play", count }), QuizError);
  }
  assert.throws(() => validate(actionInput, { action: "play", count: 10, difficulty: "expert" }), QuizError);
  for (const count of ["unlimited", 11]) {
    assert.throws(() => validate(actionInput, { action: "play", count, reviewOnly: true }), QuizError);
  }
  assert.ok(validate(actionInput, { action: "play", count: 3, reviewOnly: true }));
});

test("filtered play and session grading with SQLite", async (t) => {
  const { id: topicId } = await createTopic("Target topic");
  const { id: levelId } = await createLevel(topicId, "Target level");
  const sibling = await createLevel(topicId, "Sibling level");
  const legacy = await createLevel(topicId, "Legacy level");
  const other = await createTopic("Other topic");
  const otherLevel = await createLevel(other.id, "Target level");
  const reviewedId = await add(topicId, levelId, "Match 1", "easy");
  const expected = new Set([reviewedId]);
  // Cross the answer lookup batch boundary as well as the largest finite round.
  for (let i = 2; i <= 503; i += 1) {
    expected.add(await add(topicId, levelId, `Match ${i}`, "easy"));
  }
  await review(reviewedId, true);
  const hardId = await add(topicId, levelId, "Hard match", "hard");
  const unratedId = await add(topicId, levelId, "Unrated match");
  await add(topicId, sibling.id, "Wrong level", "easy");
  await add(other.id, otherLevel.id, "Wrong topic", "easy");
  const unassignedId = await add(topicId, legacy.id, "Unassigned match", "medium");
  await deleteLevel(topicId, legacy.id);

  const filter = { topicId, levelId, difficulty: "easy" } as const;
  const unlimited = await requestPlay({ ...filter, count: "unlimited" });

  await t.test("unlimited returns each match and ordered answers without the key", () => {
    assert.equal(unlimited.length, expected.size);
    assert.deepEqual(new Set(unlimited.map(({ id }) => id)), expected);
    for (const item of unlimited) {
      assert.equal(item.topicId, topicId);
      assert.equal(item.levelId, levelId);
      assert.equal(item.difficulty, "easy");
      assert.equal(item.answerCount, 2);
      assert.deepEqual(item.answers, [
        { id: item.answers[0].id, text: `Yes: ${item.question}` },
        { id: item.answers[1].id, text: `No: ${item.question}` },
      ]);
    }
  });

  await t.test("finite rounds take up to N matches and keep filters", async () => {
    for (const count of PLAY_COUNTS) {
      const round = await requestPlay({ ...filter, count });
      assert.equal(round.length, count);
      const ids = new Set(round.map(({ id }) => id));
      assert.equal(ids.size, count);
      assert.ok([...ids].every((id) => expected.has(id)));
    }
    const short = await requestPlay({ ...filter, count: 100, difficulty: "hard" });
    assert.deepEqual(short.map(({ id }) => id), [hardId]);
    await assert.rejects(requestPlay({ ...filter, count: "unlimited", difficulty: "medium" }),
      (error: unknown) => error instanceof QuizError && error.status === 404);
  });

  await t.test("all difficulties include unrated questions; unassigned and Review still work", async () => {
    const allDifficulties = await requestPlay({ topicId, levelId, count: "unlimited" });
    assert.deepEqual(new Set(allDifficulties.map(({ id }) => id)), new Set([...expected, hardId, unratedId]));
    const unassigned = await requestPlay({ topicId, levelId: null, count: "unlimited", difficulty: "medium" });
    assert.deepEqual(unassigned.map(({ id }) => id), [unassignedId]);
    const reviewed = await requestPlay({ ...filter, count: 1, reviewOnly: true });
    assert.equal(reviewed[0].id, reviewedId);
    assert.equal(reviewed[0].reviewed, true);
    await assert.rejects(requestPlay({ ...filter, count: 2, reviewOnly: true }),
      (error: unknown) => error instanceof QuizError && error.status === 400);
  });

  await t.test("unlimited round grades every question in bounded requests", async () => {
    const requestSizes: number[] = [];
    const results = await gradeInBatches(unlimited.map(({ id, answers }, index) => ({
      id, selected: index % 3 === 2 ? [] : [answers[index % 3].id],
    })), async (submissions) => {
      requestSizes.push(submissions.length);
      const input = validate(actionInput, { action: "grade", submissions });
      assert.equal(input.action, "grade");
      return grade(input.submissions);
    });
    assert.equal(requestSizes.length, Math.ceil(expected.size / GRADE_BATCH_SIZE));
    assert.ok(requestSizes.every((size) => size > 0 && size <= GRADE_BATCH_SIZE));
    assert.deepEqual(results.map(({ id }) => id), unlimited.map(({ id }) => id));
    assert.equal(results.filter(({ correct }) => correct).length, Math.ceil(expected.size / 3));
    for (const [index, result] of results.entries()) {
      assert.equal(result.correct, index % 3 === 0);
      assert.deepEqual(result.answers, [
        { id: unlimited[index].answers[0].id, correct: true, note: "Only revealed after grading" },
        { id: unlimited[index].answers[1].id, correct: false, note: null },
      ]);
    }
  });
});
