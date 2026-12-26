import { z } from "zod";
import { MAX_EXAM_MINUTES, MAX_EXAM_QUESTIONS, MAX_POINT_UNITS } from "./exam-types";
import {
  AI_PROVIDERS, CHAT_LANGUAGES, CHAT_HISTORY_TURNS, CHAT_REPLY_LIMIT, CHAT_USER_LIMIT, DIFFICULTIES,
  GRADE_BATCH_SIZE, MAX_ANSWERS, MAX_COMMENT_LENGTH, MAX_MEDIA_PROMPT_LENGTH, MAX_QUESTION_IMAGE_BYTES, MAX_REVIEW_QUESTIONS,
  MAX_SECTION_PROMPT_LENGTH, PLAY_COUNTS, STUDY_FREQUENCIES,
} from "./types";

export class QuizError extends Error {
  constructor(message: string, public readonly status = 400) {
    super(message);
  }
}

export const topicName = z.string().trim().min(1, "Enter a topic name.").max(80, "The topic name must be 80 characters or fewer.");
const levelName = z.string().trim().min(1, "Enter a level or certification name.").max(80, "The level or certification name must be 80 characters or fewer.");
const id = z.number().int().positive().max(2_147_483_647);
const sectionFields = {
  sectionName: z.string().trim().min(1, "Enter a section name."),
  percentage: z.number("Enter a percentage from 0 to 100.").min(0, "Enter a percentage from 0 to 100.")
    .max(100, "Enter a percentage from 0 to 100.").nullable().default(null),
};
const sectionParent = { topicId: id, levelId: id };
const sectionPrompt = z.string().trim().max(MAX_SECTION_PROMPT_LENGTH,
  `Prompts must be ${MAX_SECTION_PROMPT_LENGTH.toLocaleString("en-US")} characters or fewer.`);
const confirmed = z.literal(true, "Confirm the deletion before continuing.");
const difficulty = z.enum(DIFFICULTIES);
const studyScheduleInput = z.object({
  topicId: id, frequency: z.enum(STUDY_FREQUENCIES), weekday: z.number().int().min(0).max(6).nullable(),
  hour: z.number().int().min(0).max(23), minute: z.number().int().min(0).max(59),
  region: z.string().trim().min(1).max(80), notificationsEnabled: z.boolean(), enabled: z.boolean(),
}).superRefine(({ frequency, weekday }, ctx) => {
  if ((frequency === "weekly") !== (weekday !== null)) {
    ctx.addIssue({ code: "custom", path: ["weekday"], message: "Choose a weekday only for a weekly reminder." });
  }
});
const answerInput = z.object({
  text: z.string().trim().min(1, "Enter an answer.").max(1000, "Each answer must be 1,000 characters or fewer."),
  correct: z.boolean(),
  note: z.string().trim().max(2000, "Notes must be 2,000 characters or fewer.").optional(),
});
const dataQuestionImage = z.string()
  .regex(/^data:image\/(?:png|jpeg|gif|webp);base64,[A-Za-z0-9+/]*={0,2}$/u, "Use a PNG, JPEG, GIF, or WebP image.")
  .refine((value) => {
    const encoded = value.slice(value.indexOf(",") + 1);
    const padding = encoded.endsWith("==") ? 2 : encoded.endsWith("=") ? 1 : 0;
    return encoded.length * 3 / 4 - padding <= MAX_QUESTION_IMAGE_BYTES;
  }, `Images must be ${MAX_QUESTION_IMAGE_BYTES / (1024 * 1024)} MB or smaller.`);
const questionImage = z.union([
  dataQuestionImage,
  z.string().url("Image URL is invalid.").max(8000, "Image URL is too long."),
]);
const mediaPrompt = z.string().trim().max(MAX_MEDIA_PROMPT_LENGTH,
  `Prompts must be ${MAX_MEDIA_PROMPT_LENGTH.toLocaleString("en-US")} characters or fewer.`);

export const questionInput = z.object({
  question: z.string().trim().min(1, "Enter a question.").max(2000, "The question must be 2,000 characters or fewer."),
  mainQuestion: z.string().trim().max(20000, "Main question must be 20,000 characters or fewer.").optional(),
  image: questionImage.optional(),
  imagePrompt: mediaPrompt.optional(),
  videoPrompt: mediaPrompt.optional(),
  videoUrl: z.string().url("Video URL is invalid.").max(8000, "Video URL is too long.").optional(),
  type: z.enum(["single", "multiple"]),
  answers: z.array(answerInput).min(2, "Add at least two answer options.").max(MAX_ANSWERS, "Add no more than ten answer options."),
}).superRefine(({ type, answers }, ctx) => {
  const correct = answers.filter((answer) => answer.correct).length;
  if ((type === "single" && correct !== 1) || (type === "multiple" && correct < 2)) {
    ctx.addIssue({
      code: "custom", path: ["answers"],
      message: type === "single" ? "Mark exactly one answer as correct." : "Mark at least two answers as correct.",
    });
  }
  if (new Set(answers.map(({ text }) => text.normalize("NFC").toLocaleLowerCase("vi"))).size !== answers.length) {
    ctx.addIssue({ code: "custom", path: ["answers"], message: "Answer options must be unique." });
  }
});

