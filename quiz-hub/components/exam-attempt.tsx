"use client";

import Image from "next/image";
import { useCallback, useEffect, useRef, useState } from "react";
import type { AttemptCommand, AttemptView, ExamResult } from "@/lib/exam-types";
import type { AiProvider } from "@/lib/types";
import { QuestionChat, useQuestionChat } from "./question-chat";
import { questionText } from "./question-text";
import { api, errorMessage, Field, Icon, letters, Notice } from "./ui";

function clock(ms: number) {
  const seconds = Math.ceil(ms / 1000);
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60].map((n) => String(n).padStart(2, "0")).join(":");
}

function ResultList({ results, busy, inspect }: { results: ExamResult[]; busy: boolean; inspect: (index: number) => void }) {
  const [filter, setFilter] = useState("All");
  const correct = results.filter((r) => r.correct);
  const flagged = results.filter((r) => r.flagged);
  const groups: Record<string, ExamResult[]> = { All: results, Correct: correct, Incorrect: results.filter((r) => !r.correct), Flagged: flagged };
  const points = (list: ExamResult[]) => list.reduce((sum, r) => sum + r.units, 0) / 100;
  return <section className="panel score-card">
    <span className="score-icon"><Icon name="trophy" size={30} /></span>
    <p className="eyebrow">EXAM COMPLETE</p><h2>Results summary</h2>
    <div className="score-number">{points(correct)}<span> / {points(results)} points</span></div>
    <p>{correct.length} correct &middot; {results.length - correct.length} incorrect &middot; {flagged.length} flagged for review</p>
    <div className="score-actions exam-filters">{Object.entries(groups).map(([name, list]) =>
      <button key={name} className="rating" aria-pressed={filter === name} onClick={() => setFilter(name)}>{name} ({list.length})</button>)}</div>
    <ul className="score-list">{groups[filter].map((r) => <li key={r.index}><button disabled={busy} onClick={() => inspect(r.index)}>
      <span className={`result-icon ${r.correct ? "right" : "wrong"}`}><Icon name={r.correct ? "check" : "close"} size={16} /></span>
      <span><strong>Q{r.index + 1} &middot; {r.correct ? "Correct" : r.skipped ? "Unanswered" : "Incorrect"}</strong> {r.flagged && " / Flagged"}
        <span className="score-question">{r.question}</span></span>
      <span>{r.correct ? r.units / 100 : 0}/{r.units / 100}</span>
    </button></li>)}</ul>
    {!groups[filter].length && <p className="muted">No questions in this list.</p>}
  </section>;
}

function timed(view: AttemptView) {
  const now = Date.now();
  return { view, until: view.status === "running" && view.remainingMs !== null ? now + view.remainingMs : null, received: now };
}

const providerNames: Record<AiProvider, string> = { openai: "OpenAI", "9router": "AI" };

