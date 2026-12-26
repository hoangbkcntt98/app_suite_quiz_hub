import { Buffer } from "node:buffer";
import { z } from "zod";
import { storeGeneratedVideo } from "./object-storage";
import { MAX_QUESTION_IMAGE_BYTES } from "./types";
import { QuizError } from "./validation";

type MediaConfig = { base: URL; key?: string; model: string };
type MediaKind = "image" | "video";

const acceptedImageTypes = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);
const imageResponse = z.object({
  data: z.array(z.object({ url: z.string().url().optional(), b64_json: z.string().optional() })).min(1),
});
const videoStartResponse = z.object({ id: z.string().min(1) });
const videoStatusResponse = z.object({
  status: z.string(),
  url: z.string().url().optional(),
  video_url: z.string().url().optional(),
  output: z.unknown().optional(),
  data: z.array(z.object({ url: z.string().url().optional() })).optional(),
});

let activeRequests = 0;

function mediaConfig(kind: MediaKind): MediaConfig {
  const isImage = kind === "image";
  const base = (isImage ? process.env.QUIZ_HUB_IMAGE_API_BASE : process.env.QUIZ_HUB_VIDEO_API_BASE)?.trim()
    || process.env.NINE_ROUTER_API_BASE?.trim();
  const model = (isImage ? process.env.QUIZ_HUB_IMAGE_MODEL : process.env.QUIZ_HUB_VIDEO_MODEL)?.trim();
  const key = (isImage ? process.env.QUIZ_HUB_IMAGE_API_KEY : process.env.QUIZ_HUB_VIDEO_API_KEY)?.trim()
    || process.env.NINE_ROUTER_API_KEY?.trim()
    || undefined;
  if (!base || !model) {
    throw new QuizError(`${kind === "image" ? "Image" : "Video"} generation is not configured on the server.`, 503);
  }
  try {
    const url = new URL(base);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw new Error();
    return { base: url, model, key };
  } catch {
    throw new QuizError("The media API base URL is invalid.", 503);
  }
}

function endpoint(base: URL, path: string) {
  const url = new URL(base.toString());
  url.pathname = `${url.pathname.replace(/\/+$/u, "")}/${path}`;
  return url.toString();
}

function headers(key?: string) {
  return { "Content-Type": "application/json", ...(key ? { Authorization: `Bearer ${key}` } : {}) };
}

async function providerFetch(url: string, init: RequestInit, timeout = 30_000) {
  try {
    return await fetch(url, { ...init, redirect: "error", cache: "no-store", signal: AbortSignal.timeout(timeout) });
  } catch {
    throw new QuizError("Could not connect to the media provider. Please try again.", 502);
  }
}

async function readLimited(response: Response, maxBytes: number) {
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) throw new QuizError("The generated image is larger than 1 MB.", 502);
  const reader = response.body?.getReader();
  if (!reader) throw new QuizError("The media provider returned an empty image.", 502);
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new QuizError("The generated image is larger than 1 MB.", 502);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, size);
}

function imageDataUrl(mime: string, bytes: Uint8Array) {
  if (!acceptedImageTypes.has(mime)) throw new QuizError("The media provider returned an unsupported image format.", 502);
  return `data:${mime};base64,${Buffer.from(bytes).toString("base64")}`;
}

async function downloadImage(url: string) {
  let source: URL;
  try {
    source = new URL(url);
  } catch {
    throw new QuizError("The media provider returned an invalid image URL.", 502);
  }
  if (!["http:", "https:"].includes(source.protocol)) throw new QuizError("The media provider returned an invalid image URL.", 502);
  const response = await providerFetch(source.toString(), { method: "GET" });
  if (!response.ok) throw new QuizError("Could not download the generated image. Please try again.", 502);
  const mime = response.headers.get("content-type")?.split(";", 1)[0]?.toLowerCase() ?? "";
  return imageDataUrl(mime, await readLimited(response, MAX_QUESTION_IMAGE_BYTES));
}

