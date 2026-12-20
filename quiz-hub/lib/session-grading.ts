import { GRADE_BATCH_SIZE, type Result, type Submission } from "./types";

export async function gradeInBatches(submissions: Submission[], gradeBatch: (batch: Submission[]) => Promise<Result[]>) {
  const results: Result[] = [];
  for (let offset = 0; offset < submissions.length; offset += GRADE_BATCH_SIZE) {
    results.push(...await gradeBatch(submissions.slice(offset, offset + GRADE_BATCH_SIZE)));
  }
  return results;
}