export function ExamAttempt({ initial, aiProviders, aiDefaultProvider, close }: {
  initial: AttemptView; aiProviders: AiProvider[]; aiDefaultProvider: AiProvider | null; close: () => void;
}) {
  const [{ view, until, received }, setState] = useState(() => timed(initial));
  const [now, setNow] = useState(received);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [choice, setChoice] = useState<AiProvider | null>(null);
  const [ai, setAi] = useState<Record<string, { loading?: boolean; text?: string; error?: string }>>({});
  const pending = useRef(false);
  const send = useCallback(async (command: AttemptCommand) => {
    if (pending.current) return;
    pending.current = true;
    setBusy(true); setError("");
    try {
      const next = timed(await api<AttemptView>({ action: "examAttempt", id: initial.id, command }));
      setState(next); setNow(next.received); setConfirm(false);
    } catch (e) { setError(errorMessage(e)); } finally { pending.current = false; setBusy(false); }
  }, [initial.id]);

  useEffect(() => {
    if (until === null) return;
    let nextCheck = until;
    const tick = () => {
      const time = Date.now();
      setNow(time);
      if (time >= nextCheck && !pending.current) {
        nextCheck = time + 5000;
        void send({ kind: "open" }); // The server, not the browser clock, decides when the attempt expires.
      }
    };
    const timer = window.setInterval(tick, 250);
    document.addEventListener("visibilitychange", tick);
    return () => { window.clearInterval(timer); document.removeEventListener("visibilitychange", tick); };
  }, [until, send]);
  const card = view.card;
  const complete = view.status === "finished";
  const locked = busy || (until !== null && now >= until);
  const provider = choice && aiProviders.includes(choice) ? choice : aiDefaultProvider;
  const explanationKey = card ? `${card.index}:${provider ?? ""}` : "";
  const explanation = ai[explanationKey];
  const chat = useQuestionChat(`${initial.id}:${card?.index ?? ""}`, provider, complete ? card?.chatProof : undefined, (payload) =>
    api<{ reply: string }>({ action: "examChat", attemptId: initial.id, index: card?.index, ...payload }));

  async function askAi() {
    if (!provider || !card) return;
    setAi((old) => ({ ...old, [explanationKey]: { loading: true } }));
    try {
      const { explanation } = await api<{ explanation: string }>({
        action: "examExplain", attemptId: initial.id, index: card.index, provider,
      });
      setAi((old) => ({ ...old, [explanationKey]: { text: explanation } }));
    } catch (e) {
      setAi((old) => ({ ...old, [explanationKey]: { error: errorMessage(e) } }));
    }
  }
  return <section className="session form-stack">
    <div className="session-top"><button className="text-button" disabled={busy} onClick={close}><Icon name="arrowLeft" size={16} /> Exam library</button>
      <span className="tag">{view.mode === "test" ? "Test" : "Practice"}</span></div>
    <h1>{view.name}</h1>
    {until !== null && <p className="exam-clock" role="timer">Time remaining <strong>{clock(Math.max(0, until - now))}</strong></p>}
    {error && <Notice error>{error}</Notice>}
    {view.status === "paused" && <section className="panel form-stack"><h2>Attempt paused</h2>
      <p>Your answers and flags are saved.{view.remainingMs !== null && ` Time remaining: ${clock(view.remainingMs)}.`}</p>
      <button className="button primary" disabled={busy} onClick={() => void send({ kind: "resume" })}>Resume {view.mode}</button></section>}
    {view.results && <div hidden={!!card}><ResultList results={view.results} busy={busy} inspect={(index) => void send({ kind: "go", index })} /></div>}
    {card && <article className="panel study-card form-stack">
      <div className="study-meta"><span className="eyebrow">QUESTION {card.index + 1} / {view.count}</span><span className="tag">{card.units / 100} points</span></div>
      <div><span className="tag">{card.topic}</span> {card.section && <span className="tag level-tag">{card.section}</span>}</div>
      {card.image && <Image className="question-image" src={card.image} alt="Question illustration" width={1280} height={720} unoptimized />}
      {card.videoUrl && <video className="question-video" src={card.videoUrl} controls preload="metadata">Your browser cannot play this video.</video>}
      {card.mainQuestion && <details className="main-question" key={card.index}><summary>Main question</summary><p>{card.mainQuestion}</p></details>}
      <h2 className="study-question">{questionText(card.question, card.topic === "Japanese")}</h2>
      {complete ? <>
        <p className={`result-banner ${view.results?.[card.index]?.correct ? "right" : "wrong"}`}>
          {view.results?.[card.index]?.correct ? "Correct" : card.selected.length ? "Incorrect" : "Unanswered"}{card.flagged && " / Flagged for review"}
        </p>
        <ul className="possible-answers">{card.answers.map((a, i) => <li key={a.id} className={`answer-option ${a.correct ? "correct-option" : card.selected.includes(a.id) ? "incorrect-option" : ""}`}>
          <span className="answer-letter">{letters[i]}</span>
          <div><span className="answer-text">{a.text}</span><span className="answer-status">{[a.correct && "Correct answer", card.selected.includes(a.id) && "Your selection"].filter(Boolean).join(" / ")}</span>
            {a.note && <p className="answer-note">{a.note}</p>}</div>
        </li>)}</ul>
        <div className="study-tools">
          <div className="ai-tools">
            {aiProviders.length > 1 && <label className="field ai-provider">
              <span className="field-label">AI provider</span>
              <select value={provider ?? ""} onChange={(event) => setChoice(event.target.value as AiProvider)}>
                {aiProviders.map((option) => <option value={option} key={option}>{providerNames[option]}</option>)}
              </select>
            </label>}
            <button className="button secondary small ask-ai" disabled={!provider || explanation?.loading || Boolean(explanation?.text)}
              title={provider ? providerNames[provider] : "AI is not configured on the server."} onClick={() => void askAi()}>
              <Icon name="spark" size={16} /> {explanation?.loading ? "Getting explanation..." : "Explain with AI"}
            </button>
          </div>
        </div>
        {!provider && <p className="ai-hint">AI is not configured.</p>}
        {explanation?.error && <Notice error>{explanation.error}</Notice>}
        {explanation?.text && provider && <div className="ai-explanation" role="status"><h2><Icon name="spark" size={16} /> Explanation from AI</h2><p>{explanation.text}</p></div>}
        {provider && card.chatProof && <QuestionChat chat={chat} providerName={providerNames[provider]} />}
        <button className="button secondary" onClick={() => setState((old) => ({ ...old, view: { ...old.view, card: undefined } }))}>Back to summary</button>
      </> : <>
        <fieldset className="possible-answers" disabled={locked}><legend>{card.type === "single" ? "Choose one answer." : "Choose all correct answers."}</legend>
          {card.answers.map((a, i) => {
            const picked = card.selected.includes(a.id);
            return <label key={a.id} className={`answer-option${picked ? " selected-option" : ""}`}>
              <input type={card.type === "single" ? "radio" : "checkbox"} name={`exam-question-${card.index}`} checked={picked}
                onChange={() => void send({ kind: "answer", index: card.index, selected: card.type === "single" ? [a.id]
                  : picked ? card.selected.filter((id) => id !== a.id) : [...card.selected, a.id] })} />
              <span className="answer-letter">{letters[i]}</span><span className="answer-text">{a.text}</span>
              <span className={`pick-indicator ${card.type}`} aria-hidden="true">{picked && <Icon name="check" size={13} />}</span>
            </label>;
          })}
        </fieldset>
        <div className="exam-actions">
          <button className="button secondary small" aria-pressed={card.flagged} disabled={locked}
            onClick={() => void send({ kind: "flag", index: card.index, flagged: !card.flagged })}><Icon name="bookmark" size={16} />{card.flagged ? "Remove review flag" : "Flag for review"}</button>
          <button className="button secondary small" disabled={locked} onClick={() => void send({ kind: "pause" })}>Pause {view.mode}</button>
        </div>
        <div className="exam-actions">
          <button className="button secondary" disabled={locked || !card.index} onClick={() => void send({ kind: "go", index: card.index - 1 })}>Previous</button>
          <Field label="Go to question"><select value={card.index} disabled={locked} onChange={(e) => void send({ kind: "go", index: Number(e.target.value) })}>
            {Array.from({ length: view.count }, (_, i) => <option key={i} value={i}>{i + 1}</option>)}</select></Field>
          <button className="button secondary" disabled={locked || card.index + 1 === view.count} onClick={() => void send({ kind: "go", index: card.index + 1 })}>Next</button>
        </div>
        {confirm ? <div className="exam-row form-stack"><p>Submit this attempt? Unanswered questions earn no points. Answers cannot be changed after submission.</p>
          <div className="exam-actions"><button className="button primary" disabled={locked} onClick={() => void send({ kind: "finish" })}>Submit answers</button>
            <button className="button secondary" onClick={() => setConfirm(false)}>Keep working</button></div></div>
          : <button className="button primary" disabled={locked} onClick={() => setConfirm(true)}>Finish {view.mode}</button>}
      </>}
    </article>}
  </section>;
}
