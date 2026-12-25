import { parse } from "csv-parse/sync";
import { MAX_ANSWERS, MAX_IMPORT_BYTES, MAX_IMPORT_ROWS } from "./types";
import { importRow, QuizError, validate } from "./validation";

function csvRows(source: string): unknown[] {
  let records: Record<string, string>[];
  try {
    records = parse(source, {
      bom: true,
      trim: true,
      skip_empty_lines: true,
      max_record_size: 65_536,
      to: MAX_IMPORT_ROWS + 1,
      columns: (headers: string[]) => {
        const names = headers.map((header) => header.trim().toLowerCase());
        if (new Set(names).size !== names.length || !["question", "type", "answer_1", "answer_2", "correct"].every((key) => names.includes(key))) {
          throw new QuizError("CSV files must include question, type, answer_1, answer_2, and correct columns. Column names must be unique.");
        }
        if (names.some((key) => /^(answer|note)_/u.test(key) && !/^(answer|note)_([1-9]|10)$/u.test(key))) {
          throw new QuizError("CSV answer and note columns must be named answer_1 through answer_10 or note_1 through note_10.");
        }
        return names;
      },
    });
  } catch (error) {
    if (error instanceof QuizError) throw error;
    throw new QuizError("Could not read the CSV file. Check commas, quotation marks, and the number of columns in each row.");
  }
  return records.map((record, index) => {
    const indexes = (record.correct ?? "").trim().split(/[;,|\s]+/u);
    const correct = indexes.map(Number);
    const answers = Array.from({ length: MAX_ANSWERS }, (_, i) => i + 1)
      .filter((position) => record[`answer_${position}`]?.trim() || record[`note_${position}`]?.trim())
      .map((position) => ({
        text: record[`answer_${position}`] ?? "",
        correct: correct.includes(position),
        note: record[`note_${position}`],
        position,
      }));
    if (indexes.some((index) => !/^([1-9]|10)$/u.test(index)) || new Set(correct).size !== correct.length
      || correct.some((position) => !answers.some((answer) => answer.position === position && answer.text.trim()))) {
      throw new QuizError(`Question ${index + 1}: the correct column must list the positions of the correct answers, such as 1 or 1;3.`);
    }
    return { topic: record.topic?.trim() || undefined, level: record.level?.trim() || undefined,
      type: record.type, question: record.question, mainQuestion: record.main_question, image: record.image,
      imagePrompt: record.image_prompt, videoPrompt: record.video_prompt, videoUrl: record.video_url, answers };
  });
}

export function parseImport(format: "json" | "csv", source: string) {
  if (Buffer.byteLength(source) > MAX_IMPORT_BYTES) throw new QuizError("Files must be 1 MB or smaller.", 413);
  let data: unknown;
  if (format === "csv") {
    data = csvRows(source);
  } else {
    try {
      data = JSON.parse(source.replace(/^\uFEFF/u, ""));
    } catch {
      throw new QuizError("The file contains invalid JSON.");
    }
    if (data && typeof data === "object" && "questions" in data) data = data.questions;
  }
  if (!Array.isArray(data) || data.length === 0) throw new QuizError("The file does not contain a list of questions.");
  if (data.length > MAX_IMPORT_ROWS) throw new QuizError(`You can import up to ${MAX_IMPORT_ROWS} questions at a time.`);
  return data.map((value, index) => {
    try {
      return validate(importRow, value);
    } catch (error) {
      if (error instanceof QuizError) throw new QuizError(`Question ${index + 1}: ${error.message}`);
      throw error;
    }
  });
}
