"use client";

import { useState, type FormEvent } from "react";
import { MAX_EXAM_MINUTES, MAX_EXAM_QUESTIONS, MAX_POINT_UNITS, type ExamDraftQuestion, type ExamInfo } from "@/lib/exam-types";
import type { Topic } from "@/lib/types";
import { api, errorMessage, Field, LevelSelect, Notice, SectionHeading } from "./ui";

type Draft = ExamDraftQuestion & { section: string; points: string };
const units = (points: string) => Math.round(Number(points) * 100);
const pointProps = { type: "number", min: 0, max: MAX_POINT_UNITS / 100, step: 0.01, required: true };

export function ExamBuilder({ topics, close, saved }: { topics: Topic[]; close: () => void; saved: (exam: ExamInfo) => void }) {
  const [topic, setTopic] = useState("");
  const [level, setLevel] = useState("");
  const [count, setCount] = useState("10");
  const [items, setItems] = useState<Draft[]>([]);
  const [name, setName] = useState("");
  const [hours, setHours] = useState("");
  const [minutes, setMinutes] = useState("");
  const [group, setGroup] = useState("*");
  const [points, setPoints] = useState("1");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const groups = [...new Set(items.map((item) => item.section))];
  const choices = [...new Set(items.flatMap((item) => item.sections))];
  const totalPoints = items.reduce((sum, item) => sum + units(item.points), 0) / 100;
  const target = groups.some((s) => `section:${s}` === group) ? group : "*";

  async function draw(event: FormEvent) {
    event.preventDefault();
    setError(""); setBusy(true);
    try {
      const questions = await api<ExamDraftQuestion[]>({ action: "drawExam", topicId: Number(topic) || undefined,
        levelId: Number(level) || undefined, count: Number(count) });
      setItems(questions.map((q) => ({ ...q, points: "1", section: (q.sections[0] ?? "").slice(0, 160) })));
      setGroup("*");
    } catch (e) { setError(errorMessage(e)); } finally { setBusy(false); }
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    setError("");
    const duration = Number(hours) * 60 + Number(minutes);
    if (duration > MAX_EXAM_MINUTES) { setError("The maximum time limit is seven days."); return; }
    setBusy(true);
    try {
      saved(await api<ExamInfo>({ action: "createExam", name, minutes: duration || null,
        items: items.map((q) => ({ id: q.id, section: q.section, units: units(q.points) })) }));
    } catch (e) { setError(errorMessage(e)); } finally { setBusy(false); }
  }

  function change(index: number, patch: Partial<Pick<Draft, "points" | "section">>) {
    setItems((old) => old.map((q, i) => i === index ? { ...q, ...patch } : q));
  }
  return <>
    <button className="text-button" disabled={busy} onClick={close}>Back to exams</button>
    <SectionHeading index="EXAM BUILDER" title="Create an exam" subtitle="Draw from your question bank, then set the sections, points and time limit." />
    <div className="library-grid">
      <form className="panel form-stack" onSubmit={draw}>
        <h2>1. Draw questions</h2>
        <Field label="Question bank"><select value={topic} disabled={busy || !!items.length} onChange={(e) => { setTopic(e.target.value); setLevel(""); }}>
          <option value="">All topics</option>{topics.map((t) => <option key={t.id} value={t.id}>{t.name} ({t.count})</option>)}
        </select></Field>
        {topic && <LevelSelect topic={topics.find((t) => t.id === Number(topic))} value={level} onChange={setLevel} counts disabled={busy || !!items.length} />}
        <Field label="Number of questions"><input type="number" min={1} max={MAX_EXAM_QUESTIONS} required value={count}
          disabled={busy || !!items.length} onChange={(e) => setCount(e.target.value)} /></Field>
        {items.length ? <button type="button" className="button secondary" disabled={busy} onClick={() => { setItems([]); setError(""); }}>Discard draw and choose again</button>
          : <button className="button primary" disabled={busy}>{busy ? "Drawing..." : "Draw random questions"}</button>}
      </form>
      <section className="panel form-stack">
        <h2>2. Configure exam</h2>
        {!items.length ? <p className="muted">Draw questions first to preview your exam.</p> : <>
          <form id="exam-details" className="form-stack" onSubmit={save}>
            <Field label="Exam name"><input required maxLength={120} value={name} onChange={(e) => setName(e.target.value)} /></Field>
            <fieldset className="form-stack"><legend className="field-label">Test time limit (optional)</legend>
              <div className="field-grid">
                <Field label="Hours"><input type="number" min={0} max={168} placeholder="0" value={hours} onChange={(e) => setHours(e.target.value)} /></Field>
                <Field label="Minutes"><input type="number" min={0} max={59} placeholder="0" value={minutes} onChange={(e) => setMinutes(e.target.value)} /></Field>
              </div><small>Leave at zero for no limit. Practice never uses a countdown.</small>
            </fieldset>
          </form>
          <form className="exam-bulk form-stack" onSubmit={(e) => {
            e.preventDefault();
            setItems((old) => old.map((q) => target === "*" || target === `section:${q.section}` ? { ...q, points } : q));
          }}>
            <h3>Assign points</h3>
            <div className="field-grid">
              <Field label="Apply to"><select value={target} onChange={(e) => setGroup(e.target.value)}>
                <option value="*">All questions</option>{groups.map((s) => <option key={s} value={`section:${s}`}>{s || "No section"}</option>)}
              </select></Field>
              <Field label="Points per question"><input {...pointProps} value={points} onChange={(e) => setPoints(e.target.value)} /></Field>
            </div>
            <button className="button secondary small" disabled={busy}>Apply points</button>
          </form>
          <p className="muted">Keep a bank section or enter your own. You can override points on any question.</p>
          <datalist id="exam-sections">{choices.map((s) => <option key={s} value={s} />)}</datalist>
          {items.map((q, i) => <div key={q.id} className="exam-row form-stack">
            <p><strong>{i + 1}.</strong> {q.question}</p>
            <div className="field-grid">
              <Field label={`Section for Q${i + 1}`}><input form="exam-details" list="exam-sections" value={q.section} maxLength={160}
                onChange={(e) => change(i, { section: e.target.value })} /></Field>
              <Field label={`Points for Q${i + 1}`}><input {...pointProps} form="exam-details" value={q.points} onChange={(e) => change(i, { points: e.target.value })} /></Field>
            </div></div>)}
          <strong>{items.length} questions &middot; {totalPoints} points total</strong>
          <button className="button primary" form="exam-details" disabled={busy}>{busy ? "Saving..." : "Save exam"}</button>
        </>}
      </section>
    </div>
    {error && <Notice error>{error}</Notice>}
  </>;
}
