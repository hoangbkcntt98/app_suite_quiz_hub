import assert from "node:assert/strict";
import { test } from "node:test";
import { POST } from "../app/api/quiz/route";
import { createLevel, createQuestion, createSection, createTopic, deleteQuestion, setQuestionSection } from "../lib/db";
import { browseExamQuestions, createExam, drawExam, examAttempt, examLibrary, startExam } from "../lib/exams";
import { MAX_EXAM_MINUTES, MAX_EXAM_QUESTIONS } from "../lib/exam-types";
import { actionInput } from "../lib/validation";

process.env.DATABASE_URL = "";
process.env.QUIZ_HUB_DB_PATH = ":memory:";
process.env.OPENAI_API_KEY = "mock-openai";
process.env.OPENAI_MODEL = "mock-model";

test("exam creation validates count, unique items, duration and point precision", () => {
  const item = { id: 1, section: "", units: 125 };
  const valid = { action: "createExam", name: "Final", minutes: null, items: [item] };
  assert.ok(actionInput.safeParse(valid).success);
  for (const invalid of [{ items: [] }, { items: [item, item] }, { minutes: 0 }, { minutes: MAX_EXAM_MINUTES + 1 },
    { items: [{ ...item, units: 0.5 }] }, { items: [{ ...item, units: -1 }] }, { name: " " }]) {
    assert.equal(actionInput.safeParse({ ...valid, ...invalid }).success, false);
  }
  for (const count of [0, -1, 1.5, MAX_EXAM_QUESTIONS + 1]) {
    assert.equal(actionInput.safeParse({ action: "drawExam", count }).success, false);
  }
});

