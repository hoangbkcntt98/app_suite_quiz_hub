import { randomUUID } from "node:crypto";
import { aiSettings, chat, chatExam, explain, explainExam, testSectionPrompt } from "../../../lib/ai";
import { browseExamQuestions, createExam, drawExam, examAttempt, examLibrary, startExam } from "../../../lib/exams";
import { generateQuestionImage, generateQuestionVideo } from "../../../lib/media";
import {
  assignLevel, createLevel, createQuestion, createSection, createTopic, dashboard, deleteLevel, deleteQuestion, updateLevel, updateTopic,
  deleteSection, deleteTopic, grade, importQuestions, listQuestionSections, listSections, openQuestion, play, questionList,
  flagError, rate, review, setQuestionSection, updateSection, createStudySchedule, deleteStudySchedule, listStudySchedules, savePushSubscription,
  saveQuestionComment, updateStudySchedule, listSectionPrompts, saveSectionPrompt,
} from "../../../lib/db";
import { parseImport } from "../../../lib/import";
import { actionInput, QuizError, validate } from "../../../lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const headers = { "Cache-Control": "no-store" };
const MAX_REQUEST_BYTES = 2 * 1024 * 1024;
const ownerCookie = "quiz_hub_exam_owner";
const studyOwnerCookie = "quiz_hub_study_owner";
const commentOwnerCookie = "quiz_hub_comment_owner";

function examOwner(request: Request) {
  return request.headers.get("cookie")?.match(/(?:^|;\s*)quiz_hub_exam_owner=([0-9a-f-]{36})(?:;|$)/u)?.[1] ?? "";
}
function studyOwner(request: Request) {
  return request.headers.get("cookie")?.match(/(?:^|;\s*)quiz_hub_study_owner=([0-9a-f-]{36})(?:;|$)/u)?.[1] ?? "";
}
function commentOwner(request: Request) {
  return request.headers.get("cookie")?.match(/(?:^|;\s*)quiz_hub_comment_owner=([0-9a-f-]{36})(?:;|$)/u)?.[1] ?? "";
}

function json(data: unknown, status = 200) {
  return Response.json(data, { status, headers });
}
function withStudyOwner(response: Response, request: Request, owner: string) {
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  response.headers.append("Set-Cookie", `${studyOwnerCookie}=${owner}; Path=${process.env.NEXT_PUBLIC_QUIZ_HUB_BASE_PATH || "/"}; HttpOnly; SameSite=Strict; Max-Age=31536000${secure}`);
  return response;
}
function withCommentOwner(response: Response, request: Request, owner: string) {
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  response.headers.append("Set-Cookie", `${commentOwnerCookie}=${owner}; Path=${process.env.NEXT_PUBLIC_QUIZ_HUB_BASE_PATH || "/"}; HttpOnly; SameSite=Strict; Max-Age=31536000${secure}`);
  return response;
}

function failure(error: unknown) {
  if (error instanceof QuizError) return json({ error: error.message }, error.status);
  console.error("Quiz Hub:", error);
  return json({ error: "Something went wrong on the server. Please try again." }, 500);
}

async function jsonInput(request: Request): Promise<unknown> {
  if (!/^application\/json(?:\s*;|$)/iu.test(request.headers.get("content-type") ?? "")) {
    throw new QuizError("Requests must use JSON.", 415);
  }
  if (Number(request.headers.get("content-length")) > MAX_REQUEST_BYTES) {
    throw new QuizError("The request is too large.", 413);
  }
  const reader = request.body?.getReader();
  if (!reader) throw new QuizError("The request body is missing.");
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_REQUEST_BYTES) {
        await reader.cancel().catch(() => undefined);
        throw new QuizError("The request is too large.", 413);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  try {
    return JSON.parse(Buffer.concat(chunks, size).toString("utf8"));
  } catch {
    throw new QuizError("The request contains invalid JSON.");
  }
}

export async function GET() {
  try {
    return json(await dashboard(aiSettings()));
  } catch (error) {
    return failure(error);
  }
}

