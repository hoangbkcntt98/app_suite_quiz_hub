import { Buffer } from "node:buffer";
import { randomUUID } from "node:crypto";
import type { QuestionInput } from "./types";
import { MAX_QUESTION_IMAGE_BYTES } from "./types";
import { QuizError } from "./validation";

type ObjectStorage = { writeBase: URL; publicBase: URL; prefix: string };

const imageDataUrl = /^data:(image\/(?:png|jpeg|gif|webp));base64,([A-Za-z0-9+/]*={0,2})$/u;
const imageExtensions: Record<string, string> = {
  "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp",
};
const videoExtensions: Record<string, string> = {
  "video/mp4": "mp4", "video/webm": "webm", "video/quicktime": "mov",
};
const MAX_VIDEO_BYTES = 100 * 1024 * 1024;

function objectStorage(): ObjectStorage | null {
  const write = (process.env.QUIZ_HUB_OCI_MEDIA_WRITE_PAR_URL ?? process.env.QUIZ_HUB_OCI_PAR_URL)?.trim();
  if (!write) return null;
  const publicUrl = process.env.QUIZ_HUB_OCI_MEDIA_PUBLIC_BASE_URL?.trim() || write;
  const prefix = (process.env.QUIZ_HUB_OCI_MEDIA_PREFIX?.trim() || "").replace(/^\/+|\/+$/gu, "");
  if (prefix && prefix.split("/").some((part) => !part || part === "." || part === "..")) {
    throw new QuizError("The OCI media prefix is invalid.", 503);
  }
  try {
    const writeBase = new URL(write);
    const publicBase = new URL(publicUrl);
    for (const url of [writeBase, publicBase]) {
      if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.hash) throw new Error();
    }
    return { writeBase, publicBase, prefix };
  } catch {
    throw new QuizError("The OCI media URL is invalid.", 503);
  }
}

function objectUrl(base: URL, key: string) {
  const url = new URL(base);
  const path = url.pathname.endsWith("/") ? url.pathname : `${url.pathname}/`;
  url.pathname = `${path}${key.split("/").map(encodeURIComponent).join("/")}`;
  return url.toString();
}

function isStoredObject(url: string, settings: ObjectStorage) {
  try {
    const candidate = new URL(url);
    const keyPath = settings.prefix ? `${settings.prefix}/` : "";
    return [settings.writeBase, settings.publicBase].some((base) => {
      const root = base.pathname.endsWith("/") ? base.pathname : `${base.pathname}/`;
      return candidate.origin === base.origin && candidate.pathname.startsWith(`${root}${keyPath}`);
    });
  } catch {
    return false;
  }
}

async function readLimited(response: Response, maxBytes: number) {
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) throw new QuizError("The generated video is larger than 100 MB.", 502);
  const reader = response.body?.getReader();
  if (!reader) throw new QuizError("The media provider returned an empty file.", 502);
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new QuizError("The generated video is larger than 100 MB.", 502);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, size);
}

async function upload(settings: ObjectStorage, type: "images" | "videos", bytes: Uint8Array, contentType: string, extension: string,
  name: string = randomUUID()) {
  const key = `${settings.prefix ? `${settings.prefix}/` : ""}${type}/${name}.${extension}`;
  const url = objectUrl(settings.writeBase, key);
  let response: Response;
  try {
    response = await fetch(url, {
      method: "PUT",
      headers: { "Content-Type": contentType, "Content-Length": String(bytes.byteLength) },
      body: Buffer.from(bytes),
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(60_000),
    });
  } catch {
    throw new QuizError("Could not upload media to OCI Object Storage. Please try again.", 502);
  }
  if (!response.ok) {
    console.warn("Quiz Hub: OCI media upload returned", response.status);
    throw new QuizError("OCI Object Storage rejected the media upload. Check the PAR URL and permissions.", 502);
  }
  return objectUrl(settings.publicBase, key);
}

export async function storeGeneratedImage(image: string, questionId: number) {
  const settings = objectStorage();
  if (!settings) return image;
  const match = imageDataUrl.exec(image);
  if (!match) throw new QuizError("The generated image is invalid.", 502);
  const bytes = Buffer.from(match[2], "base64");
  if (!bytes.length || bytes.length > MAX_QUESTION_IMAGE_BYTES) throw new QuizError("The generated image is larger than 1 MB.", 502);
  return upload(settings, "images", bytes, match[1], imageExtensions[match[1]], `question-${questionId}`);
}

function videoExtension(contentType: string, source: URL) {
  if (videoExtensions[contentType]) return videoExtensions[contentType];
  const match = /\.([a-z0-9]{2,5})$/iu.exec(source.pathname);
  if (match && ["mp4", "webm", "mov"].includes(match[1].toLowerCase())) return match[1].toLowerCase();
  return "mp4";
}

export async function storeGeneratedVideo(videoUrl: string) {
  const settings = objectStorage();
  if (!settings || isStoredObject(videoUrl, settings)) return videoUrl;
  let source: URL;
  try {
    source = new URL(videoUrl);
    if (!["http:", "https:"].includes(source.protocol)) throw new Error();
  } catch {
    throw new QuizError("The media provider returned an invalid video URL.", 502);
  }
  let response: Response;
  try {
    response = await fetch(source, {
      method: "GET", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(120_000),
    });
  } catch {
    throw new QuizError("Could not download the generated video. Please try again.", 502);
  }
  if (!response.ok) throw new QuizError("Could not download the generated video. Please try again.", 502);
  const contentType = response.headers.get("content-type")?.split(";", 1)[0]?.toLowerCase() || "video/mp4";
  return upload(settings, "videos", await readLimited(response, MAX_VIDEO_BYTES), contentType, videoExtension(contentType, source));
}

export async function persistQuestionMedia(input: QuestionInput, questionId: number): Promise<QuestionInput> {
  const image = input.image?.startsWith("data:image/") ? await storeGeneratedImage(input.image, questionId) : input.image;
  const videoUrl = input.videoUrl ? await storeGeneratedVideo(input.videoUrl) : input.videoUrl;
  return { ...input, image, videoUrl };
}
