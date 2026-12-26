import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { GET, POST } from "../app/api/quiz/route";
import { createLevel, createQuestion, createSection, createTopic, deleteQuestion, getExplanation, importQuestions, saveExplanation, setQuestionSection } from "../lib/db";
import { parseImport } from "../lib/import";
import { CHAT_HISTORY_TURNS, CHAT_REPLY_LIMIT, CHAT_USER_LIMIT, MAX_SECTION_PROMPT_LENGTH, type ChatMessage, type QuizQuestion, type Result } from "../lib/types";
import { actionInput, QuizError, validate } from "../lib/validation";
import { explain } from "../lib/ai";

// Only an in-memory database and mock provider configuration are used here.
process.env.DATABASE_URL = "";
process.env.QUIZ_HUB_DB_PATH = ":memory:";
process.env.OPENAI_API_KEY = "mock-openai";
process.env.OPENAI_MODEL = "mock-model";
process.env.NINE_ROUTER_API_BASE = "https://example.invalid/v1";
process.env.NINE_ROUTER_API_KEY = "mock-router";
process.env.NINE_ROUTER_MODEL = "mock-model";
process.env.QUIZ_HUB_AI_PROVIDER = "openai";

const user = (content: string): ChatMessage => ({ role: "user", content });
const assistant = (content: string): ChatMessage => ({ role: "assistant", content });
const ask = { action: "chat", id: 1, provider: "openai", proof: "0".repeat(64), messages: [user("Why?")] };

test("explanation describes topic, certification and section before answer analysis", async (t) => {
  const topic = await createTopic("Cloud services");
  const level = await createLevel(topic.id, "Cloud Cert");
  const section = await createSection(topic.id, level.id, { sectionName: "Recovery", percentage: null });
  const question = await createQuestion(topic.id, level.id, { type: "single", question: "What does this service do?", answers: [
    { text: "Restores progress", correct: true }, { text: "Deletes progress", correct: false },
  ] });
  await setQuestionSection({ topicId: topic.id, levelId: level.id, questionId: question.id, sectionId: section.id, assigned: true });
  let payload: Record<string, unknown> = {};
  t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    payload = JSON.parse(String(init.body));
    return Response.json({ status: "completed", output: [{ type: "message", content: [{ type: "output_text", text: "Concept first. A is correct; B is incorrect." }] }] });
  });
  assert.match((await explain(question.id, "openai")).explanation, /^Concept first/u);
  assert.match(String(payload.instructions), /First give a short paragraph.*concept, problem, or service.*Then give one short line per answer option/u);
  assert.deepEqual(JSON.parse(String(payload.input)), {
    question: "What does this service do?", type: "single", topic: "Cloud services",
    answers: [{ label: "A", text: "Restores progress", correct: true }, { label: "B", text: "Deletes progress", correct: false }],
    certifications: [{ name: "Cloud Cert", sections: ["Recovery"] }],
  });
  assert.equal(await getExplanation(question.id, JSON.stringify(["en-v2-context", "openai", "mock-model"])), "Concept first. A is correct; B is incorrect.");
});

function post(body: unknown) {
  return POST(new Request("http://quiz.test/api/quiz", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  }));
}

async function body(response: Response, status: number) {
  const value = await response.json();
  assert.equal(response.status, status, JSON.stringify(value));
  return value;
}

test("prompt preview validates the draft, runs it on the default provider, and does not add questions", async (t) => {
  const prompt = "Write one question.\nReturn JSON.";
  const preview = { action: "testSectionPrompt", prompt };
  const output = '{"question":"Which option fits?"}';
  const before = (await body(await GET(), 200)).totals;
  let fail = false;
  const fetch = t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    const payload = JSON.parse(String(init.body));
    if (fail) return new Response(null, { status: 503 });
    if (url === "https://api.openai.com/v1/responses") {
      assert.equal(payload.input, prompt);
      return Response.json({ status: "completed", output: [{ type: "message", content: [{ type: "output_text", text: output }] }] });
    }
    assert.equal(url, "https://example.invalid/v1/chat/completions");
    assert.deepEqual(payload.messages.at(-1), { role: "user", content: prompt });
    return Response.json({ choices: [{ finish_reason: "stop", message: { content: output } }] });
  });
  for (const invalid of [" ", "x".repeat(MAX_SECTION_PROMPT_LENGTH + 1), null]) {
    await body(await post({ ...preview, prompt: invalid }), 400);
  }
  assert.equal(fetch.mock.callCount(), 0);
  const preferred = process.env.QUIZ_HUB_AI_PROVIDER;
  t.after(() => { process.env.QUIZ_HUB_AI_PROVIDER = preferred; });
  for (const provider of ["openai", "9router"]) {
    process.env.QUIZ_HUB_AI_PROVIDER = provider;
    assert.deepEqual(await body(await post(preview), 200), { output });
    assert.equal(fetch.mock.calls.at(-1)?.arguments[0], provider === "openai"
      ? "https://api.openai.com/v1/responses" : "https://example.invalid/v1/chat/completions");
  }
  fail = true;
  await body(await post(preview), 502);
  assert.deepEqual((await body(await GET(), 200)).totals, before);
});

