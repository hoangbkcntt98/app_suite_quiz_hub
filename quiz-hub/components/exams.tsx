"use client";

import { useEffect, useState } from "react";
import type { AttemptView, ExamLibrary } from "@/lib/exam-types";
import type { AiProvider, Topic } from "@/lib/types";
import { ExamAttempt } from "./exam-attempt";
import { ExamBuilder } from "./exam-builder";
import { api, Empty, errorMessage, Icon, Notice, SectionHeading } from "./ui";

export function ExamsPanel({ topics, aiProviders, aiDefaultProvider }: {
  topics: Topic[]; aiProviders: AiProvider[]; aiDefaultProvider: AiProvider | null;
}) {
  const [building, setBuilding] = useState(false);
  const [attempt, setAttempt] = useState<AttemptView | null>(null);
  const [version, setVersion] = useState(0);
  const [data, setData] = useState<ExamLibrary>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    api<ExamLibrary>({ action: "examLibrary" }, controller.signal)
      .then((library) => { if (!controller.signal.aborted) setData(library); })
      .catch((e) => { if (!controller.signal.aborted) setError(errorMessage(e)); });
    return () => controller.abort();
  }, [version]);

  function refresh() {
    setData(undefined); setError(""); setVersion((v) => v + 1);
  }
  async function open(input: Record<string, unknown>) {
    setBusy(true); setError(""); setNotice("");
    try { setAttempt(await api<AttemptView>(input)); window.scrollTo(0, 0); }
    catch (e) { setError(errorMessage(e)); } finally { setBusy(false); }
  }
  if (building) return <ExamBuilder topics={topics} close={() => setBuilding(false)} saved={(exam) => {
    refresh(); setNotice(`Saved "${exam.name}". Choose Test or Practice to begin.`); setBuilding(false); window.scrollTo(0, 0);
  }} />;
  if (attempt) return <ExamAttempt initial={attempt} aiProviders={aiProviders} aiDefaultProvider={aiDefaultProvider}
    close={() => { setAttempt(null); refresh(); }} />;
  return <>
    <SectionHeading index="EXAM ROOM" title="Exams" subtitle="Build a reusable exam, take a timed test or work through the same questions at your own pace." />
    {error && <div className="load-error"><Notice error>{error}</Notice><button className="button secondary small" onClick={refresh}>Try again</button></div>}
    {notice && <Notice>{notice}</Notice>}
    <div className="dashboard-grid">
      <section className="panel form-stack">
        <div className="panel-title"><h2>Exam library</h2><button className="button primary small" disabled={busy}
          onClick={() => { setBuilding(true); setNotice(""); }}><Icon name="plus" size={16} /> Create exam</button></div>
        {!data && !error && <p role="status">Loading exams...</p>}
        {data && !data.exams.length && <Empty icon="file" title="No exams yet">Create an exam from your question bank to get started.</Empty>}
        {data?.exams.map((exam) => <article key={exam.id} className="exam-row form-stack">
          <h3>{exam.name}</h3><p className="muted">{exam.count} questions &middot; {exam.totalUnits / 100} points &middot; {exam.minutes ? `${exam.minutes} min test` : "No time limit"}</p>
          <div className="exam-actions">{(["test", "practice"] as const).map((mode) => <button key={mode} disabled={busy}
            className={`button ${mode === "test" ? "primary" : "secondary"} small`}
            onClick={() => void open({ action: "startExam", id: exam.id, mode })}>{mode === "test" ? "Start test" : "Practice"}</button>)}</div>
        </article>)}
      </section>
      <section className="panel form-stack"><h2>Your attempts</h2>
        <p className="muted">Reopen a saved attempt or its results in this browser. Pause a timed test before leaving to stop the clock.</p>
        {data && !data.attempts.length && <p>No attempts yet.</p>}
        {data?.attempts.map((item) => <div key={item.id} className="exam-row form-stack">
          <h3>{item.name}</h3><p className="muted">Attempt #{item.id} &middot; {item.mode} &middot; {item.status}</p>
          <button className="button secondary small" disabled={busy}
            onClick={() => void open({ action: "examAttempt", id: item.id, command: { kind: "open" } })}>
            {item.status === "finished" ? "View summary" : "Open attempt"}</button>
        </div>)}
      </section>
    </div>
  </>;
}
