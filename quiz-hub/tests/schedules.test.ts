import assert from "node:assert/strict";
import { test } from "node:test";
import { createTopic, createStudySchedule, deleteStudySchedule, listStudySchedules, updateStudySchedule } from "../lib/db";
import { actionInput } from "../lib/validation";

process.env.DATABASE_URL = "";
process.env.QUIZ_HUB_DB_PATH = ":memory:";

test("scheduled learning keeps reminders scoped to a browser owner", async () => {
  const topic = await createTopic("Japanese");
  const input = {
    topicId: topic.id, frequency: "daily" as const, weekday: null, hour: 9, minute: 0, region: "Asia/Tokyo",
    notificationsEnabled: true, enabled: true,
  };
  assert.ok(actionInput.safeParse({ action: "createStudySchedule", schedule: input }).success);
  assert.equal(actionInput.safeParse({ action: "createStudySchedule", schedule: { ...input, hour: 24 } }).success, false);
  assert.equal(actionInput.safeParse({ action: "createStudySchedule", schedule: { ...input, frequency: "weekly", weekday: null } }).success, false);
  const schedule = await createStudySchedule("owner-a", input);
  assert.deepEqual(await listStudySchedules("owner-b"), []);
  assert.deepEqual(await listStudySchedules("owner-a"), [schedule]);
  const updated = await updateStudySchedule("owner-a", schedule.id, {
    ...input, frequency: "weekly", weekday: 1, minute: 30, notificationsEnabled: false, enabled: false,
  });
  assert.equal(updated.weekday, 1);
  assert.equal(updated.minute, 30);
  assert.equal(updated.enabled, false);
  await assert.rejects(createStudySchedule("owner-a", { ...input, region: "Mars/Olympus" }), /valid IANA time zone/);
  await assert.rejects(deleteStudySchedule("owner-b", schedule.id), /not found/);
  await deleteStudySchedule("owner-a", schedule.id);
  assert.deepEqual(await listStudySchedules("owner-a"), []);
});