test("prompt previews use a longer deadline and report a timeout even while reading the response", async (t) => {
  const request = { action: "testSectionPrompt", prompt: "Draft a practice quiz." };
  const controller = new AbortController();
  const deadline = t.mock.method(AbortSignal, "timeout", () => controller.signal);
  t.mock.method(globalThis, "fetch", async (_url: string, options: RequestInit) => {
    assert.equal(options.signal, controller.signal);
    return new Response(new ReadableStream({
      pull(stream) {
        controller.abort(new DOMException("Deadline exceeded", "TimeoutError"));
        stream.error(controller.signal.reason);
      },
    }));
  });
  const { error } = await body(await post(request), 504);
  assert.equal(deadline.mock.calls[0].arguments[0], 55_000);
  assert.match(error, /55 seconds.*fewer questions/iu);
});

test("chat rejects unexpected fields, roles, ordering, and oversized input", () => {
  const history = Array.from({ length: CHAT_HISTORY_TURNS }, () => [user("Why?"), assistant("Because...")]).flat();
  const max = { ...ask, messages: [...history, user("x".repeat(CHAT_USER_LIMIT))] };
  assert.deepEqual(validate(actionInput, max), max);
  for (const input of [
    { ...ask, id: "1" }, { ...ask, id: -1 }, { ...ask, proof: undefined }, { ...ask, proof: `${ask.proof}\n` },
    { ...ask, provider: undefined }, { ...ask, provider: "other" }, { ...ask, language: "fr" },
    { ...ask, language: "VI" }, { ...ask, url: "https://example.invalid" },
    { ...ask, messages: [user("Why?"), assistant("Because...")] }, { ...ask, messages: [assistant("Text"), user("Why?")] },
    { ...ask, messages: [...history, user("More?"), assistant("More"), user("Again?")] },
    ...[[], [user(" \n ")], [user("x".repeat(CHAT_USER_LIMIT + 1))],
      [user("Why?"), assistant("x".repeat(CHAT_REPLY_LIMIT + 1)), user("More?")], [user("Why?"), user("Again?"), user("More?")],
      [{ role: "system", content: "Text" }], [{ role: "tool", content: "Text" }],
      [{ role: "user", content: [] }], [{ role: "user", content: "Why?", name: "system" }]]
      .map((messages) => ({ ...ask, messages })),
  ]) {
    assert.throws(() => validate(actionInput, input), QuizError);
  }
});

test("English templates preserve their formats; imported text is not translated", async () => {
  for (const format of ["json", "csv"] as const) {
    const template = readFileSync(`public/quiz-template.${format}`, "utf8");
    const questions = parseImport(format, template);
    assert.equal(questions.length, 2);
    assert.deepEqual(questions.map(({ type }) => type), ["single", "multiple"]);
    assert.deepEqual(questions[1].answers.map(({ correct }) => correct), [true, false, true]);
  }
  assert.throws(() => parseImport("csv", "wrong,headers\n1,2\n"), /CSV files must include/);
  assert.throws(() => validate(actionInput, { action: "topic", name: "" }), /Enter a topic name/);

  // Non-English fixtures expressed as Unicode escapes; text must round-trip verbatim.
  const question = "\u00bfQu\u00e9 significa esto?";
  const note = "Una explicaci\u00f3n.";
  const source = { questions: [{
    topic: "Espa\u00f1ol", level: "B\u00e1sico", type: "single", question,
    answers: [{ text: "S\u00ed", correct: true, note }, { text: "No", correct: false }],
  }] };
  await importQuestions(parseImport("json", JSON.stringify(source)));
  const items: QuizQuestion[] = await body(await post({ action: "play", count: 5 }), 200);
  const item = items.find((entry) => entry.question === question);
  assert.ok(item);
  assert.equal(item.question, question);
  assert.equal(item.topic, source.questions[0].topic);
  assert.deepEqual(item.answers.map(({ text }) => text), ["S\u00ed", "No"]);
  const [result]: Result[] = await body(await post({ action: "grade", submissions: [{ id: item.id, selected: [] }] }), 200);
  assert.equal(result.answers[0].note, note);
  assert.ok(!("chatProof" in result));
});

