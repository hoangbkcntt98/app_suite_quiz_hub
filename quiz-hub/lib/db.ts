import { hasChatProof, issueChatProof } from "./chat-access";
import { persistQuestionMedia } from "./object-storage";
import { withDb, type Db } from "./storage";
import { QUESTION_PAGE_SIZE } from "./types";
import type {
  Dashboard, Difficulty, LevelSection, PlayOptions, QuestionInput, QuestionPage, QuestionSection, QuestionSummary, QuestionType,
  QuizQuestion, Result, SectionInput, SectionPrompt, StudyStatus, Submission, TopicLevel, StudySchedule,
} from "./types";
import { QuizError } from "./validation";

type AiSettings = Pick<Dashboard, "aiEnabled" | "aiProviders" | "aiDefaultProvider">;
type TopicId = { id: number };
type Filter = { topicId?: number; levelId?: number | null; reviewOnly?: boolean; difficulty?: Difficulty; search?: string };
type SummaryRow = Omit<QuestionSummary, "reviewed" | "errorFlagged"> & { reviewed: number; errorFlagged: number };
type AnswerRow = { id: number; text: string; correct: number; note: string | null };
type QuestionRow = { question: string; type: QuestionType };

export async function checkDb() {
  await withDb((db) => db.rows(`SELECT 1 FROM ${db.tables.topics} LIMIT 1`));
}

export function dashboard(ai: AiSettings): Promise<Dashboard> {
  return withDb(async ({ tables, rows }) => {
    const topics = await rows<Omit<Dashboard["topics"][number], "levels">>(`
      SELECT t.id, t.name, CAST(COUNT(q.id) AS INTEGER) AS count,
        CAST(COALESCE(SUM(q.reviewed), 0) AS INTEGER) AS reviews
      FROM ${tables.topics} t LEFT JOIN ${tables.questions} q ON q.topic_id = t.id
      GROUP BY t.id, t.name ORDER BY LOWER(t.name), t.id
    `);
    const levels = await rows<TopicLevel & { topicId: number }>(`
      SELECT l.id, l.topic_id AS "topicId", l.name, CAST(COUNT(ql.question_id) AS INTEGER) AS count
      FROM ${tables.levels} l LEFT JOIN ${tables.questionLevels} ql ON ql.level_id = l.id
      GROUP BY l.id, l.topic_id, l.name ORDER BY LOWER(l.name), l.id
    `);
    const byTopic = new Map<number, TopicLevel[]>();
    for (const { topicId, ...level } of levels) {
      const current = byTopic.get(topicId);
      if (current) current.push(level);
      else byTopic.set(topicId, [level]);
    }
    const [totals] = await rows<Dashboard["totals"]>(`
      SELECT CAST(COUNT(*) AS INTEGER) AS questions, CAST(COALESCE(SUM(reviewed), 0) AS INTEGER) AS reviews,
        CAST(COUNT(difficulty) AS INTEGER) AS rated FROM ${tables.questions}
    `);
    const pushPublicKey = process.env.VAPID_PUBLIC_KEY?.trim() || null;
    const pushEnabled = Boolean(pushPublicKey && process.env.VAPID_PRIVATE_KEY?.trim());
    return {
      topics: topics.map((topic) => ({ ...topic, levels: byTopic.get(topic.id) ?? [] })), totals, ...ai,
      pushEnabled, pushPublicKey: pushEnabled ? pushPublicKey : null,
    };
  });
}

type StudyScheduleInput = Omit<StudySchedule, "id" | "topic">;
type StudyScheduleRow = Omit<StudySchedule, "notificationsEnabled" | "enabled"> & { notificationsEnabled: number; enabled: number };

function validateRegion(region: string) {
  try {
    Intl.DateTimeFormat("en-US", { timeZone: region }).format();
  } catch {
    throw new QuizError("Choose a valid IANA time zone, such as Asia/Tokyo.");
  }
}

function mapStudySchedule(row: StudyScheduleRow): StudySchedule {
  return { ...row, notificationsEnabled: Boolean(row.notificationsEnabled), enabled: Boolean(row.enabled) };
}

async function studySchedule(db: Db, owner: string, id: number): Promise<StudySchedule> {
  const [schedule] = await db.rows<StudyScheduleRow>(`
    SELECT s.id, s.topic_id AS "topicId", t.name AS topic, s.frequency, s.weekday, s.hour, s.minute, s.region,
      s.notifications_enabled AS "notificationsEnabled", s.enabled
    FROM ${db.tables.studySchedules} s JOIN ${db.tables.topics} t ON t.id = s.topic_id
    WHERE s.owner = ? AND s.id = ?`, [owner, id]);
  if (!schedule) throw new QuizError("Learning reminder not found.", 404);
  return mapStudySchedule(schedule);
}

