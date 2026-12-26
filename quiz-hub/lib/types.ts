export const PLAY_COUNTS = [5, 10, 50, 100] as const;
export const MAX_REVIEW_QUESTIONS = 10;
export const GRADE_BATCH_SIZE = 10;
export const QUESTION_PAGE_SIZE = 20;
export const MAX_ANSWERS = 10;
export const MAX_IMPORT_BYTES = 1024 * 1024;
export const MAX_IMPORT_ROWS = 500;
export const MAX_QUESTION_IMAGE_BYTES = 1024 * 1024;
export const MAX_MEDIA_PROMPT_LENGTH = 4_000;
export const MAX_SECTION_PROMPT_LENGTH = 20_000;
export const DIFFICULTIES = ["easy", "medium", "hard"] as const;
export const AI_PROVIDERS = ["openai", "9router"] as const;
export const CHAT_LANGUAGES = ["en", "vi", "ja"] as const;
export type ChatLanguage = (typeof CHAT_LANGUAGES)[number];
export const CHAT_HISTORY_TURNS = 4;
export const CHAT_USER_LIMIT = 1_000;
export const CHAT_REPLY_LIMIT = 2_500;
export const MAX_COMMENT_LENGTH = 2_000;

export type Difficulty = (typeof DIFFICULTIES)[number];
export type PlayOptions = {
  count: number | "unlimited";
  topicId?: number;
  levelId?: number | null;
  sectionId?: number;
  difficulty?: Difficulty;
  reviewOnly?: boolean;
};
export type AiProvider = (typeof AI_PROVIDERS)[number];
export type ChatMessage = { role: "user" | "assistant"; content: string };
export type QuestionType = "single" | "multiple";

export type AnswerInput = { text: string; correct: boolean; note?: string };
export type QuestionInput = {
  question: string;
  mainQuestion?: string;
  image?: string;
  imagePrompt?: string;
  videoPrompt?: string;
  videoUrl?: string;
  type: QuestionType;
  answers: AnswerInput[];
};

export type TopicLevel = { id: number; name: string; count: number };
export type SectionInput = { sectionName: string; percentage: number | null };
export type LevelSection = SectionInput & { id: number };
export type SectionPrompt = LevelSection & { prompt: string };
export type QuestionSection = LevelSection & { assigned: boolean };
export type Topic = { id: number; name: string; count: number; reviews: number; levels: TopicLevel[] };
export type Dashboard = {
  topics: Topic[];
  totals: { questions: number; reviews: number; rated: number };
  aiEnabled: boolean;
  aiProviders: AiProvider[];
  aiDefaultProvider: AiProvider | null;
  pushEnabled: boolean;
  pushPublicKey: string | null;
};

export const STUDY_FREQUENCIES = ["daily", "weekdays", "weekly"] as const;
export type StudyFrequency = (typeof STUDY_FREQUENCIES)[number];
export type StudySchedule = {
  id: number;
  topicId: number;
  topic: string;
  frequency: StudyFrequency;
  weekday: number | null;
  hour: number;
  minute: number;
  region: string;
  notificationsEnabled: boolean;
  enabled: boolean;
};

export type QuestionSummary = {
  id: number;
  topicId: number;
  topic: string;
  levelId: number | null;
  level: string | null;
  question: string;
  type: QuestionType;
  answerCount: number;
  reviewed: boolean;
  errorFlagged: boolean;
  difficulty: Difficulty | null;
};

export type QuestionPage = { items: QuestionSummary[]; total: number };

export function lastQuestionPageOffset(total: number) {
  return Math.max(0, Math.ceil(total / QUESTION_PAGE_SIZE) - 1) * QUESTION_PAGE_SIZE;
}

export type QuizQuestion = QuestionSummary & {
  notes: string | null;
  mainQuestion: string | null;
  image: string | null;
  imagePrompt: string | null;
  videoPrompt: string | null;
  videoUrl: string | null;
  sections: string[];
  reviewedBy: string | null;
  comment: string | null;
  answers: { id: number; text: string }[];
};
export type Submission = { id: number; selected: number[] };
export type Result = {
  id: number;
  correct: boolean;
  answers: { id: number; correct: boolean; note: string | null }[];
  chatProof?: string;
};

export type StudyStatus = { reviewed: boolean; errorFlagged: boolean; difficulty: Difficulty | null };