test("draw, freeze, take and review weighted exams", async (t) => {
  const { id: topicId } = await createTopic("Exam bank");
  const { id: levelId } = await createLevel(topicId, "Level");
  const sibling = await createLevel(topicId, "Other");
  const answers = [{ text: "Yes", correct: true, note: "Graded note" }, { text: "No", correct: false }];
  const single = await createQuestion(topicId, levelId, { question: "Single", type: "single", answers });
  const image = "data:image/png;base64,iVBORw0KGgo=";
  const multi = await createQuestion(topicId, levelId, { question: "Multi", mainQuestion: "Passage", image, type: "multiple",
    answers: [...answers, { text: "Also yes", correct: true }] });
  const skipped = await createQuestion(topicId, levelId, { question: "Skipped", type: "single", answers });
  const otherQuestion = await createQuestion(topicId, sibling.id, { question: "Do not draw", type: "single", answers });
  const section = await createSection(topicId, levelId, { sectionName: "Part A", percentage: null });
  await setQuestionSection({ topicId, levelId, sectionId: section.id, questionId: multi.id, assigned: true });
  const draw = await drawExam(3, topicId, levelId);
  assert.deepEqual(new Set(draw.map((q) => q.id)), new Set([single.id, multi.id, skipped.id]));
  assert.deepEqual(draw.find((q) => q.id === multi.id)?.sections, ["Part A"]);
  await assert.rejects(drawExam(4, topicId, levelId), /Only 3/);
  await t.test("manual browsing filters topic, certification, session and text", async () => {
    const all = await browseExamQuestions({});
    assert.deepEqual(new Set(all.map(({ id }) => id)), new Set([single.id, multi.id, skipped.id, otherQuestion.id]));
    assert.deepEqual((await browseExamQuestions({ topicId, levelId })).map(({ id }) => id).sort(), [single.id, multi.id, skipped.id].sort());
    assert.deepEqual((await browseExamQuestions({ topicId, levelId, sectionId: section.id })).map(({ id }) => id), [multi.id]);
    assert.deepEqual((await browseExamQuestions({ topicId, levelId, search: "multi" })).map(({ id }) => id), [multi.id]);
    assert.equal((await browseExamQuestions({ topicId, levelId, limit: 1 })).length, 1);
    await assert.rejects(browseExamQuestions({ topicId, levelId, sectionId: 9999 }), /Session not found/);
    assert.ok(actionInput.safeParse({ action: "browseExamQuestions", topicId, levelId, sectionId: section.id, search: " x " }).success);
    assert.equal(actionInput.safeParse({ action: "browseExamQuestions", sectionId: section.id }).success, false);
    for (const limit of [0, 1.5, MAX_EXAM_QUESTIONS + 1]) {
      assert.equal(actionInput.safeParse({ action: "browseExamQuestions", limit }).success, false);
    }
  });
  const items = [single, multi, skipped].map((q, i) => ({ id: q.id, section: i ? "Part B" : "Part A", units: [125, 225, 50][i] }));
  const exam = await createExam("Timed exam", 1, items);
  const untimed = await createExam("Untimed exam", null, items);
  await assert.rejects(createExam("Invalid", null, [...items, { id: 9999, section: "", units: 100 }]), /bank changed/);
  assert.equal((await examLibrary("")).exams.length, 2);
  assert.equal(exam.totalUnits, 400);
  await deleteQuestion(topicId, single.id);

  await t.test("the deadline survives reopening, pauses exactly and rejects late edits", async (t) => {
    let now = 1800000000000;
    t.mock.method(Date, "now", () => now);
    const a = await startExam(exam.id, "test", "learner");
    const send = (command: Parameters<typeof examAttempt>[2]) => examAttempt(a.id, "learner", command);
    assert.equal(a.remainingMs, 60000);
    assert.equal(a.card?.question, "Single");
    assert.equal(a.card?.section, "Part A");
    assert.ok(a.card?.answers.every((answer) => !("correct" in answer) && !("note" in answer)));
    assert.equal(a.results, undefined);
    const picks = a.card!.answers.map((answer) => answer.id);
    await assert.rejects(send({ kind: "answer", index: 0, selected: picks }), /Invalid answer/);
    await assert.rejects(send({ kind: "answer", index: 0, selected: [99999] }), /Invalid answer/);
    await send({ kind: "answer", index: 0, selected: [picks[0]] });
    await send({ kind: "flag", index: 0, flagged: true });
    const next = await send({ kind: "go", index: 1 });
    assert.equal(next.card?.mainQuestion, "Passage");
    assert.equal(next.card?.image, image);
    await assert.rejects(send({ kind: "flag", index: 0, flagged: false }), /question changed/);
    await send({ kind: "answer", index: 1, selected: [next.card!.answers[0].id] });
    now += 10000;
    assert.equal((await send({ kind: "open" })).remainingMs, 50000);
    const paused = await send({ kind: "pause" });
    assert.equal(paused.status, "paused");
    assert.equal(paused.card, undefined);
    now += 90000;
    assert.equal((await send({ kind: "answer", index: 1, selected: [] })).card, undefined);
    assert.equal((await send({ kind: "resume" })).remainingMs, 50000);
    now += 50000;
    assert.equal((await examLibrary("learner")).attempts[0].status, "finished");
    const summary = await send({ kind: "answer", index: 1, selected: next.card!.answers.filter((_, i) => i !== 1).map((a) => a.id) });
    assert.equal(summary.status, "finished");
    assert.deepEqual(summary.results?.map((r) => [r.correct, r.units, r.skipped, r.flagged]),
      [[true, 125, false, true], [false, 225, false, false], [false, 50, true, false]]);
    const detail = await send({ kind: "go", index: 0 });
    assert.deepEqual(detail.card?.selected, [picks[0]]);
    assert.deepEqual(detail.card?.answers[0], { id: picks[0], text: "Yes", correct: true, note: "Graded note" });
    assert.deepEqual((await send({ kind: "open" })).results, summary.results);
    assert.deepEqual((await send({ kind: "resume" })).status, "finished");
    await assert.rejects(examAttempt(a.id, "different browser", { kind: "open" }), /not found/);
  });

  await t.test("practice and untimed tests have no countdown; multi-select grades exactly", async () => {
    for (const mode of ["test", "practice"] as const) {
      const a = await startExam(mode === "practice" ? exam.id : untimed.id, mode, "second");
      const send = (command: Parameters<typeof examAttempt>[2]) => examAttempt(a.id, "second", command);
      assert.equal(a.remainingMs, null);
      assert.equal((await send({ kind: "pause" })).remainingMs, null);
      assert.equal((await send({ kind: "resume" })).remainingMs, null);
      const next = await send({ kind: "go", index: 1 });
      const answers = next.card!.answers;
      await send({ kind: "answer", index: 1, selected: [answers[2].id, answers[0].id] });
      const { results } = await send({ kind: "finish" });
      assert.deepEqual(results?.map((r) => r.correct), [false, true, false]);
      assert.ok(results?.every((r) => !r.flagged));
    }
  });

  await t.test("API binds attempt history to the browser cookie", async () => {
    function post(body: unknown, cookie = "") {
      return POST(new Request("https://example.test/api/quiz", { method: "POST",
        headers: { "Content-Type": "application/json", cookie }, body: JSON.stringify(body) }));
    }
    const started = await post({ action: "startExam", id: exam.id, mode: "practice" });
    assert.equal(started.status, 201);
    const { id } = await started.json();
    const cookie = started.headers.get("set-cookie")!;
    assert.match(cookie, /HttpOnly/);
    const owner = cookie.split(";")[0];
    const command = { action: "examAttempt", id, command: { kind: "open" } };
    assert.equal((await post(command)).status, 404);
    assert.equal((await post(command, owner)).status, 200);
    assert.equal((await (await post({ action: "examLibrary" }, owner)).json()).attempts.length, 1);
  });

  await t.test("AI review uses the frozen exam snapshot and requires a finished owned attempt", async (t) => {
    function post(body: unknown, cookie: string) {
      return POST(new Request("https://example.test/api/quiz", { method: "POST",
        headers: { "Content-Type": "application/json", cookie }, body: JSON.stringify(body) }));
    }
    let input = "";
    t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      input = String(body.input);
      return Response.json({ status: "completed", output: [{ type: "message", content: [{ type: "output_text", text: "Frozen explanation." }] }] });
    });
    const started = await post({ action: "startExam", id: exam.id, mode: "practice" }, "");
    const owner = started.headers.get("set-cookie")!.split(";")[0];
    const { id } = await started.json();
    const beforeFinish = await post({ action: "examExplain", attemptId: id, index: 0, provider: "openai" }, owner);
    assert.equal(beforeFinish.status, 403);
    await post({ action: "examAttempt", id, command: { kind: "finish" } }, owner);
    const opened = await post({ action: "examAttempt", id, command: { kind: "go", index: 0 } }, owner);
    const card = await opened.json();
    const explanation = await post({ action: "examExplain", attemptId: id, index: 0, provider: "openai" }, owner);
    assert.deepEqual(await explanation.json(), { explanation: "Frozen explanation." });
    assert.match(input, /"question":"Single"/u);
    assert.match(input, /"examSection":"Part A"/u);
    assert.equal((await post({ action: "examChat", attemptId: id, index: 0, provider: "openai", proof: "0".repeat(64),
      messages: [{ role: "user", content: "Why?" }] }, owner)).status, 403);
    const chat = await post({ action: "examChat", attemptId: id, index: 0, provider: "openai", proof: card.card.chatProof,
      messages: [{ role: "user", content: "Why?" }] }, owner);
    assert.equal(chat.status, 200);
    assert.equal((await post({ action: "examExplain", attemptId: id, index: 0, provider: "openai" }, "quiz_hub_exam_owner=different")).status, 404);
  });
});
