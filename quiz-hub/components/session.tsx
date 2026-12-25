"use client";

import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import { gradeInBatches } from "@/lib/session-grading";
import {
  DIFFICULTIES, MAX_COMMENT_LENGTH, type AiProvider, type Difficulty, type QuizQuestion, type Result, type StudyStatus,
} from "@/lib/types";
import { QuestionChat, useQuestionChat } from "./question-chat";
import { questionText } from "./question-text";
import { api, Bookmark, ErrorFlag, errorMessage, Icon, labels, letters, Notice } from "./ui";

type Progress = { selected: number[]; result?: Result };
const providerNames: Record<AiProvider, string> = { openai: "OpenAI", "9router": "AI" };
const MAX_NAV_DOTS = 10;

export function QuizSession({ initial, aiProviders, aiDefaultProvider, close, reviewDeck, refresh }: {
  initial: QuizQuestion[]; aiProviders: AiProvider[]; aiDefaultProvider: AiProvider | null;
  close: () => void; reviewDeck: () => void; refresh: () => void;
}) {
  const [questions, setQuestions] = useState(initial);
  const [progress, setProgress] = useState<Record<number, Progress>>({});
  const [index, setIndex] = useState(0);
  const [front, setFront] = useState(false);
  const [finished, setFinished] = useState(false);
  const [inspecting, setInspecting] = useState(false);
  const [showNotes, setShowNotes] = useState(false);
  const [grading, setGrading] = useState(false);
  const [saving, setSaving] = useState<number | null>(null);
  const [commentSaving, setCommentSaving] = useState<number | null>(null);
  const [commentDrafts, setCommentDrafts] = useState<Record<number, string>>(() =>
    Object.fromEntries(initial.map(({ id, comment }) => [id, comment ?? ""])));
  const [commentStatus, setCommentStatus] = useState<Record<number, string>>({});
  const [commentErrors, setCommentErrors] = useState<Record<number, string>>({});
  const [error, setError] = useState("");
  const [choice, setChoice] = useState<AiProvider | null>(null);
  const [ai, setAi] = useState<Record<string, { loading?: boolean; text?: string; error?: string }>>({});
  const heading = useRef<HTMLHeadingElement>(null);
  const gradingRequest = useRef<AbortController | null>(null);
  const current = questions[index];
  const provider = choice && aiProviders.includes(choice) ? choice : aiDefaultProvider;
  const explanationKey = `${current.id}:${provider ?? ""}`;
  const currentProgress = progress[current.id];
  const selected = currentProgress?.selected ?? [];
  const result = currentProgress?.result;
  const back = Boolean(result && !front);
  const chat = useQuestionChat(current.id, provider, back ? result?.chatProof : undefined);
  const showScore = finished && !inspecting;
  const last = index === questions.length - 1;
  const correctCount = Object.values(progress).filter((item) => item.result?.correct).length;

  useEffect(() => { heading.current?.focus({ preventScroll: true }); }, [current.id, back, showScore]);
  useEffect(() => () => gradingRequest.current?.abort(), []);

  function choose(id: number) {
    if (result || grading) return;
    const next = current.type === "single" ? [id] : selected.includes(id) ? selected.filter((pick) => pick !== id) : [...selected, id];
    setProgress((previous) => ({ ...previous, [current.id]: { selected: next } }));
  }

  async function submit(finish: boolean) {
    if (gradingRequest.current) return;
    const controller = new AbortController();
    gradingRequest.current = controller;
    const targets = (finish ? questions : [current]).filter(({ id }) => !progress[id]?.result);
    setError("");
    setGrading(true);
    try {
      if (targets.length) {
        const results = await gradeInBatches(targets.map(({ id }) => ({ id, selected: progress[id]?.selected ?? [] })),
          (submissions) => api<Result[]>({ action: "grade", submissions, chatAccess: true }, controller.signal));
        if (controller.signal.aborted) return;
        setProgress((previous) => {
          const next = { ...previous };
          results.forEach((item) => { next[item.id] = { selected: previous[item.id]?.selected ?? [], result: item }; });
          return next;
        });
      }
      setFront(false);
      if (finish) { setFinished(true); setInspecting(false); }
      window.scrollTo(0, 0);
    } catch (error) {
      if (!controller.signal.aborted) setError(errorMessage(error));
    } finally {
      gradingRequest.current = null;
      if (!controller.signal.aborted) setGrading(false);
    }
  }

  function move(to: number) {
    setError("");
    setFront(false);
    setShowNotes(false);
    setIndex(to);
    window.scrollTo(0, 0);
  }

  async function update(patch: { action: "review"; reviewed: boolean } | { action: "flagError"; errorFlagged: boolean } | { action: "rate"; difficulty: Difficulty }) {
    const id = current.id;
    setSaving(id);
    setError("");
    try {
      const next = await api<StudyStatus>({ ...patch, id });
      setQuestions((previous) => previous.map((question) => question.id === id ? { ...question, ...next } : question));
      refresh();
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      setSaving(null);
    }
  }

  function updateCommentDraft(id: number, comment: string) {
    setCommentDrafts((previous) => ({ ...previous, [id]: comment }));
    setCommentStatus((previous) => ({ ...previous, [id]: "" }));
    setCommentErrors((previous) => ({ ...previous, [id]: "" }));
  }

  async function saveComment() {
    const id = current.id;
    const comment = (commentDrafts[id] ?? "").trim();
    setCommentDrafts((previous) => ({ ...previous, [id]: comment }));
    setCommentSaving(id);
    setCommentStatus((previous) => ({ ...previous, [id]: "" }));
    setCommentErrors((previous) => ({ ...previous, [id]: "" }));
    try {
      const saved = await api<{ id: number; comment: string | null }>({ action: "comment", id, comment });
      setQuestions((previous) => previous.map((question) => question.id === id ? { ...question, comment: saved.comment } : question));
      setCommentDrafts((previous) => ({ ...previous, [id]: saved.comment ?? "" }));
      setCommentStatus((previous) => ({ ...previous, [id]: saved.comment ? "Comment saved." : "Comment deleted." }));
    } catch (error) {
      setCommentErrors((previous) => ({ ...previous, [id]: errorMessage(error) }));
    } finally {
      setCommentSaving(null);
    }
  }

  async function askAi() {
    if (!provider) return;
    const id = current.id;
    const key = explanationKey;
    setAi((previous) => ({ ...previous, [key]: { loading: true } }));
    try {
      const { explanation } = await api<{ explanation: string }>({ action: "explain", id, provider });
      setAi((previous) => ({ ...previous, [key]: { text: explanation } }));
    } catch (error) {
      setAi((previous) => ({ ...previous, [key]: { error: errorMessage(error) } }));
    }
  }

  if (showScore) return <section className="panel score-card">
    <span className="score-icon"><Icon name="trophy" size={33} /></span>
    <p className="eyebrow">ROUND COMPLETE</p>
    <h1 ref={heading} tabIndex={-1}>Your results</h1>
    <div className="score-number">{correctCount}<span> / {questions.length}</span></div>
    <p className="muted">correct</p>
    <ul className="score-list">{questions.map((question, i) => <li key={question.id}>
      <button onClick={() => { move(i); setInspecting(true); }}>
        <span className={`result-icon ${progress[question.id]?.result?.correct ? "right" : "wrong"}`}>
          <Icon name={progress[question.id]?.result?.correct ? "check" : "close"} size={16} />
        </span>
        <span><strong>Question {i + 1}</strong><span className="score-question">{question.question}</span></span>
        <Icon name="arrowRight" size={17} />
      </button>
    </li>)}</ul>
    <div className="score-actions">
      <button className="button secondary" onClick={reviewDeck}><Icon name="bookmark" size={17} /> Review deck</button>
      <button className="button primary" onClick={close}>Go back <Icon name="arrowRight" size={17} /></button>
    </div>
  </section>;

  const explanation = ai[explanationKey];
  const commentDraft = commentDrafts[current.id] ?? current.comment ?? "";
  const commentBusy = commentSaving === current.id;
  const commentStatusId = `question-comment-status-${current.id}`;
  const commentErrorId = `question-comment-error-${current.id}`;
  return <section className="session">
    <div className="session-top">
      <button className="text-button" onClick={() => inspecting ? setInspecting(false) : close()}>
        <Icon name="arrowLeft" size={17} /> {inspecting ? "Back to results" : "Exit round"}
      </button>
      <span className="eyebrow">CARD {String(index + 1).padStart(2, "0")} / {String(questions.length).padStart(2, "0")}</span>
    </div>
    <div className="progress-track" role="progressbar" aria-label="Question progress" aria-valuemin={0} aria-valuemax={questions.length} aria-valuenow={index + 1}>
      <span style={{ width: `${100 * (index + 1) / questions.length}%` }} />
    </div>
    <div className="flip-stage">
      <article key={`${current.id}-${back ? "back" : "front"}`} className={`panel study-card ${back ? "card-back" : "card-front"}`}>
        <div className="study-meta">
          <div><span className="tag">{current.topic}</span>{current.level && <span className="tag level-tag">{current.level}</span>}
            {current.sections.map((section) => <span className="tag section-tag" key={section}>{section}</span>)}
            {current.reviewedBy && <span className="tag reviewer-tag">Reviewed by {current.reviewedBy}</span>}</div>
          <div className="study-flags">
            <Bookmark active={current.reviewed} busy={saving !== null} onClick={() => void update({ action: "review", reviewed: !current.reviewed })} />
            <ErrorFlag active={current.errorFlagged} busy={saving !== null} onClick={() => void update({ action: "flagError", errorFlagged: !current.errorFlagged })} />
          </div>
        </div>
        <p className="eyebrow">{back ? "BACK / ANSWERS" : "FRONT / QUESTION"}</p>
        {current.image && <Image className="question-image" src={current.image} alt="Question illustration" width={1280} height={720} unoptimized />}
        {current.videoUrl && <video className="question-video" src={current.videoUrl} controls preload="metadata">Your browser cannot play this video.</video>}
        {current.mainQuestion?.trim() && <details className="main-question" key={current.id}>
          <summary>MainQuestion</summary><p>{current.mainQuestion}</p>
        </details>}
        <h1 className="study-question" ref={heading} tabIndex={-1}>{questionText(current.question, current.topic === "Japanese")}</h1>
        {back && result ? <>

          <p className={`result-banner ${result.correct ? "right" : "wrong"}`}>
            <Icon name={result.correct ? "check" : "close"} size={19} />
            {result.correct ? "Correct!" : selected.length ? "Not quite. See the correct answers below." : "You did not select an answer."}
          </p>
          <ul className="possible-answers reveal-answers">
            {current.answers.map((answer, i) => {
              const key = result.answers.find((item) => item.id === answer.id);
              const picked = selected.includes(answer.id);
              return <li key={answer.id} className={`answer-option${key?.correct ? " correct-option" : picked ? " incorrect-option" : ""}`}>
                <span className="answer-letter">{letters[i]}</span>
                <div><span className="answer-text">{answer.text}</span>
                  {(key?.correct || picked) && <span className="answer-status">
                    {key?.correct ? "Correct answer" : "Incorrect"}{picked ? " · Your selection" : ""}
                  </span>}
                  {key?.note && <p className="answer-note"><strong>Note:</strong> {key.note}</p>}</div>
                {key?.correct ? <Icon name="check" size={18} /> : picked ? <Icon name="close" size={18} /> : null}
              </li>;
            })}
          </ul>
          <div className="study-tools">
            <div>
              <p className="field-label">How difficult was this question?</p>
              <div className="rating-group">
                {DIFFICULTIES.map((level) => <button className={`rating ${level}`} key={level}
                  aria-pressed={current.difficulty === level} disabled={saving !== null}
                  onClick={() => void update({ action: "rate", difficulty: level })}>{labels[level]}</button>)}
              </div>
            </div>
            <div className="ai-tools">
              {current.notes && <button className="button secondary small" aria-expanded={showNotes} aria-controls={`question-notes-${current.id}`} onClick={() => setShowNotes((visible) => !visible)}>
                <Icon name={showNotes ? "minus" : "file"} size={16} /> {showNotes ? "Hide notes" : "Show notes"}
              </button>}
              {aiProviders.length > 1 && <label className="field ai-provider">
                <span className="field-label">AI provider</span>
                <select value={provider ?? ""} onChange={(event) => setChoice(event.target.value as AiProvider)}>
                  {aiProviders.map((option) => <option value={option} key={option}>{providerNames[option]}</option>)}
                </select>
              </label>}
              <button className="button secondary small ask-ai" disabled={!provider || explanation?.loading || Boolean(explanation?.text)}
                title={provider ? providerNames[provider] : "AI is not configured on the server."} onClick={() => void askAi()}>
                <Icon name="spark" size={16} /> {explanation?.loading ? "Getting explanation…" : "Explain with AI"}
              </button>
            </div>
          </div>
          {showNotes && current.notes && <div className="question-notes" id={`question-notes-${current.id}`}><p className="field-label">Notes</p><p>{current.notes}</p></div>}
          {!provider && <p className="ai-hint">AI is not configured.</p>}
          {explanation?.error && <Notice error>{explanation.error}</Notice>}
          {explanation?.text && provider && <div className="ai-explanation" role="status"><h2><Icon name="spark" size={16} /> Explanation from AI</h2><p>{explanation.text}</p></div>}
          <div className="question-comment">
            <label className="field-label" htmlFor={`question-comment-${current.id}`}>Personal comment</label>
            <textarea id={`question-comment-${current.id}`} value={commentDraft} maxLength={MAX_COMMENT_LENGTH} disabled={commentBusy}
              aria-describedby={`${commentStatusId}${commentErrors[current.id] ? ` ${commentErrorId}` : ""}`}
              placeholder="Add a note for yourself about this question."
              onChange={(event) => updateCommentDraft(current.id, event.target.value)} />
            <div className="comment-meta">
              <span>{commentDraft.length} / {MAX_COMMENT_LENGTH}</span>
              <div className="comment-actions">
                <button className="button secondary small" disabled={commentBusy} onClick={() => void saveComment()}>
                  {commentBusy ? "Saving comment…" : "Save comment"}
                </button>
                <button className="text-button comment-clear" disabled={commentBusy || !commentDraft}
                  onClick={() => {
                    updateCommentDraft(current.id, "");
                    setCommentStatus((previous) => ({ ...previous, [current.id]: "Comment cleared. Save comment to remove it." }));
                  }}>Clear</button>
              </div>
            </div>
            <p className="comment-status" id={commentStatusId} role="status" aria-live="polite">{commentStatus[current.id]}</p>
            {commentErrors[current.id] && <p className="comment-error" id={commentErrorId} role="alert">{commentErrors[current.id]}</p>}
          </div>
        </> : <fieldset className="possible-answers">
          <legend>{current.type === "single" ? "Choose one answer." : "Choose all correct answers."}</legend>
          {current.answers.map((answer, i) => {
            const picked = selected.includes(answer.id);
            return <label key={answer.id} className={`answer-option${picked ? " selected-option" : ""}${result ? " locked-option" : ""}`}>
              <input type={current.type === "single" ? "radio" : "checkbox"} name={`quiz-${current.id}`}
                checked={picked} disabled={Boolean(result) || grading} onChange={() => choose(answer.id)} />
              <span className="answer-letter">{letters[i]}</span>
              <span className="answer-text">{answer.text}</span>
              <span className={`pick-indicator ${current.type}`} aria-hidden="true">{picked && <Icon name="check" size={13} />}</span>
            </label>;
          })}
        </fieldset>}
        {error && <Notice error>{error}</Notice>}
        <div className="study-card-footer">
          <button className={`button ${back ? "secondary" : "primary"}`} disabled={grading || (!result && selected.length === 0)}
            onClick={() => {
              if (!result) { void submit(false); return; }
              setFront(back);
              window.scrollTo(0, 0);
            }}>
            <Icon name="flip" size={17} /> {grading ? "Grading…" : back ? "Show question" : "Reveal answers"}
          </button>
        </div>
        {back && provider && result?.chatProof && <QuestionChat chat={chat} providerName={providerNames[provider]} />}
      </article>
    </div>
    <div className="session-nav">
      <div>{index > 0 && <button className="icon-button nav-arrow" aria-label="Previous question" title="Previous question" disabled={grading} onClick={() => move(index - 1)}><Icon name="arrowLeft" /></button>}</div>
      <div className="session-dots" aria-hidden="true">{questions.length <= MAX_NAV_DOTS && questions.map(({ id }, i) =>
        <span key={id} className={i === index ? "current" : progress[id]?.result ? "done" : ""} />)}</div>
      <div>{!last ? <button className="icon-button nav-arrow" aria-label="Next question" title="Next question" disabled={grading} onClick={() => move(index + 1)}><Icon name="arrowRight" /></button>
        : <button className="button primary" disabled={grading} onClick={() => inspecting ? setInspecting(false) : void submit(true)}>
          <Icon name="check" size={17} /> {inspecting ? "Results" : "Finish round"}
        </button>}</div>
    </div>
  </section>;
}
