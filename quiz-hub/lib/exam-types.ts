import type { QuestionType } from "./types";

export const MAX_EXAM_QUESTIONS = 100;
export const MAX_EXAM_MINUTES = 7 * 24 * 60;
export const MAX_POINT_UNITS = 100_000; // Hundredths of a point.

export type ExamDraftQuestion = { id: number; question: string; sections: string[]; topic?: string; level?: string | null };
export type ExamItemInput = { id: number; section: string; units: number };
export type ExamMode = "test" | "practice";
export type AttemptStatus = "running" | "paused" | "finished";
export type ExamInfo = { id: number; name: string; minutes: number | null; count: number; totalUnits: number };
export type AttemptInfo = { id: number; name: string; mode: ExamMode; status: AttemptStatus };
export type ExamLibrary = { exams: ExamInfo[]; attempts: AttemptInfo[] };
export type ExamAnswer = { id: number; text: string; correct?: boolean; note?: string | null };
export type ExamCard = {
  index: number; topic: string; section: string; question: string; mainQuestion: string | null; image: string | null; videoUrl: string | null;
  type: QuestionType; units: number; selected: number[]; flagged: boolean; answers: ExamAnswer[]; chatProof?: string;
};
export type ExamResult = Pick<ExamCard, "index" | "question" | "units" | "flagged"> & { correct: boolean; skipped: boolean };
export type AttemptView = AttemptInfo & {
  count: number; remainingMs: number | null; card?: ExamCard; results?: ExamResult[];
};
export type AttemptCommand =
  | { kind: "open" | "pause" | "resume" | "finish" }
  | { kind: "go"; index: number }
  | { kind: "answer"; index: number; selected: number[] }
  | { kind: "flag"; index: number; flagged: boolean };