export async function POST(request: Request) {
  try {
    const input = validate(actionInput, await jsonInput(request));
    switch (input.action) {
      case "examLibrary": return json(await examLibrary(examOwner(request)));
      case "listStudySchedules": return json(await listStudySchedules(studyOwner(request)));
      case "createStudySchedule": {
        const owner = studyOwner(request) || randomUUID();
        return withStudyOwner(json(await createStudySchedule(owner, input.schedule), 201), request, owner);
      }
      case "updateStudySchedule": return json(await updateStudySchedule(studyOwner(request), input.id, input.schedule));
      case "deleteStudySchedule": return json(await deleteStudySchedule(studyOwner(request), input.id));
      case "savePushSubscription": {
        const owner = studyOwner(request) || randomUUID();
        return withStudyOwner(json(await savePushSubscription(owner, input.subscription)), request, owner);
      }
      case "drawExam": return json(await drawExam(input.count, input.topicId, input.levelId));
      case "browseExamQuestions": return json(await browseExamQuestions(input));
      case "createExam": return json(await createExam(input.name, input.minutes, input.items), 201);
      case "startExam": {
        const owner = examOwner(request) || randomUUID();
        const response = json(await startExam(input.id, input.mode, owner), 201);
        const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
        response.headers.append("Set-Cookie", `${ownerCookie}=${owner}; Path=${process.env.NEXT_PUBLIC_QUIZ_HUB_BASE_PATH || "/"}; HttpOnly; SameSite=Strict; Max-Age=31536000${secure}`);
        return response;
      }
      case "examAttempt": return json(await examAttempt(input.id, examOwner(request), input.command));
      case "examExplain": return json(await explainExam(input.attemptId, examOwner(request), input.index, input.provider));
      case "examChat": return json(await chatExam(input.attemptId, examOwner(request), input.index, input.provider,
        input.proof, input.messages, input.language));
      case "topic": return json(await createTopic(input.name), 201);
      case "updateTopic": return json(await updateTopic(input.id, input.name));
      case "level": return json(await createLevel(input.topicId, input.name), 201);
      case "updateLevel": return json(await updateLevel(input.topicId, input.id, input.name));
      case "listSections": return json(await listSections(input.topicId, input.levelId));
      case "createSection": return json(await createSection(input.topicId, input.levelId, input), 201);
      case "updateSection": return json(await updateSection(input.topicId, input.levelId, input.id, input));
      case "deleteSection": return json(await deleteSection(input.topicId, input.levelId, input.id));
      case "listSectionPrompts": return json(await listSectionPrompts(input.topicId, input.levelId));
      case "saveSectionPrompt": return json(await saveSectionPrompt(input.topicId, input.levelId, input.sectionId, input.prompt));
      case "testSectionPrompt": return json(await testSectionPrompt(input.prompt));
      case "listQuestionSections": return json(await listQuestionSections(input));
      case "setQuestionSection": return json(await setQuestionSection(input));
      case "create": return json(await createQuestion(input.topicId, input.levelId, input.question), 201);
      case "generateImage": return json(await generateQuestionImage(input.prompt));
      case "generateVideo": return json(await generateQuestionVideo(input.prompt));
      case "deleteTopic": return json(await deleteTopic(input.id));
      case "deleteLevel": return json(await deleteLevel(input.topicId, input.id));
      case "deleteQuestion": return json(await deleteQuestion(input.topicId, input.id));
      case "assignLevel": return json(await assignLevel(input.id, input.levelId));
      case "import": return json(await importQuestions(parseImport(input.format, input.source), input.defaultTopicId, input.defaultLevelId), 201);
      case "list": return json(await questionList(input));
      case "play": {
        const owner = commentOwner(request) || randomUUID();
        return withCommentOwner(json(await play(input, owner)), request, owner);
      }
      case "open": {
        const owner = commentOwner(request) || randomUUID();
        return withCommentOwner(json(await openQuestion(input.id, owner)), request, owner);
      }
      case "comment": {
        const owner = commentOwner(request) || randomUUID();
        return withCommentOwner(json(await saveQuestionComment(owner, input.id, input.comment)), request, owner);
      }
      case "grade": return json(await grade(input.submissions, input.chatAccess));
      case "review": return json(await review(input.id, input.reviewed));
      case "flagError": return json(await flagError(input.id, input.errorFlagged));
      case "rate": return json(await rate(input.id, input.difficulty));
      case "explain": return json(await explain(input.id, input.provider));
      case "chat": return json(await chat(input.id, input.provider, input.proof, input.messages, input.language));
    }
  } catch (error) {
    return failure(error);
  }
}
