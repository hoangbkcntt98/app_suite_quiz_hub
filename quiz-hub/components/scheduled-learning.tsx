"use client";

import { useEffect, useState, type FormEvent } from "react";
import { STUDY_FREQUENCIES, type StudyFrequency, type StudySchedule, type Topic } from "@/lib/types";
import { api, basePath, errorMessage, Field, Icon, Notice, SectionHeading } from "./ui";

const weekdays = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const regions = ["UTC", "Asia/Tokyo", "Asia/Ho_Chi_Minh", "Asia/Singapore", "America/New_York", "America/Los_Angeles", "Europe/London"];
type Draft = {
  topicId: string; frequency: StudyFrequency; weekday: string; hour: string; minute: string; region: string;
  notificationsEnabled: boolean; enabled: boolean;
};

function initialDraft(topics: Topic[]): Draft {
  return {
    topicId: topics[0] ? String(topics[0].id) : "", frequency: "daily", weekday: "1", hour: "9", minute: "0",
    region: "UTC", notificationsEnabled: true, enabled: true,
  };
}

function fromSchedule(schedule: StudySchedule): Draft {
  return {
    topicId: String(schedule.topicId), frequency: schedule.frequency, weekday: String(schedule.weekday ?? 1),
    hour: String(schedule.hour), minute: String(schedule.minute), region: schedule.region,
    notificationsEnabled: schedule.notificationsEnabled, enabled: schedule.enabled,
  };
}

function formatSchedule(schedule: StudySchedule) {
  const time = `${String(schedule.hour).padStart(2, "0")}:${String(schedule.minute).padStart(2, "0")}`;
  const frequency = schedule.frequency === "weekly" ? `Every ${weekdays[schedule.weekday ?? 0]}` :
    schedule.frequency === "weekdays" ? "Weekdays" : "Daily";
  return `${frequency} at ${time} - ${schedule.region}`;
}

function vapidKey(value: string) {
  const padding = "=".repeat((4 - value.length % 4) % 4);
  const text = atob((value + padding).replace(/-/gu, "+").replace(/_/gu, "/"));
  return Uint8Array.from(text, (character) => character.charCodeAt(0));
}