test("chat uses the grading guard, forwards only the requested thread, and never persists replies", async (t) => {
  const calls: { url: string; init: RequestInit; payload: Record<string, unknown> }[] = [];
  const plainText = "<b>Because this option matches.</b>";
  let reply = plainText;
  let mode: "success" | "timeout" | "http" | "incomplete" = "success";
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    calls.push({ url, init, payload: JSON.parse(String(init.body)) });
    if (mode === "timeout") throw new DOMException("Mock timeout", "TimeoutError");
    if (mode === "http") return new Response("Not available", { status: 503 });
    const text = mode === "incomplete" ? "" : reply;
    return url === "https://api.openai.com/v1/responses"
      ? Response.json({ status: "completed", output: [{ type: "message", content: [{ type: "output_text", text }] }] })
      : Response.json({ choices: [{ finish_reason: "stop", message: { content: text } }] });
  });

  const topic = await createTopic("Mock questions");
  const level = await createLevel(topic.id, "Level 1");
  const answers = [
    { text: "The correct option", correct: true, note: "Private note; do not send this." },
    { text: "The incorrect option", correct: false },
  ];
  const first = await createQuestion(topic.id, level.id, { type: "single", question: "Current question", answers });
  const section = await createSection(topic.id, level.id, { sectionName: "Service basics", percentage: null });
  await setQuestionSection({ topicId: topic.id, levelId: level.id, questionId: first.id, sectionId: section.id, assigned: true });
  const second = await createQuestion(topic.id, level.id, { type: "single", question: "Unrelated question", answers });
  const initial = { ...ask, id: first.id };
  const dashboard = await body(await GET(), 200);
  assert.deepEqual(dashboard.aiProviders, ["openai", "9router"]);
  assert.doesNotMatch(JSON.stringify(dashboard), /mock-openai|mock-router|example\.invalid/u);

  const opened: QuizQuestion = await body(await post({ action: "open", id: first.id }), 200);
  for (const answer of opened.answers) assert.deepEqual(Object.keys(answer).sort(), ["id", "text"]);
  await body(await post({ ...initial, proof: undefined }), 400);
  await body(await post(initial), 403);
  await body(await post({
    action: "grade", chatAccess: true, submissions: [{ id: first.id, selected: [2_147_483_647] }],
  }), 400);
  assert.equal(calls.length, 0);

  async function proofFor(id: number, selected: number[]) {
    const [result]: Result[] = await body(await post({ action: "grade", chatAccess: true, submissions: [{ id, selected }] }), 200);
    assert.ok(result.chatProof);
    assert.match(result.chatProof, /^[a-f0-9]{64}$/u);
    return result.chatProof;
  }

  const proof = await proofFor(first.id, [opened.answers[0].id]);
  const secondProof = await proofFor(second.id, []); // Finishing a round still grades skipped cards.
  const chat = { ...initial, proof };
  await body(await post({ ...chat, id: second.id }), 403);
  await body(await post({ ...chat, proof: `${proof.slice(0, -1)}${proof.endsWith("0") ? 1 : 0}` }), 403);
  assert.equal(calls.length, 0);

  // A deleted SQLite ID can be reused. It must not unlock a replacement question.
  await deleteQuestion(topic.id, second.id);
  const replacement = await createQuestion(topic.id, level.id, { type: "single", question: "Replacement question", answers });
  assert.equal(replacement.id, second.id);
  await body(await post({ ...chat, id: replacement.id, proof: secondProof }), 403);
  assert.equal(calls.length, 0);

  const previous = await body(await post(chat), 200);
  assert.deepEqual(previous, { reply: plainText });
  assert.equal(calls[0].url, "https://api.openai.com/v1/responses");
  assert.deepEqual(calls[0].init.headers, { "Content-Type": "application/json", Authorization: "Bearer mock-openai" });
  assert.equal(calls[0].init.redirect, "error");
  assert.ok(calls[0].init.signal instanceof AbortSignal);
  assert.equal(calls[0].payload.store, false);
  assert.match(String(calls[0].payload.instructions), /natural English.*plain text/u);
  const context = {
    question: "Current question", type: "single", topic: "Mock questions",
    answers: [{ label: "A", text: answers[0].text, correct: true }, { label: "B", text: answers[1].text, correct: false }],
  };
  assert.deepEqual(JSON.parse(String(calls[0].payload.input)), { context, messages: chat.messages });
  const followUp = { ...chat, messages: [...chat.messages, assistant(previous.reply), user("  Can you give an example?  ")] };
  await body(await post(followUp), 200);
  assert.deepEqual(JSON.parse(String(calls[1].payload.input)), { context, messages: followUp.messages });

  const routerChat = { ...chat, provider: "9router", messages: [user("Give me a short hint.")] };
  await body(await post(routerChat), 200);
  assert.equal(calls[2].url, "https://example.invalid/v1/chat/completions");
  assert.deepEqual(calls[2].init.headers, { "Content-Type": "application/json", Authorization: "Bearer mock-router" });
  const upstream = calls[2].payload.messages as { role: string; content: string }[];
  assert.deepEqual(upstream.map(({ role }) => role), ["system", "user"]);
  assert.match(upstream[0].content, /natural English.*plain text/u);
  assert.deepEqual(JSON.parse(upstream[1].content), { context, messages: routerChat.messages });
  const vietnameseChat = { ...chat, language: "vi" };
  await body(await post(vietnameseChat), 200);
  assert.match(String(calls[3].payload.instructions), /natural Vietnamese.*plain text/u);
  assert.deepEqual(JSON.parse(String(calls[3].payload.input)), { context, messages: chat.messages });
  const japaneseChat = { ...routerChat, language: "ja" };
  await body(await post(japaneseChat), 200);
  const japaneseMessages = calls[4].payload.messages as { role: string; content: string }[];
  assert.match(japaneseMessages[0].content, /natural Japanese.*plain text/u);
  assert.deepEqual(JSON.parse(japaneseMessages[1].content), { context, messages: routerChat.messages });
  assert.equal(await getExplanation(first.id, JSON.stringify(["en-v1", "openai", "mock-model"])), undefined);
  assert.equal(await getExplanation(first.id, JSON.stringify(["en-v1", "9router", "mock-model"])), undefined);

  for (const error of ["http", "timeout", "incomplete"] as const) {
    mode = error;
    const failed = await body(await post(followUp), 502);
    assert.match(failed.error, /AI.*try again/iu);
    assert.doesNotMatch(failed.error, /mock-openai|mock-router|Not available/u);
  }
  mode = "success";
  reply = "x".repeat(CHAT_REPLY_LIMIT + 100);
  assert.equal((await body(await post(followUp), 200)).reply.length, CHAT_REPLY_LIMIT);
  assert.deepEqual(JSON.parse(String(calls.at(-1)?.payload.input)).messages, followUp.messages);

  await t.test("explanations include topic, certification, and assigned sections without reusing old cache rows", async () => {
    const old = "Explicaci\u00f3n anterior.";
    await saveExplanation(first.id, "mock-model", old);
    await saveExplanation(first.id, "9router:mock-model", old);
    for (const provider of ["openai", "9router"] as const) {
      const explain = { action: "explain", id: first.id, provider };
      reply = `${provider}: A is correct.`;
      const before = calls.length;
      assert.deepEqual(await body(await post(explain), 200), { explanation: reply });
      assert.deepEqual(await body(await post(explain), 200), { explanation: reply });
      assert.equal(calls.length, before + 1);
      const payload = calls[before].payload;
      const request = provider === "openai" ? { instructions: payload.instructions, input: payload.input }
        : { instructions: (payload.messages as ChatMessage[])[0].content, input: (payload.messages as ChatMessage[])[1].content };
      assert.match(String(request.instructions), /natural English.*First give a short paragraph.*concept, problem, or service.*topic, certification\/level, and assigned sections.*Then give one short line per answer option/u);
      assert.deepEqual(JSON.parse(String(request.input)), { ...context, certifications: [{ name: "Level 1", sections: ["Service basics"] }] });
      assert.equal(await getExplanation(first.id, JSON.stringify(["en-v2-context", provider, "mock-model"])), reply);
    }
    assert.equal(await getExplanation(first.id, "mock-model"), old);
    assert.equal(await getExplanation(first.id, "9router:mock-model"), old);
  });
});