export const importRow = questionInput.safeExtend({ topic: topicName.optional(), level: levelName.optional() });
const submission = z.object({ id, selected: z.array(id).max(MAX_ANSWERS) });
const chatMessage = (max: number) => z.string()
  .max(max, `Messages must be ${max.toLocaleString("en-US")} characters or fewer.`)
  .refine((text) => text.trim().length > 0, "Enter a message.");
const chatMessages = z.array(z.discriminatedUnion("role", [
  z.strictObject({ role: z.literal("user"), content: chatMessage(CHAT_USER_LIMIT) }),
  z.strictObject({ role: z.literal("assistant"), content: chatMessage(CHAT_REPLY_LIMIT) }),
])).min(1, "Enter a message.").max(CHAT_HISTORY_TURNS * 2 + 1, "Too many messages in the chat history.")
  .refine((messages) => messages.length % 2 === 1
    && messages.every(({ role }, index) => role === (index % 2 === 0 ? "user" : "assistant")), {
    message: "Chat messages must alternate between you and the AI and end with your message.",
  });

export const actionInput = z.discriminatedUnion("action", [
  z.object({ action: z.literal("examLibrary") }),
  z.object({ action: z.literal("listStudySchedules") }),
  z.object({ action: z.literal("createStudySchedule"), schedule: studyScheduleInput }),
  z.object({ action: z.literal("updateStudySchedule"), id, schedule: studyScheduleInput }),
  z.object({ action: z.literal("deleteStudySchedule"), id }),
  z.object({ action: z.literal("savePushSubscription"), subscription: z.object({
    endpoint: z.string().url().max(2000), keys: z.object({ p256dh: z.string().min(1).max(1000), auth: z.string().min(1).max(1000) }),
  }) }),
  z.object({ action: z.literal("drawExam"), topicId: id.optional(), levelId: id.optional(),
    count: z.number().int().min(1).max(MAX_EXAM_QUESTIONS) }),
  z.object({ action: z.literal("browseExamQuestions"), topicId: id.optional(), levelId: id.optional(), sectionId: id.optional(),
    search: z.string().trim().max(200).optional(), limit: z.number().int().min(1).max(MAX_EXAM_QUESTIONS).default(MAX_EXAM_QUESTIONS) })
    .refine(({ sectionId, topicId, levelId }) => !sectionId || (topicId && levelId), {
    message: "Choose a topic and certification before filtering by session.",
  }),
  z.object({ action: z.literal("createExam"), name: z.string().trim().min(1).max(120),
    minutes: z.number().int().positive().max(MAX_EXAM_MINUTES).nullable(),
    items: z.array(z.object({ id, section: z.string().trim().max(160), units: z.number().int().min(0).max(MAX_POINT_UNITS) }))
      .min(1).max(MAX_EXAM_QUESTIONS).refine((items) => new Set(items.map((item) => item.id)).size === items.length,
        "Each question can appear only once.") }),
  z.object({ action: z.literal("startExam"), id, mode: z.enum(["test", "practice"]) }),
  z.object({ action: z.literal("examAttempt"), id, command: z.discriminatedUnion("kind", [
    z.object({ kind: z.enum(["open", "pause", "resume", "finish"]) }),
    z.object({ kind: z.literal("go"), index: z.number().int().nonnegative() }),
    z.object({ kind: z.literal("answer"), index: z.number().int().nonnegative(), selected: z.array(id).max(MAX_ANSWERS) }),
    z.object({ kind: z.literal("flag"), index: z.number().int().nonnegative(), flagged: z.boolean() }),
  ]) }),
  z.object({ action: z.literal("examExplain"), attemptId: id, index: z.number().int().nonnegative(),
    provider: z.enum(AI_PROVIDERS).optional() }),
  z.strictObject({
    action: z.literal("examChat"), attemptId: id, index: z.number().int().nonnegative(), provider: z.enum(AI_PROVIDERS),
    language: z.enum(CHAT_LANGUAGES).optional(),
    proof: z.string().length(64, "The grading proof is invalid.").regex(/^[a-f0-9]+$/u, "The grading proof is invalid."),
    messages: chatMessages,
  }),
  z.object({ action: z.literal("topic"), name: topicName }),
  z.object({ action: z.literal("updateTopic"), id, name: topicName }),
  z.object({ action: z.literal("level"), topicId: id, name: levelName }),
  z.object({ action: z.literal("updateLevel"), topicId: id, id, name: levelName }),
  z.object({ action: z.literal("listSections"), ...sectionParent }),
  z.object({ action: z.literal("createSection"), ...sectionParent, ...sectionFields }),
  z.object({ action: z.literal("updateSection"), ...sectionParent, id, ...sectionFields }),
  z.object({ action: z.literal("deleteSection"), ...sectionParent, id, confirmed }),
  z.object({ action: z.literal("listSectionPrompts"), ...sectionParent }),
  z.object({ action: z.literal("saveSectionPrompt"), ...sectionParent, sectionId: id, prompt: sectionPrompt }),
  z.strictObject({ action: z.literal("testSectionPrompt"), prompt: sectionPrompt.min(1, "Enter a prompt to test.") }),
  z.object({ action: z.literal("listQuestionSections"), ...sectionParent, questionId: id }),
  z.object({ action: z.literal("setQuestionSection"), ...sectionParent, questionId: id, sectionId: id, assigned: z.boolean() }),
  z.object({ action: z.literal("create"), topicId: id, levelId: id, question: questionInput }),
  z.object({ action: z.literal("generateImage"), prompt: mediaPrompt.min(1, "Enter an image prompt.") }),
  z.object({ action: z.literal("generateVideo"), prompt: mediaPrompt.min(1, "Enter a video prompt.") }),
  z.object({ action: z.literal("deleteTopic"), id, confirmed }),
  z.object({ action: z.literal("deleteLevel"), topicId: id, id, confirmed }),
  z.object({ action: z.literal("deleteQuestion"), topicId: id, id, confirmed }),
  z.object({ action: z.literal("assignLevel"), id, levelId: id }),
  z.object({
    action: z.literal("import"), format: z.enum(["json", "csv"]), source: z.string(),
    defaultTopicId: id.optional(), defaultLevelId: id.optional(),
  }),
  z.object({
    action: z.literal("list"), topicId: id.optional(), levelId: id.nullable().optional(), reviewOnly: z.boolean().optional(),
    difficulty: difficulty.optional(), search: z.string().trim().max(200).optional(),
    offset: z.number().int().nonnegative().max(1_000_000),
  }),
  z.object({
    action: z.literal("play"), topicId: id.optional(), levelId: id.nullable().optional(), sectionId: id.optional(),
    count: z.union([z.number().int().min(1).max(Math.max(...PLAY_COUNTS)), z.literal("unlimited")]),
    reviewOnly: z.boolean().optional(), difficulty: difficulty.optional(),
  }).refine(({ reviewOnly, count }) => !reviewOnly || (typeof count === "number" && count <= MAX_REVIEW_QUESTIONS), {
    path: ["count"], message: `A review round can include up to ${MAX_REVIEW_QUESTIONS} questions.`,
  }),
  z.object({ action: z.literal("open"), id }),
  z.object({
    action: z.literal("comment"), id,
    comment: z.string().trim().max(MAX_COMMENT_LENGTH, `Comments must be ${MAX_COMMENT_LENGTH.toLocaleString("en-US")} characters or fewer.`),
  }),
  z.object({ action: z.literal("grade"), submissions: z.array(submission).min(1).max(GRADE_BATCH_SIZE),
    chatAccess: z.literal(true).optional() }),
  z.object({ action: z.literal("review"), id, reviewed: z.boolean() }),
  z.object({ action: z.literal("flagError"), id, errorFlagged: z.boolean() }),
  z.object({ action: z.literal("rate"), id, difficulty }),
  z.object({ action: z.literal("explain"), id, provider: z.enum(AI_PROVIDERS).optional() }),
  z.strictObject({
    action: z.literal("chat"), id, provider: z.enum(AI_PROVIDERS),
    language: z.enum(CHAT_LANGUAGES).optional(),
    proof: z.string().length(64, "The grading proof is invalid.")
      .regex(/^[a-f0-9]+$/u, "The grading proof is invalid."),
    messages: chatMessages,
  }),
]);

export type Action = z.infer<typeof actionInput>;

export function validate<T>(schema: z.ZodType<T>, data: unknown): T {
  const result = schema.safeParse(data);
  if (!result.success) {
    const issue = result.error.issues[0];
    throw new QuizError(`${issue.path.length ? `${issue.path.join(".")}: ` : ""}${issue.message}`);
  }
  return result.data;
}
