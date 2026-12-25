import assert from "node:assert/strict";
import { test } from "node:test";
import { createLevel, createQuestion, createTopic, openQuestion } from "../lib/db";
import { generateQuestionImage, generateQuestionVideo } from "../lib/media";
import { persistQuestionMedia } from "../lib/object-storage";
import { actionInput, QuizError, validate } from "../lib/validation";

process.env.DATABASE_URL = "";
process.env.QUIZ_HUB_DB_PATH = ":memory:";
process.env.NINE_ROUTER_API_BASE = "https://media.example/v1";
process.env.NINE_ROUTER_API_KEY = "media-key";
process.env.QUIZ_HUB_IMAGE_MODEL = "muse-image";
process.env.QUIZ_HUB_VIDEO_MODEL = "muse-video";
process.env.QUIZ_HUB_IMAGE_API_BASE = "https://images.example/v1";
process.env.QUIZ_HUB_IMAGE_API_KEY = "image-key";
process.env.QUIZ_HUB_VIDEO_API_BASE = "https://videos.example/v1";
process.env.QUIZ_HUB_VIDEO_API_KEY = "video-key";
process.env.QUIZ_HUB_OCI_MEDIA_WRITE_PAR_URL = "";
process.env.QUIZ_HUB_OCI_MEDIA_PUBLIC_BASE_URL = "";

test("question media generation uses the configured API and prompts persist with the question", async (t) => {
  const calls: { url: string; init: RequestInit }[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit = {}) => {
    calls.push({ url, init });
    if (url === "https://images.example/v1/images/generations") {
      return Response.json({ data: [{ url: "https://cdn.example/generated.png" }] });
    }
    if (url === "https://cdn.example/generated.png") {
      return new Response(new Uint8Array([137, 80, 78, 71]), { headers: { "Content-Type": "image/png" } });
    }
    if (url === "https://videos.example/v1/videos") return Response.json({ id: "video-1" });
    if (url === "https://videos.example/v1/videos/video-1") {
      return Response.json({ status: "succeeded", url: "https://cdn.example/generated.mp4" });
    }
    throw new Error(`Unexpected URL: ${url}`);
  });

  const image = await generateQuestionImage("  A helpful robot  ");
  const video = await generateQuestionVideo("  A helpful robot waving  ");
  assert.equal(image.image, "data:image/png;base64,iVBORw==");
  assert.equal(video.videoUrl, "https://cdn.example/generated.mp4");
  assert.deepEqual(JSON.parse(String(calls[0].init.body)), { model: "muse-image", prompt: "  A helpful robot  " });
  assert.deepEqual(calls[0].init.headers, { "Content-Type": "application/json", Authorization: "Bearer image-key" });
  assert.deepEqual(JSON.parse(String(calls[2].init.body)), { model: "muse-video", prompt: "  A helpful robot waving  ", duration: 5 });
  assert.deepEqual(calls[3].init.headers, { Authorization: "Bearer video-key" });

  const topic = await createTopic("Media");
  const level = await createLevel(topic.id, "Level");
  const { id } = await createQuestion(topic.id, level.id, {
    type: "single", question: "What is shown?", image: image.image, imagePrompt: "A helpful robot",
    videoPrompt: "A helpful robot waving", videoUrl: video.videoUrl,
    answers: [{ text: "A robot", correct: true }, { text: "A cat", correct: false }],
  });
  const saved = await openQuestion(id);
  assert.equal(saved.image, image.image);
  assert.equal(saved.imagePrompt, "A helpful robot");
  assert.equal(saved.videoPrompt, "A helpful robot waving");
  assert.equal(saved.videoUrl, video.videoUrl);
});