function imageFromBase64(value: string) {
  if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/u.test(value)) {
    throw new QuizError("The media provider returned an invalid image.", 502);
  }
  const bytes = Buffer.from(value, "base64");
  if (!bytes.length || bytes.length > MAX_QUESTION_IMAGE_BYTES) throw new QuizError("The generated image is larger than 1 MB.", 502);
  return imageDataUrl("image/png", bytes);
}

async function withMediaSlot<T>(run: () => Promise<T>) {
  if (activeRequests >= 1) throw new QuizError("Media generation is already in progress. Please try again shortly.", 429);
  activeRequests += 1;
  try {
    return await run();
  } finally {
    activeRequests -= 1;
  }
}

export function generateQuestionImage(prompt: string) {
  return withMediaSlot(async () => {
    const settings = mediaConfig("image");
    const response = await providerFetch(endpoint(settings.base, "images/generations"), {
      method: "POST", headers: headers(settings.key), body: JSON.stringify({ model: settings.model, prompt }),
    }, 120_000);
    if (!response.ok) {
      console.warn("Quiz Hub: image provider returned", response.status);
      throw new QuizError("The image provider could not generate an image. Try again or check the server configuration.", 502);
    }
    const result = imageResponse.safeParse(await response.json().catch(() => null));
    const image = result.data?.data[0];
    if (!image) throw new QuizError("The image provider did not return an image. Please try again.", 502);
    // Keep the preview inline until the question has an ID for its storage key.
    if (image.b64_json) return { image: imageFromBase64(image.b64_json) };
    if (image.url) return { image: await downloadImage(image.url) };
    throw new QuizError("The image provider did not return an image. Please try again.", 502);
  });
}

function videoUrl(result: z.infer<typeof videoStatusResponse>) {
  const output = result.output;
  const outputUrl = typeof output === "string" ? output
    : output && typeof output === "object" && "url" in output && typeof output.url === "string" ? output.url
      : undefined;
  const url = result.url ?? result.video_url ?? outputUrl ?? result.data?.[0]?.url;
  if (!url) return;
  try {
    const parsed = new URL(url);
    return ["http:", "https:"].includes(parsed.protocol) ? parsed.toString() : undefined;
  } catch {
    return;
  }
}

function wait(milliseconds: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, milliseconds));
}

export function generateQuestionVideo(prompt: string) {
  return withMediaSlot(async () => {
    const settings = mediaConfig("video");
    const created = await providerFetch(endpoint(settings.base, "videos"), {
      method: "POST", headers: headers(settings.key), body: JSON.stringify({ model: settings.model, prompt, duration: 5 }),
    });
    if (!created.ok) {
      console.warn("Quiz Hub: video provider returned", created.status);
      throw new QuizError("The video provider could not start generation. Try again or check the server configuration.", 502);
    }
    const task = videoStartResponse.safeParse(await created.json().catch(() => null));
    if (!task.data) throw new QuizError("The video provider did not return a task ID. Please try again.", 502);
    const statusUrl = endpoint(settings.base, `videos/${encodeURIComponent(task.data.id)}`);
    for (let attempt = 0; attempt < 24; attempt += 1) {
      if (attempt) await wait(5_000);
      const status = await providerFetch(statusUrl, { method: "GET", headers: keyHeaders(settings.key) });
      if (!status.ok) throw new QuizError("Could not check the video status. Please try again.", 502);
      const result = videoStatusResponse.safeParse(await status.json().catch(() => null));
      if (!result.data) throw new QuizError("The video provider returned an invalid status. Please try again.", 502);
      if (result.data.status === "failed") throw new QuizError("The video provider could not generate a video. Please try a different prompt.", 502);
      if (result.data.status === "succeeded") {
        const url = videoUrl(result.data);
        if (!url) throw new QuizError("The video provider did not return a video URL. Please try again.", 502);
        return { videoUrl: await storeGeneratedVideo(url) };
      }
    }
    throw new QuizError("Video generation is taking too long. Please try again.", 504);
  });
}

function keyHeaders(key?: string): Record<string, string> {
  return key ? { Authorization: `Bearer ${key}` } : {};
}