export function ScheduledLearning({ topics, pushEnabled, pushPublicKey }: {
  topics: Topic[]; pushEnabled: boolean; pushPublicKey: string | null;
}) {
  const [schedules, setSchedules] = useState<StudySchedule[]>([]);
  const [draft, setDraft] = useState<Draft>(() => initialDraft(topics));
  const [editing, setEditing] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    api<StudySchedule[]>({ action: "listStudySchedules" }, controller.signal)
      .then((rows) => { if (!controller.signal.aborted) setSchedules(rows); })
      .catch((reason) => { if (!controller.signal.aborted) setError(errorMessage(reason)); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, []);

  async function enablePush() {
    if (!pushEnabled || !pushPublicKey) throw new Error("Push notifications are not configured on this server.");
    if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
      throw new Error("This browser does not support push notifications.");
    }
    const permission = await Notification.requestPermission();
    if (permission !== "granted") throw new Error("Allow notifications in your browser to turn on learning reminders.");
    const registration = await navigator.serviceWorker.register(`${basePath}/study-sw.js`, { scope: `${basePath || "/"}/` });
    const subscription = await registration.pushManager.getSubscription()
      ?? await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: vapidKey(pushPublicKey) });
    const saved = subscription.toJSON();
    if (!saved.endpoint || !saved.keys?.p256dh || !saved.keys.auth) throw new Error("Could not save this browser for notifications.");
    await api({ action: "savePushSubscription", subscription: { endpoint: saved.endpoint, keys: saved.keys } });
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !draft.topicId) return;
    setBusy(true); setError(""); setNotice("");
    try {
      if (draft.notificationsEnabled) await enablePush();
      const schedule = {
        topicId: Number(draft.topicId), frequency: draft.frequency,
        weekday: draft.frequency === "weekly" ? Number(draft.weekday) : null,
        hour: Number(draft.hour), minute: Number(draft.minute), region: draft.region.trim(),
        notificationsEnabled: draft.notificationsEnabled, enabled: draft.enabled,
      };
      const result = editing
        ? await api<StudySchedule>({ action: "updateStudySchedule", id: editing, schedule })
        : await api<StudySchedule>({ action: "createStudySchedule", schedule });
      setSchedules((current) => editing ? current.map((item) => item.id === result.id ? result : item) : [...current, result]);
      setDraft(initialDraft(topics)); setEditing(null);
      setNotice(editing ? "Learning reminder updated." : "Learning reminder saved.");
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: number) {
    if (busy) return;
    setBusy(true); setError(""); setNotice("");
    try {
      await api({ action: "deleteStudySchedule", id });
      setSchedules((current) => current.filter((item) => item.id !== id));
      if (editing === id) { setEditing(null); setDraft(initialDraft(topics)); }
      setNotice("Learning reminder deleted.");
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setBusy(false);
    }
  }

  return <>
    <SectionHeading index="SCHEDULED LEARNING" title="Make study a habit" subtitle="Set a topic, time and region. Quiz Hub sends a browser reminder at the moment you choose." />
    <div className="library-grid">
      <section className="panel form-stack">
        <div className="panel-title">
          <div><p className="eyebrow">NEW REMINDER</p><h2>{editing ? "Edit learning time" : "Schedule learning"}</h2></div>
          <span className="feature-icon"><Icon name="clock" size={22} /></span>
        </div>
        {!topics.length ? <p className="muted">Create a Topic first, then come back to schedule learning.</p> : <form className="form-stack" onSubmit={submit}>
          <Field label="Topic"><select value={draft.topicId} disabled={busy} onChange={(event) => setDraft({ ...draft, topicId: event.target.value })}>
            {topics.map((topic) => <option key={topic.id} value={topic.id}>{topic.name}</option>)}
          </select></Field>
          <Field label="Frequency"><select value={draft.frequency} disabled={busy}
            onChange={(event) => setDraft({ ...draft, frequency: event.target.value as StudyFrequency })}>
            {STUDY_FREQUENCIES.map((frequency) => <option key={frequency} value={frequency}>
              {frequency === "daily" ? "Daily" : frequency === "weekdays" ? "Weekdays" : "Weekly"}
            </option>)}
          </select></Field>
          {draft.frequency === "weekly" && <Field label="Day"><select value={draft.weekday} disabled={busy}
            onChange={(event) => setDraft({ ...draft, weekday: event.target.value })}>
            {weekdays.map((day, index) => <option key={day} value={index}>{day}</option>)}
          </select></Field>}
          <div className="field-grid">
            <Field label="Hour"><input type="number" min={0} max={23} required value={draft.hour} disabled={busy}
              onChange={(event) => setDraft({ ...draft, hour: event.target.value })} /></Field>
            <Field label="Minute"><input type="number" min={0} max={59} required value={draft.minute} disabled={busy}
              onChange={(event) => setDraft({ ...draft, minute: event.target.value })} /></Field>
          </div>
          <Field label="Region / time zone" hint="Use an IANA zone, for example Asia/Tokyo."><input list="study-regions" required maxLength={80}
            value={draft.region} disabled={busy} onChange={(event) => setDraft({ ...draft, region: event.target.value })} /></Field>
          <datalist id="study-regions">{regions.map((region) => <option key={region} value={region} />)}</datalist>
          <label className="toggle-field"><input type="checkbox" checked={draft.notificationsEnabled} disabled={busy || !pushEnabled}
            onChange={(event) => setDraft({ ...draft, notificationsEnabled: event.target.checked })} /> Send a push notification</label>
          {!pushEnabled && <p className="muted">Push notifications are not configured on this server yet. The schedule can still be saved.</p>}
          <label className="toggle-field"><input type="checkbox" checked={draft.enabled} disabled={busy}
            onChange={(event) => setDraft({ ...draft, enabled: event.target.checked })} /> Reminder is on</label>
          <div className="exam-actions">
            <button className="button primary" disabled={busy}>{busy ? "Saving..." : editing ? "Save reminder" : "Schedule reminder"}</button>
            {editing && <button type="button" className="button secondary" disabled={busy}
              onClick={() => { setEditing(null); setDraft(initialDraft(topics)); setError(""); }}>Cancel edit</button>}
          </div>
        </form>}
      </section>
      <section className="panel form-stack">
        <div className="panel-title"><div><p className="eyebrow">YOUR ROUTINE</p><h2>Upcoming reminders</h2></div></div>
        {loading ? <p className="muted">Loading reminders...</p> : !schedules.length ? <p className="muted">No learning reminders yet.</p>
          : <div className="schedule-list">{schedules.map((schedule) => <article className="schedule-card" key={schedule.id}>
            <div><p className="eyebrow">{schedule.enabled ? "ON" : "PAUSED"}</p><h3>{schedule.topic}</h3><p>{formatSchedule(schedule)}</p>
              <small>{schedule.notificationsEnabled ? "Push notification on" : "Push notification off"}</small></div>
            <div className="schedule-actions"><button type="button" className="button secondary small" disabled={busy}
              onClick={() => { setEditing(schedule.id); setDraft(fromSchedule(schedule)); setError(""); setNotice(""); }}>Edit</button>
              <button type="button" className="icon-button danger compact" disabled={busy}
                aria-label={`Delete learning reminder for ${schedule.topic}`} title="Delete reminder"
                onClick={() => void remove(schedule.id)}><Icon name="trash" size={16} /></button></div>
          </article>)}</div>}
      </section>
    </div>
    {error && <Notice error>{error}</Notice>}
    {notice && <Notice>{notice}</Notice>}
  </>;
}
