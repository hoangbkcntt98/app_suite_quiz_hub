import type {
  AttemptCommand, AttemptInfo, AttemptView, ExamCard, ExamDraftQuestion, ExamInfo, ExamItemInput, ExamLibrary, ExamMode,
} from "./exam-types";
import { withDb, type Db } from "./storage";
import { QuizError } from "./validation";

const binds = (ids: number[]) => ids.map(() => "?").join(", ");

export function drawExam(count: number, topicId?: number, levelId?: number): Promise<ExamDraftQuestion[]> {
  return withDb(async ({ tables: t, rows }) => {
    const conditions: string[] = [];
    const params: number[] = [];
    if (topicId) { conditions.push("q.topic_id = ?"); params.push(topicId); }
    if (levelId) { conditions.push("ql.level_id = ?"); params.push(levelId); }
    const questions = await rows<{ id: number; question: string }>(`
      SELECT q.id, q.question FROM ${t.questions} q LEFT JOIN ${t.questionLevels} ql ON ql.question_id = q.id
      ${conditions.length ? `WHERE ${conditions.join(" AND ")}` : ""} ORDER BY RANDOM() LIMIT ?`, [...params, count]);
    if (questions.length < count) throw new QuizError(`Only ${questions.length} matching questions are available. Choose a smaller draw.`);
    const ids = questions.map((q) => q.id);
    const sections = await rows<{ id: number; name: string }>(`
      SELECT qs.question_id AS id, s.name FROM ${t.questionSections} qs JOIN ${t.sections} s ON s.id = qs.section_id
      WHERE qs.question_id IN (${binds(ids)}) ORDER BY s.name, s.id`, ids);
    return questions.map((q) => ({ ...q, sections: sections.filter((s) => s.id === q.id).map((s) => s.name) }));
  });
}

type Snapshot = Pick<ExamCard, "question" | "topic" | "type" | "mainQuestion"> & {
  answers: { id: number; text: string; correct: boolean; note: string | null }[];
};

export function createExam(name: string, minutes: number | null, items: ExamItemInput[]): Promise<ExamInfo> {
  return withDb(async ({ tables: t, rows }) => {
    // Freeze both the content and answer key: edits and deletions in the bank must not change an exam or its results.
    const ids = items.map((item) => item.id);
    const bank = await rows<Omit<Snapshot, "answers"> & {
      id: number; answerId: number; text: string; correct: number; note: string | null;
    }>(`SELECT q.id, q.question, q.type, q.main_question AS "mainQuestion", t.name AS topic,
      a.id AS "answerId", a.text, a.correct, a.note FROM ${t.questions} q JOIN ${t.topics} t ON t.id = q.topic_id
      JOIN ${t.answers} a ON a.question_id = q.id WHERE q.id IN (${binds(ids)}) ORDER BY q.id, a.position`, ids);
    const snapshots = new Map<number, Snapshot>();
    for (const { id, answerId, text, correct, note, ...question } of bank) {
      const snapshot = snapshots.get(id) ?? { ...question, answers: [] };
      snapshot.answers.push({ id: answerId, text, correct: Boolean(correct), note });
      snapshots.set(id, snapshot);
    }
    if (snapshots.size !== items.length) throw new QuizError("The question bank changed. Draw questions again.");
    const totalUnits = items.reduce((sum, item) => sum + item.units, 0);
    const [{ id }] = await rows<{ id: number }>(
      `INSERT INTO ${t.exams}(name, minutes, count, total_units) VALUES (?, ?, ?, ?) RETURNING id`,
      [name, minutes, items.length, totalUnits]);
    for (const [index, item] of items.entries()) {
      await rows(`INSERT INTO ${t.examItems}(exam_id, position, section, units, snapshot) VALUES (?, ?, ?, ?, ?)`,
        [id, index, item.section, item.units, JSON.stringify(snapshots.get(item.id))]);
    }
    return { id, name, minutes, count: items.length, totalUnits };
  }, true);
}

export function examLibrary(owner: string): Promise<ExamLibrary> {
  return withDb(async ({ tables: t, rows }) => ({
    exams: await rows<ExamInfo>(`SELECT id, name, minutes, count, total_units AS "totalUnits" FROM ${t.exams} ORDER BY id DESC`),
    attempts: await rows<AttemptInfo>(`SELECT a.id, e.name, a.mode,
      CASE WHEN a.deadline <= ? AND a.status = 'running' THEN 'finished' ELSE a.status END AS status
      FROM ${t.attempts} a JOIN ${t.exams} e ON e.id = a.exam_id WHERE a.owner = ? ORDER BY a.id DESC`, [Date.now(), owner]),
  }));
}