test("media actions validate prompts and video URLs", () => {
  assert.deepEqual(validate(actionInput, { action: "generateImage", prompt: "  A chart  " }), { action: "generateImage", prompt: "A chart" });
  assert.deepEqual(validate(actionInput, { action: "generateVideo", prompt: "  A chart moving  " }), { action: "generateVideo", prompt: "A chart moving" });
  for (const input of [
    { action: "generateImage", prompt: "" }, { action: "generateVideo", prompt: "x".repeat(4001) },
    { action: "generateImage", prompt: 12 },
  ]) {
    assert.throws(() => validate(actionInput, input), QuizError);
  }
  assert.throws(() => validate(actionInput, {
    action: "create", topicId: 1, levelId: 1, question: {
      type: "single", question: "Q", videoUrl: "not-a-url",
      answers: [{ text: "Yes", correct: true }, { text: "No", correct: false }],
    },
  }), QuizError);
});

test("question media uploads to OCI PAR storage when configured", async (t) => {
  process.env.QUIZ_HUB_OCI_MEDIA_WRITE_PAR_URL = "https://object.example/p/write/n/ns/b/media/o/";
  process.env.QUIZ_HUB_OCI_MEDIA_PUBLIC_BASE_URL = "https://cdn.example/media/";
  process.env.QUIZ_HUB_OCI_MEDIA_PREFIX = "quiz-hub";
  const calls: { url: string; init: RequestInit }[] = [];
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input);
    calls.push({ url, init });
    if (url === "https://provider.example/video.mp4") {
      return new Response(new Uint8Array([0, 0, 0, 24]), { headers: { "Content-Type": "video/mp4" } });
    }
    if (url.startsWith("https://object.example/p/write/n/ns/b/media/o/quiz-hub/")) return new Response(null, { status: 201 });
    throw new Error(`Unexpected URL: ${url}`);
  });

  try {
    const result = await persistQuestionMedia({
      type: "single", question: "Question", image: "data:image/png;base64,iVBORw==",
      videoUrl: "https://provider.example/video.mp4",
      answers: [{ text: "Yes", correct: true }, { text: "No", correct: false }],
    });
    assert.match(result.image ?? "", /^https:\/\/cdn\.example\/media\/quiz-hub\/images\/.+\.png$/u);
    assert.match(result.videoUrl ?? "", /^https:\/\/cdn\.example\/media\/quiz-hub\/videos\/.+\.mp4$/u);
    assert.equal(calls.filter((call) => call.init.method === "PUT").length, 2);
    assert.deepEqual(calls[0].init.headers, { "Content-Type": "image/png", "Content-Length": "4" });
  } finally {
    process.env.QUIZ_HUB_OCI_MEDIA_WRITE_PAR_URL = "";
    process.env.QUIZ_HUB_OCI_MEDIA_PUBLIC_BASE_URL = "";
  }
});

test("OCI media storage supports the bucket root when no prefix is set", async (t) => {
  process.env.QUIZ_HUB_OCI_MEDIA_WRITE_PAR_URL = "https://object.example/p/write/n/ns/b/media/o/";
  process.env.QUIZ_HUB_OCI_MEDIA_PUBLIC_BASE_URL = "https://cdn.example/media/";
  process.env.QUIZ_HUB_OCI_MEDIA_PREFIX = "";
  const calls: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    const url = String(input);
    calls.push(url);
    return new Response(null, { status: 201 });
  });

  try {
    const result = await persistQuestionMedia({
      type: "single", question: "Question", image: "data:image/png;base64,iVBORw==",
      answers: [{ text: "Yes", correct: true }, { text: "No", correct: false }],
    });
    assert.match(result.image ?? "", /^https:\/\/cdn\.example\/media\/images\/.+\.png$/u);
    assert.match(calls[0], /^https:\/\/object\.example\/p\/write\/n\/ns\/b\/media\/o\/images\/.+\.png$/u);
  } finally {
    process.env.QUIZ_HUB_OCI_MEDIA_WRITE_PAR_URL = "";
    process.env.QUIZ_HUB_OCI_MEDIA_PUBLIC_BASE_URL = "";
  }
});