export function listStudySchedules(owner: string): Promise<StudySchedule[]> {
  if (!owner) return Promise.resolve([]);
  return withDb(async (db) => {
    const rows = await db.rows<StudyScheduleRow>(`
      SELECT s.id, s.topic_id AS "topicId", t.name AS topic, s.frequency, s.weekday, s.hour, s.minute, s.region,
        s.notifications_enabled AS "notificationsEnabled", s.enabled
      FROM ${db.tables.studySchedules} s JOIN ${db.tables.topics} t ON t.id = s.topic_id
      WHERE s.owner = ? ORDER BY s.enabled DESC, s.hour, s.minute, s.id`, [owner]);
    return rows.map(mapStudySchedule);
  });
}

export function createStudySchedule(owner: string, input: StudyScheduleInput): Promise<StudySchedule> {
  return withDb(async (db) => {
    validateRegion(input.region);
    await assertTopic(db, input.topicId);
    const [created] = await db.rows<TopicId>(`
      INSERT INTO ${db.tables.studySchedules}(owner, topic_id, frequency, weekday, hour, minute, region, notifications_enabled, enabled)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
    [owner, input.topicId, input.frequency, input.weekday, input.hour, input.minute, input.region,
      Number(input.notificationsEnabled), Number(input.enabled)]);
    return studySchedule(db, owner, created.id);
  }, true);
}

export function updateStudySchedule(owner: string, id: number, input: StudyScheduleInput): Promise<StudySchedule> {
  return withDb(async (db) => {
    validateRegion(input.region);
    const [updated] = await db.rows<TopicId>(`
      UPDATE ${db.tables.studySchedules} SET topic_id = ?, frequency = ?, weekday = ?, hour = ?, minute = ?, region = ?,
        notifications_enabled = ?, enabled = ?, last_notification_key = NULL
      WHERE id = ? AND owner = ? RETURNING id`,
    [input.topicId, input.frequency, input.weekday, input.hour, input.minute, input.region, Number(input.notificationsEnabled),
      Number(input.enabled), id, owner]);
    if (!updated) throw new QuizError("Learning reminder not found.", 404);
    return studySchedule(db, owner, id);
  }, true);
}

export function deleteStudySchedule(owner: string, id: number) {
  return withDb(async ({ rows, tables }) => {
    const [deleted] = await rows<TopicId>(`DELETE FROM ${tables.studySchedules} WHERE id = ? AND owner = ? RETURNING id`, [id, owner]);
    if (!deleted) throw new QuizError("Learning reminder not found.", 404);
    return deleted;
  }, true);
}

export function savePushSubscription(owner: string, subscription: { endpoint: string; keys: { p256dh: string; auth: string } }) {
  return withDb(async ({ rows, tables }) => {
    await rows(`INSERT INTO ${tables.pushSubscriptions}(endpoint, owner, subscription, enabled, created_at) VALUES (?, ?, ?, 1, ?)
      ON CONFLICT(endpoint) DO UPDATE SET owner = excluded.owner, subscription = excluded.subscription, enabled = 1, created_at = excluded.created_at`,
    [subscription.endpoint, owner, JSON.stringify(subscription), Date.now()]);
    return { enabled: true };
  }, true);
}

function topicKey(name: string) {
  return name.normalize("NFKC").trim().toLocaleLowerCase("vi");
}

function insertTopic(db: Db, name: string, key: string) {
  return db.rows<TopicId>(`INSERT INTO ${db.tables.topics}(name, name_key) VALUES (?, ?)
    ON CONFLICT(name_key) DO NOTHING RETURNING id`, [name, key]);
}

export function createTopic(name: string) {
  return withDb(async (db) => {
    const [topic] = await insertTopic(db, name, topicKey(name));
    if (!topic) throw new QuizError("This topic already exists.", 409);
    return { id: topic.id, name };
  });
}

export function updateTopic(id: number, name: string) {
  return withDb(async (db) => {
    const [topic] = await db.rows<{ id: number; name: string }>(
      `UPDATE ${db.tables.topics} SET name = ?, name_key = ? WHERE id = ? RETURNING id, name`,
      [name, topicKey(name), id]);
    if (!topic) throw new QuizError("Topic not found.", 404);
    return topic;
  });
}

async function assertTopic(db: Db, id: number) {
  if (!(await db.rows(`SELECT 1 FROM ${db.tables.topics} WHERE id = ?`, [id])).length) {
    throw new QuizError("Topic not found.", 404);
  }
}

function insertLevel(db: Db, topicId: number, name: string, key: string) {
  return db.rows<TopicId>(`INSERT INTO ${db.tables.levels}(topic_id, name, name_key) VALUES (?, ?, ?)
    ON CONFLICT(topic_id, name_key) DO NOTHING RETURNING id`, [topicId, name, key]);
}

export function createLevel(topicId: number, name: string): Promise<TopicLevel> {
  return withDb(async (db) => {
    await assertTopic(db, topicId);
    const [level] = await insertLevel(db, topicId, name, topicKey(name));
    if (!level) throw new QuizError("This level or certification already exists in this topic.", 409);
    return { id: level.id, name, count: 0 };
  });
}

export function updateLevel(topicId: number, id: number, name: string) {
  return withDb(async (db) => {
    const [level] = await db.rows<{ id: number; name: string }>(
      `UPDATE ${db.tables.levels} SET name = ?, name_key = ? WHERE topic_id = ? AND id = ? RETURNING id, name`,
      [name, topicKey(name), topicId, id]);
    if (!level) throw new QuizError("Level or certification not found.", 404);
    return level;
  });
}

const sectionColumns = 'id, name AS "sectionName", percentage';
const sectionScope = "topic_id = ? AND level_id = ? AND id = ?";
const missingSectionParent = () => new QuizError("Level or certification not found in the selected topic.", 404);
const missingSection = () => new QuizError("Section not found in the selected level or certification.", 404);
const duplicateSection = () => new QuizError("A section with this name already exists in this level or certification.", 409);

export function listSections(topicId: number, levelId: number): Promise<LevelSection[]> {
  return withDb(async ({ rows, tables }) => {
    const sections = await rows<LevelSection | { id: null; sectionName: null; percentage: null }>(`
      SELECT s.id, s.name AS "sectionName", s.percentage
      FROM ${tables.levels} l LEFT JOIN ${tables.sections} s ON s.topic_id = l.topic_id AND s.level_id = l.id
      WHERE l.topic_id = ? AND l.id = ? ORDER BY s.name_key, s.id`, [topicId, levelId]);
    if (!sections.length) throw missingSectionParent();
    return sections.filter((section) => section.id !== null);
  });
}

export function createSection(topicId: number, levelId: number, { sectionName, percentage }: SectionInput) {
  return withDb(async ({ rows, tables, forUpdate }) => {
    // Keep the owning level from being deleted between the scope check and insert.
    if (!(await rows(`SELECT id FROM ${tables.levels} WHERE topic_id = ? AND id = ? ${forUpdate}`, [topicId, levelId])).length) {
      throw missingSectionParent();
    }
    const [section] = await rows<LevelSection>(`
      INSERT INTO ${tables.sections}(topic_id, level_id, name, name_key, percentage) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(topic_id, level_id, name_key) DO NOTHING RETURNING ${sectionColumns}`,
    [topicId, levelId, sectionName, topicKey(sectionName), percentage]);
    if (!section) throw duplicateSection();
    return section;
  }, true);
}

export function updateSection(topicId: number, levelId: number, id: number, { sectionName, percentage }: SectionInput) {
  return withDb(async ({ rows, tables }) => {
    try {
      const [section] = await rows<LevelSection>(`
        UPDATE ${tables.sections} SET name = ?, name_key = ?, percentage = ?
        WHERE ${sectionScope} RETURNING ${sectionColumns}`,
      [sectionName, topicKey(sectionName), percentage, topicId, levelId, id]);
      if (!section) throw missingSection();
      return section;
    } catch (error) {
      // PostgreSQL unique_violation or SQLite SQLITE_CONSTRAINT_UNIQUE.
      const dbError = error as { code?: string; errcode?: number } | null;
      if (dbError?.code === "23505" || dbError?.errcode === 2067) throw duplicateSection();
      throw error;
    }
  });
}

export function deleteSection(topicId: number, levelId: number, id: number) {
  return withDb(async ({ rows, tables }) => {
    const [section] = await rows<TopicId>(`DELETE FROM ${tables.sections} WHERE ${sectionScope} RETURNING id`, [topicId, levelId, id]);
    if (!section) throw missingSection();
    return { id: section.id };
  });
}

export function listSectionPrompts(topicId: number, levelId: number): Promise<SectionPrompt[]> {
  return withDb(async ({ rows, tables }) => {
    const sections = await rows<SectionPrompt | { id: null; sectionName: null; percentage: null; prompt: null }>(`
      SELECT s.id, s.name AS "sectionName", s.percentage, COALESCE(p.prompt, '') AS prompt
      FROM ${tables.levels} l
      LEFT JOIN ${tables.sections} s ON s.topic_id = l.topic_id AND s.level_id = l.id
      LEFT JOIN ${tables.sectionPrompts} p ON p.section_id = s.id
      WHERE l.topic_id = ? AND l.id = ? ORDER BY s.name_key, s.id`, [topicId, levelId]);
    if (!sections.length) throw missingSectionParent();
    return sections.filter((section) => section.id !== null);
  });
}

export function saveSectionPrompt(topicId: number, levelId: number, sectionId: number, prompt: string) {
  return withDb(async (db) => {
    const { rows, tables } = db;
    await assertSection(db, topicId, levelId, sectionId, true);
    if (!prompt) {
      await rows(`DELETE FROM ${tables.sectionPrompts} WHERE section_id = ?`, [sectionId]);
    } else {
      await rows(`INSERT INTO ${tables.sectionPrompts}(section_id, prompt) VALUES (?, ?)
        ON CONFLICT(section_id) DO UPDATE SET prompt = excluded.prompt`, [sectionId, prompt]);
    }
    return { sectionId, prompt };
  }, true);
}

type QuestionSectionScope = { topicId: number; levelId: number; questionId: number };
const assignmentScope = "question_id = ? AND topic_id = ? AND level_id = ?";
const missingAssignment = () => new QuizError("Question not assigned to the selected topic and level or certification.", 404);

export function listQuestionSections({ topicId, levelId, questionId }: QuestionSectionScope): Promise<QuestionSection[]> {
  return withDb(async ({ tables, rows }) => {
    const sections = await rows<(LevelSection & { assigned: number | boolean }) | { id: null }>(`
      SELECT s.id, s.name AS "sectionName", s.percentage, qs.question_id IS NOT NULL AS assigned
      FROM ${tables.questionLevels} ql
      LEFT JOIN ${tables.sections} s ON s.topic_id = ql.topic_id AND s.level_id = ql.level_id
      LEFT JOIN ${tables.questionSections} qs ON qs.question_id = ql.question_id AND qs.section_id = s.id
      WHERE ql.question_id = ? AND ql.topic_id = ? AND ql.level_id = ?
      ORDER BY s.name_key, s.id`, [questionId, topicId, levelId]);
    if (!sections.length) throw missingAssignment();
    return sections.filter((section) => section.id !== null).map((section) => ({ ...section, assigned: Boolean(section.assigned) }));
  });
}

async function assertSection({ rows, tables, forUpdate }: Db, topicId: number, levelId: number, sectionId: number, lock = false) {
  if (!(await rows(`SELECT id FROM ${tables.sections} WHERE ${sectionScope} ${lock ? forUpdate : ""}`, [topicId, levelId, sectionId])).length) {
    throw missingSection();
  }
}

export function setQuestionSection({ topicId, levelId, questionId, sectionId, assigned }: QuestionSectionScope & {
  sectionId: number; assigned: boolean;
}) {
  return withDb(async (db) => {
    const { tables, rows, forUpdate } = db;
    // Lock parents in assignment-then-section order, as in level deletion.
    if (!(await rows(`SELECT question_id FROM ${tables.questionLevels} WHERE ${assignmentScope} ${forUpdate}`, [questionId, topicId, levelId])).length) {
      throw missingAssignment();
    }
    await assertSection(db, topicId, levelId, sectionId, true);
    if (assigned) {
      await rows(`INSERT INTO ${tables.questionSections}(question_id, topic_id, level_id, section_id) VALUES (?, ?, ?, ?)
        ON CONFLICT(question_id, section_id) DO NOTHING`, [questionId, topicId, levelId, sectionId]);
    } else {
      await rows(`DELETE FROM ${tables.questionSections} WHERE ${assignmentScope} AND section_id = ?`,
        [questionId, topicId, levelId, sectionId]);
    }
    return { questionId, sectionId, assigned };
  }, true);
}

export function deleteTopic(id: number) {
  return withDb(async ({ rows, tables, forUpdate }) => {
    // Lock the parent against new references in PostgreSQL; SQLite uses BEGIN IMMEDIATE.
    const [topic] = await rows<TopicId>(`SELECT id FROM ${tables.topics} WHERE id = ? ${forUpdate}`, [id]);
    if (!topic) throw new QuizError("Topic not found.", 404);
    // The question foreign keys cascade to answers, explanations, and level and section links.
    await rows(`DELETE FROM ${tables.questions} WHERE topic_id = ?`, [id]);
    await rows(`DELETE FROM ${tables.levels} WHERE topic_id = ?`, [id]);
    await rows(`DELETE FROM ${tables.topics} WHERE id = ?`, [id]);
    return { id };
  }, true);
}

export function deleteLevel(topicId: number, id: number) {
  return withDb(async ({ rows, tables, forUpdate }) => {
    const scope = "topic_id = ? AND id = ?";
    const [level] = await rows<TopicId>(`SELECT id FROM ${tables.levels} WHERE ${scope} ${forUpdate}`, [topicId, id]);
    if (!level) throw new QuizError("Level or certification not found in the selected topic.", 404);
    await rows(`DELETE FROM ${tables.questionLevels} WHERE topic_id = ? AND level_id = ?`, [topicId, id]);
    await rows(`DELETE FROM ${tables.levels} WHERE ${scope}`, [topicId, id]);
    return { id };
  }, true);
}

export function deleteQuestion(topicId: number, id: number) {
  return withDb(async ({ rows, tables }) => {
    const [question] = await rows<TopicId>(
      `DELETE FROM ${tables.questions} WHERE topic_id = ? AND id = ? RETURNING id`, [topicId, id],
    );
    if (!question) throw new QuizError("Question not found in the selected topic.", 404);
    return { id: question.id };
  }, true);
}

async function assertLevel(db: Db, topicId: number, levelId: number, lock = false) {
  if (!(await db.rows(`SELECT 1 FROM ${db.tables.levels} WHERE topic_id = ? AND id = ? ${lock ? db.forUpdate : ""}`, [topicId, levelId])).length) {
    throw new QuizError("The level or certification does not belong to the selected topic.");
  }
}

async function linkLevel(db: Db, id: number, topicId: number, levelId: number) {
  await db.rows(`INSERT INTO ${db.tables.questionLevels}(question_id, topic_id, level_id)
    VALUES (?, ?, ?) ON CONFLICT(question_id) DO UPDATE SET level_id = excluded.level_id`, [id, topicId, levelId]);
}

export function assignLevel(id: number, levelId: number) {
  return withDb(async (db) => {
    const [question] = await db.rows<{ topicId: number }>(`
      SELECT topic_id AS "topicId" FROM ${db.tables.questions} WHERE id = ? ${db.forUpdate}`, [id]);
    if (!question) throw new QuizError("Question not found.", 404);
    await assertLevel(db, question.topicId, levelId, true);
    const [current] = await db.rows<{ levelId: number }>(`
      SELECT level_id AS "levelId" FROM ${db.tables.questionLevels}
      WHERE question_id = ? AND topic_id = ? ${db.forUpdate}`, [id, question.topicId]);
    if (current?.levelId === levelId) return { id, levelId };
    // The assignment lock prevents new memberships between unlinking and moving.
    if (current) {
      await db.rows(`DELETE FROM ${db.tables.questionSections} WHERE ${assignmentScope}`, [id, question.topicId, current.levelId]);
    }
    await linkLevel(db, id, question.topicId, levelId);
    return { id, levelId };
  }, true);
}

async function insertQuestion({ tables, rows }: Db, topicId: number, input: QuestionInput) {
  const [{ id }] = await rows<TopicId>(`INSERT INTO ${tables.questions}(
      topic_id, question, type, main_question, image, image_prompt, video_prompt, video_url
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`, [
    topicId, input.question, input.type, input.mainQuestion || null, input.image || null,
    input.imagePrompt || null, input.videoPrompt || null, input.videoUrl || null,
  ]);
  await rows(`INSERT INTO ${tables.answers}(question_id, position, text, correct, note) VALUES
    ${input.answers.map(() => "(?, ?, ?, ?, ?)").join(", ")}`,
  input.answers.flatMap((answer, index) => [id, index + 1, answer.text, Number(answer.correct), answer.note || null]));
  return id;
}

export async function createQuestion(topicId: number, levelId: number, input: QuestionInput) {
  return withDb(async (db) => {
    await assertTopic(db, topicId);
    await assertLevel(db, topicId, levelId);
    const id = await insertQuestion(db, topicId, input);
    const storedInput = await persistQuestionMedia(input, id);
    await db.rows(`UPDATE ${db.tables.questions} SET image = ?, video_url = ? WHERE id = ?`,
      [storedInput.image || null, storedInput.videoUrl || null, id]);
    await linkLevel(db, id, topicId, levelId);
    return { id };
  }, true);
}

export async function importQuestions(questions: (QuestionInput & { topic?: string; level?: string })[],
  defaultTopicId?: number, defaultLevelId?: number) {
  return withDb(async (db) => {
    if (defaultTopicId !== undefined) await assertTopic(db, defaultTopicId);
    if (defaultLevelId !== undefined) {
      if (defaultTopicId === undefined) throw new QuizError("Select a default topic before choosing a default level or certification.");
      await assertLevel(db, defaultTopicId, defaultLevelId);
    }
    const topicIds = new Map<string, number>();
    const levelIds = new Map<string, number>();
    let newTopics = 0;
    let newLevels = 0;
    for (const [index, row] of questions.entries()) {
      let topicId = defaultTopicId;
      if (row.topic) {
        const key = topicKey(row.topic);
        topicId = topicIds.get(key);
        if (topicId === undefined) {
          const [created] = await insertTopic(db, row.topic, key);
          if (created) newTopics += 1;
          const topic = created ?? (await db.rows<TopicId>(`SELECT id FROM ${db.tables.topics} WHERE name_key = ?`, [key]))[0];
          topicId = topic.id;
          topicIds.set(key, topicId);
        }
      }
      if (topicId === undefined) throw new QuizError(`Question ${index + 1}: provide a topic or select a default topic.`);
      let levelId = topicId === defaultTopicId ? defaultLevelId : undefined;
      if (row.level) {
        const key = topicKey(row.level);
        const cacheKey = `${topicId}:${key}`;
        levelId = levelIds.get(cacheKey);
        if (levelId === undefined) {
          const [created] = await insertLevel(db, topicId, row.level, key);
          if (created) newLevels += 1;
          const level = created ?? (await db.rows<TopicId>(`SELECT id FROM ${db.tables.levels} WHERE topic_id = ? AND name_key = ?`, [topicId, key]))[0];
          levelId = level.id;
          levelIds.set(cacheKey, levelId);
        }
      }
      if (levelId === undefined) {
        throw new QuizError(`Question ${index + 1}: provide a level or select a default level or certification for this topic.`);
      }
      const id = await insertQuestion(db, topicId, row);
      const storedInput = await persistQuestionMedia(row, id);
      await db.rows(`UPDATE ${db.tables.questions} SET image = ?, video_url = ? WHERE id = ?`,
        [storedInput.image || null, storedInput.videoUrl || null, id]);
      await linkLevel(db, id, topicId, levelId);
    }
    return { count: questions.length, newTopics, newLevels };
  }, true);
}

function summaryQuery({ tables }: Db) {
  return `
    SELECT q.id, q.topic_id AS "topicId", t.name AS topic, q.question, q.type, q.reviewed, q.error_flag AS "errorFlagged", q.difficulty,
      ql.level_id AS "levelId", l.name AS level,
      (SELECT CAST(COUNT(*) AS INTEGER) FROM ${tables.answers} a WHERE a.question_id = q.id) AS "answerCount"
    FROM ${tables.questions} q JOIN ${tables.topics} t ON t.id = q.topic_id
    LEFT JOIN ${tables.questionLevels} ql ON ql.question_id = q.id
    LEFT JOIN ${tables.levels} l ON l.id = ql.level_id`;
}

function filters(filter: Filter) {
  const conditions: string[] = [];
  const params: (string | number)[] = [];
  if (filter.topicId !== undefined) {
    conditions.push("q.topic_id = ?");
    params.push(filter.topicId);
  }
  if (filter.levelId === null) conditions.push("ql.level_id IS NULL");
  else if (filter.levelId !== undefined) {
    conditions.push("ql.level_id = ?");
    params.push(filter.levelId);
  }
  if (filter.reviewOnly) conditions.push("q.reviewed = 1");
  if (filter.difficulty) {
    conditions.push("q.difficulty = ?");
    params.push(filter.difficulty);
  }
  if (filter.search) {
    conditions.push("LOWER(q.question) LIKE LOWER(?) ESCAPE '!'");
    params.push(`%${filter.search.replace(/[!%_]/gu, "!$&")}%`);
  }
  return { where: conditions.length ? `WHERE ${conditions.join(" AND ")}` : "", params };
}

function summary(row: SummaryRow): QuestionSummary {
  return { ...row, reviewed: Boolean(row.reviewed), errorFlagged: Boolean(row.errorFlagged) };
}

export function questionList(filter: Filter & { offset: number }): Promise<QuestionPage> {
  return withDb(async (db) => {
    const { where, params } = filters(filter);
    const [{ total }] = await db.rows<{ total: number }>(`
      SELECT CAST(COUNT(*) AS INTEGER) AS total FROM ${db.tables.questions} q
      LEFT JOIN ${db.tables.questionLevels} ql ON ql.question_id = q.id ${where}`, params);
    const items = await db.rows<SummaryRow>(`${summaryQuery(db)} ${where} ORDER BY q.id DESC LIMIT ? OFFSET ?`,
      [...params, QUESTION_PAGE_SIZE, filter.offset]);
    return { items: items.map(summary), total };
  });
}

async function withAnswers(db: Db, items: SummaryRow[], owner = ""): Promise<QuizQuestion[]> {
  const byQuestion = new Map<number, QuizQuestion["answers"]>();
  const batchSize = 500; // Stay below bind limits even when the round has no question limit.
  for (let offset = 0; offset < items.length; offset += batchSize) {
    const ids = items.slice(offset, offset + batchSize).map(({ id }) => id);
    const answers = await db.rows<QuizQuestion["answers"][number] & { questionId: number }>(`
      SELECT question_id AS "questionId", id, text FROM ${db.tables.answers}
      WHERE question_id IN (${ids.map(() => "?").join(", ")}) ORDER BY question_id, position`, ids);
    for (const { questionId, id, text } of answers) {
      const group = byQuestion.get(questionId);
      if (group) group.push({ id, text });
      else byQuestion.set(questionId, [{ id, text }]);
    }
  }
  const details = await db.rows<{
    id: number; notes: string | null; mainQuestion: string | null; image: string | null; imagePrompt: string | null;
    videoPrompt: string | null; videoUrl: string | null; reviewedBy: string | null;
  }>(`
    SELECT id, notes, main_question AS "mainQuestion", image, image_prompt AS "imagePrompt",
      video_prompt AS "videoPrompt", video_url AS "videoUrl", reviewed_by AS "reviewedBy"
    FROM ${db.tables.questions} WHERE id IN (${items.map(() => "?").join(", ")})`, items.map(({ id }) => id));
  const byId = new Map(details.map((row) => [row.id, row]));
  const sections = await db.rows<{ questionId: number; sectionName: string }>(`
    SELECT qs.question_id AS "questionId", s.name AS "sectionName" FROM ${db.tables.questionSections} qs
    JOIN ${db.tables.sections} s ON s.id = qs.section_id
    WHERE qs.question_id IN (${items.map(() => "?").join(", ")}) ORDER BY s.name, s.id`, items.map(({ id }) => id));
  const sectionsByQuestion = new Map<number, string[]>();
  for (const { questionId, sectionName } of sections) {
    const current = sectionsByQuestion.get(questionId);
    if (current) current.push(sectionName);
    else sectionsByQuestion.set(questionId, [sectionName]);
  }
  const comments = owner ? await db.rows<{ questionId: number; comment: string }>(`
    SELECT question_id AS "questionId", text AS comment FROM ${db.tables.questionComments}
    WHERE owner = ? AND question_id IN (${items.map(() => "?").join(", ")})`, [owner, ...items.map(({ id }) => id)]) : [];
  const commentsByQuestion = new Map(comments.map(({ questionId, comment }) => [questionId, comment]));
  return items.map((row) => ({ ...summary(row), notes: byId.get(row.id)?.notes ?? null,
    mainQuestion: byId.get(row.id)?.mainQuestion ?? null, image: byId.get(row.id)?.image ?? null,
    imagePrompt: byId.get(row.id)?.imagePrompt ?? null, videoPrompt: byId.get(row.id)?.videoPrompt ?? null,
    videoUrl: byId.get(row.id)?.videoUrl ?? null, sections: sectionsByQuestion.get(row.id) ?? [],
    reviewedBy: byId.get(row.id)?.reviewedBy?.trim() || null, comment: commentsByQuestion.get(row.id) ?? null,
    answers: byQuestion.get(row.id) ?? [] }));
}

export function play(filter: PlayOptions, owner = "") {
  return withDb(async (db) => {
    const { where, params } = filters(filter);
    let sectionFilter = "";
    if (filter.sectionId !== undefined) {
      if (filter.reviewOnly || filter.topicId === undefined || filter.levelId == null) {
        throw new QuizError("A section filter requires a topic and a specific level or certification in Play.");
      }
      await assertSection(db, filter.topicId, filter.levelId, filter.sectionId);
      sectionFilter = `AND EXISTS (SELECT 1 FROM ${db.tables.questionSections} qs
        WHERE qs.question_id = q.id AND qs.topic_id = q.topic_id AND qs.level_id = ql.level_id AND qs.section_id = ?)`;
      params.push(filter.sectionId);
    }
    const count = filter.count;
    const limit = count === "unlimited" ? "" : "LIMIT ?";
    const items = await db.rows<SummaryRow>(`${summaryQuery(db)} ${where} ${sectionFilter} ORDER BY RANDOM() ${limit}`,
      count === "unlimited" ? params : [...params, count]);
    if (!items.length) throw new QuizError("No questions match these filters.", 404);
    if (filter.reviewOnly && typeof count === "number" && items.length < count) {
      throw new QuizError(`Only ${items.length} ${items.length === 1 ? "question matches" : "questions match"} these filters. Choose a smaller round.`);
    }
    return withAnswers(db, items, owner);
  });
}

export function openQuestion(id: number, owner = "") {
  return withDb(async (db) => {
    const items = await db.rows<SummaryRow>(`${summaryQuery(db)} WHERE q.id = ?`, [id]);
    if (!items.length) throw new QuizError("Question not found.", 404);
    const [item] = await withAnswers(db, items, owner);
    return item;
  });
}

export function saveQuestionComment(owner: string, id: number, text: string) {
  return withDb(async ({ rows, tables }) => {
    if (!(await rows(`SELECT 1 FROM ${tables.questions} WHERE id = ?`, [id])).length) {
      throw new QuizError("Question not found.", 404);
    }
    const comment = text.trim();
    if (!comment) {
      await rows(`DELETE FROM ${tables.questionComments} WHERE owner = ? AND question_id = ?`, [owner, id]);
      return { id, comment: null };
    }
    const [saved] = await rows<{ comment: string }>(`
      INSERT INTO ${tables.questionComments}(owner, question_id, text) VALUES (?, ?, ?)
      ON CONFLICT(owner, question_id) DO UPDATE SET text = excluded.text
      RETURNING text AS comment`, [owner, id, comment]);
    return { id, comment: saved.comment };
  }, true);
}

function answerKey(db: Db, id: number) {
  return db.rows<AnswerRow>(`SELECT id, text, correct, note FROM ${db.tables.answers} WHERE question_id = ? ORDER BY position`, [id]);
}

function chatSnapshot(row: QuestionRow, key: AnswerRow[]) {
  // SQLite can reuse IDs after a delete. A proof is valid only for the graded contents.
  return [row.question, row.type, key.map(({ id, text, correct, note }) => [id, text, correct, note])];
}

export function grade(submissions: Submission[], chatAccess = false): Promise<Result[]> {
  return withDb(async (db) => {
    if (new Set(submissions.map(({ id }) => id)).size !== submissions.length) {
      throw new QuizError("The grading request contains duplicate questions.");
    }
    const results: Result[] = [];
    for (const { id, selected } of submissions) {
      const [row] = await db.rows<QuestionRow>(`SELECT question, type FROM ${db.tables.questions} WHERE id = ?`, [id]);
      if (!row) throw new QuizError("Question not found.", 404);
      const key = await answerKey(db, id);
      const picks = new Set(selected);
      if (picks.size !== selected.length || (row.type === "single" && picks.size > 1)
        || selected.some((pick) => !key.some((answer) => answer.id === pick))) {
        throw new QuizError("The answer selection is invalid.");
      }
      results.push({
        id, correct: key.every((answer) => Boolean(answer.correct) === picks.has(answer.id)),
        answers: key.map(({ id, correct, note }) => ({ id, correct: Boolean(correct), note })),
        ...(chatAccess ? { chatProof: issueChatProof(id, chatSnapshot(row, key)) } : {}),
      });
    }
    return results;
  });
}

function updateStudy(id: number, patch: { reviewed: boolean } | { errorFlagged: boolean } | { difficulty: Difficulty }): Promise<StudyStatus> {
  return withDb(async ({ rows, tables }) => {
    const column = "reviewed" in patch ? "reviewed" : "errorFlagged" in patch ? "error_flag" : "difficulty";
    const value = "reviewed" in patch ? Number(patch.reviewed) : "errorFlagged" in patch ? Number(patch.errorFlagged) : patch.difficulty;
    const [row] = await rows<{ reviewed: number; errorFlagged: number; difficulty: Difficulty | null }>(
      `UPDATE ${tables.questions} SET ${column} = ? WHERE id = ? RETURNING reviewed, error_flag AS "errorFlagged", difficulty`,
      [value, id],
    );
    if (!row) throw new QuizError("Question not found.", 404);
    return { reviewed: Boolean(row.reviewed), errorFlagged: Boolean(row.errorFlagged), difficulty: row.difficulty };
  });
}

export function review(id: number, reviewed: boolean) {
  return updateStudy(id, { reviewed });
}

export function flagError(id: number, errorFlagged: boolean) {
  return updateStudy(id, { errorFlagged });
}

export function rate(id: number, difficulty: Difficulty) {
  return updateStudy(id, { difficulty });
}

async function aiContextDb(db: Db, id: number, access?: { proof: string }) {
    const [row] = await db.rows<QuestionRow & { topic: string }>(`
      SELECT q.question, q.type, t.name AS topic FROM ${db.tables.questions} q
      JOIN ${db.tables.topics} t ON t.id = q.topic_id WHERE q.id = ?`, [id]);
    if (!row) throw new QuizError("Question not found.", 404);
    const key = await answerKey(db, id);
    if (access && !hasChatProof(access.proof, id, chatSnapshot(row, key))) {
      throw new QuizError("Reveal the answers before chatting. If you already did, reopen the question and grade it again.", 403);
    }
    const answers = key.map((answer, index) => ({
      label: String.fromCharCode(65 + index), text: answer.text, correct: Boolean(answer.correct),
    }));
    return { ...row, answers };
}

function aiContext(id: number, access?: { proof: string }) {
  return withDb((db) => aiContextDb(db, id, access));
}

export function explanationContext(id: number) {
  return withDb(async (db) => {
    const context = await aiContextDb(db, id);
    const classifications = await db.rows<{ levelId: number; certification: string; section: string | null }>(`
      SELECT l.id AS "levelId", l.name AS certification, s.name AS section
      FROM ${db.tables.questionLevels} ql
      JOIN ${db.tables.levels} l ON l.id = ql.level_id AND l.topic_id = ql.topic_id
      LEFT JOIN ${db.tables.questionSections} qs ON qs.question_id = ql.question_id
        AND qs.topic_id = ql.topic_id AND qs.level_id = ql.level_id
      LEFT JOIN ${db.tables.sections} s ON s.id = qs.section_id
        AND s.topic_id = qs.topic_id AND s.level_id = qs.level_id
      WHERE ql.question_id = ? ORDER BY l.id, s.name`, [id]);
    const certifications = new Map<number, { name: string; sections: string[] }>();
    for (const { levelId, certification, section } of classifications) {
      if (!certifications.has(levelId)) certifications.set(levelId, { name: certification, sections: [] });
      if (section !== null) certifications.get(levelId)!.sections.push(section);
    }
    return { ...context, certifications: [...certifications.values()] };
  });
}

export function chatContext(id: number, proof: string) {
  return aiContext(id, { proof });
}

export function getExplanation(id: number, model: string) {
  return withDb(async ({ rows, tables }) => {
    const [row] = await rows<{ text: string }>(`SELECT text FROM ${tables.explanations} WHERE question_id = ? AND model = ?`, [id, model]);
    return row?.text;
  });
}

export function saveExplanation(id: number, model: string, text: string) {
  return withDb(async ({ rows, tables }) => {
    await rows(`INSERT INTO ${tables.explanations}(question_id, model, text) VALUES (?, ?, ?)
      ON CONFLICT(question_id, model) DO NOTHING`, [id, model, text]);
  });
}