export function startExam(examId: number, mode: ExamMode, owner: string) {
  return withDb(async (db) => {
    const [exam] = await db.rows<{ minutes: number | null }>(`SELECT minutes FROM ${db.tables.exams} WHERE id = ?`, [examId]);
    if (!exam) throw new QuizError("Exam not found.", 404);
    const deadline = mode === "test" && exam.minutes ? Date.now() + exam.minutes * 60000 : null;
    const [{ id }] = await db.rows<{ id: number }>(
      `INSERT INTO ${db.tables.attempts}(exam_id, owner, mode, status, deadline) VALUES (?, ?, ?, 'running', ?) RETURNING id`,
      [examId, owner, mode, deadline]);
    return transition(db, id, owner, { kind: "open" });
  }, true);
}

type Progress = Record<number, { selected: number[]; flagged: boolean }>;
type ItemRow = { position: number; section: string; units: number; snapshot: string };
type AttemptRow = AttemptInfo & {
  exam_id: number; count: number; deadline: string | number | null; remaining_ms: number | null; position: number; progress: string;
};

function readCard(row: ItemRow, progress: Progress) {
  const snapshot: Snapshot = JSON.parse(row.snapshot);
  return { ...snapshot, index: row.position, section: row.section, units: row.units,
    ...(progress[row.position] ?? { selected: [], flagged: false }) };
}

async function transition(db: Db, id: number, owner: string, command: AttemptCommand): Promise<AttemptView> {
  const { rows, tables: t } = db;
  const [a] = await rows<AttemptRow>(`SELECT a.*, e.name, e.count FROM ${t.attempts} a JOIN ${t.exams} e ON e.id = a.exam_id
    WHERE a.id = ? AND a.owner = ? ${db.forUpdate ? "FOR UPDATE OF a" : ""}`, [id, owner]);
  if (!a) throw new QuizError("Attempt not found in this browser.", 404);
  const now = Date.now();
  const progress: Progress = JSON.parse(a.progress);
  const left = a.deadline === null ? null : Math.max(0, Number(a.deadline) - now);
  let dirty = false;
  if (a.status === "running" && (left === 0 || command.kind === "finish")) {
    a.status = "finished"; a.deadline = null; a.remaining_ms = null; dirty = true;
  } else if (a.status === "running" && command.kind === "pause") {
    a.status = "paused"; a.remaining_ms = left; a.deadline = null; dirty = true;
  } else if (a.status === "paused" && command.kind === "resume") {
    a.status = "running"; a.deadline = a.remaining_ms === null ? null : now + a.remaining_ms; a.remaining_ms = null; dirty = true;
  }
  const view: AttemptView = { id, name: a.name, mode: a.mode, status: a.status, count: a.count,
    remainingMs: a.deadline === null ? a.remaining_ms : Math.max(0, Number(a.deadline) - now) };
  if (command.kind === "go" && command.index >= a.count) throw new QuizError("Question not found.");
  if (a.status === "running") {
    if (command.kind === "go") { a.position = command.index; dirty = true; }
    const [row] = await rows<ItemRow>(`SELECT * FROM ${t.examItems} WHERE exam_id = ? AND position = ?`, [a.exam_id, a.position]);
    const card = readCard(row, progress);
    if (command.kind === "answer" || command.kind === "flag") {
      if (command.index !== a.position) throw new QuizError("The current question changed. Reopen the attempt.", 409);
      if (command.kind === "answer") {
        const picks = command.selected;
        if (new Set(picks).size !== picks.length || (card.type === "single" && picks.length > 1)
          || picks.some((pick) => !card.answers.some(({ id }) => id === pick))) throw new QuizError("Invalid answer selection.");
        card.selected = picks;
      } else card.flagged = command.flagged;
      progress[a.position] = { selected: card.selected, flagged: card.flagged }; dirty = true;
    }
    view.card = { ...card, answers: card.answers.map(({ id, text }) => ({ id, text })) };
  } else if (a.status === "finished") {
    const items = await rows<ItemRow>(`SELECT * FROM ${t.examItems} WHERE exam_id = ? ORDER BY position`, [a.exam_id]);
    view.results = items.map((row) => {
      const card = readCard(row, progress);
      if (command.kind === "go" && command.index === row.position) view.card = card;
      const { index, question, flagged, units, selected } = card;
      return { index, question, flagged, units, skipped: !selected.length,
        correct: card.answers.every((answer) => answer.correct === selected.includes(answer.id)) };
    });
  }
  if (dirty) await rows(`UPDATE ${t.attempts} SET status = ?, deadline = ?, remaining_ms = ?, position = ?, progress = ? WHERE id = ?`,
    [a.status, a.deadline, a.remaining_ms, a.position, JSON.stringify(progress), id]);
  return view;
}

export function examAttempt(id: number, owner: string, command: AttemptCommand) {
  return withDb((db) => transition(db, id, owner, command), true);
}
