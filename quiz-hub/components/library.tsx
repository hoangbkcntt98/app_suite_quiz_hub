"use client";

import Image from "next/image";
import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import {
  DIFFICULTIES, MAX_ANSWERS, MAX_IMPORT_BYTES, MAX_QUESTION_IMAGE_BYTES, MAX_REVIEW_QUESTIONS, QUESTION_PAGE_SIZE, lastQuestionPageOffset,
  type AnswerInput, type Difficulty, type QuestionPage, type QuestionSummary, type QuestionType, type SectionPrompt, type Topic, type TopicLevel,
} from "@/lib/types";
import { LevelSections } from "./level-sections";
import { QuestionSectionEditor } from "./question-sections";
import { BrowsePrompt, SectionPromptEditor, TestPrompt } from "./section-prompts";
import {
  api, basePath, Bookmark, countLabel, DeleteButton, Empty, errorMessage, Field, Icon, labels, letters, levelFilter, LevelSelect, Notice, SectionHeading,
  validLevel, type DeleteControls,
} from "./ui";

type ChooseTopic = (id: number, levelId?: number) => void;

function TopicLevels({ topic, refresh, onChoose, onManageQuestions, deletion }: {
  topic: Topic; refresh: () => void; onChoose: ChooseTopic; onManageQuestions: ChooseTopic; deletion: DeleteControls;
}) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [editing, setEditing] = useState<number | null>(null);
  const [editName, setEditName] = useState("");

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setSuccess("");
    try {
      const level = await api<TopicLevel>({ action: "level", topicId: topic.id, name });
      setName("");
      setSuccess(`Added “${level.name}”.`);
      refresh();
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  async function update(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true); setError(""); setSuccess("");
    try {
      await api({ action: "updateLevel", topicId: topic.id, id: editing, name: editName });
      setEditing(null); setSuccess("Updated successfully."); refresh();
    } catch (error) { setError(errorMessage(error)); } finally { setBusy(false); }
  }

  return <div className="topic-levels">
    <span className="field-label">Levels and certifications</span>
    {topic.levels.length > 0 ? <ul className="topic-level-list">{topic.levels.map((level) => <li key={level.id}>
      <div className="topic-level-actions">
        {editing === level.id ? <form className="inline-edit" onSubmit={update}>
          <input autoFocus required maxLength={80} value={editName} onChange={(event) => setEditName(event.target.value)} aria-label="Level or certification name" />
          <button type="submit" className="icon-button compact" disabled={busy || !editName.trim()} aria-label="Save level or certification"><Icon name="check" size={16} /></button>
          <button type="button" className="icon-button compact" disabled={busy} aria-label="Cancel editing" onClick={() => setEditing(null)}><Icon name="close" size={16} /></button>
        </form> : <>
          <button type="button" className="tag level-tag" onClick={() => onChoose(topic.id, level.id)}>{level.name} · {countLabel(level.count, "question")}</button>
          <button type="button" className="icon-button compact" aria-label={`Edit certification "${level.name}"`} onClick={() => { setEditName(level.name); setEditing(level.id); }}><Icon name="file" size={15} /></button>
        </>}
        <DeleteButton controls={deletion} target={{
          input: { action: "deleteLevel", topicId: topic.id, id: level.id },
          name: `“${level.name}” from the topic “${topic.name}”`,
          impact: "Its sections will also be deleted. The questions will stay in this topic and become unassigned.",
        }} />
      </div>
      <LevelSections topicId={topic.id} levelId={level.id} levelName={level.name} deletion={deletion}
        onManageQuestions={() => onManageQuestions(topic.id, level.id)} />
    </li>)}</ul> : <p className="muted">No levels or certifications yet.</p>}
    <details>
      <summary>Add a level or certification</summary>
      <form className="form-stack tight" onSubmit={save}>
        <Field label="Level or certification name"><input required value={name} maxLength={80}
          onChange={(event) => setName(event.target.value)} placeholder="For example: N1 or Cloud Practitioner" /></Field>
        <button className="button secondary small fit" disabled={busy || !name.trim()}>
          <Icon name="plus" size={16} /> {busy ? "Saving…" : "Save"}
        </button>
        {error && <Notice error>{error}</Notice>}
        {success && <Notice>{success}</Notice>}
      </form>
    </details>
  </div>;
}

export function TopicsPanel({ topics, refresh, onChoose, onManageQuestions, deletion }: {
  topics: Topic[]; refresh: () => void; onChoose: ChooseTopic; onManageQuestions: ChooseTopic; deletion: DeleteControls;
}) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [editTopic, setEditTopic] = useState<Topic | null>(null);
  const [editTopicName, setEditTopicName] = useState("");

  async function updateTopic(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editTopic) return;
    setBusy(true); setError(""); setSuccess("");
    try {
      await api({ action: "updateTopic", id: editTopic.id, name: editTopicName });
      setEditTopic(null); setSuccess("Topic updated successfully."); refresh();
    } catch (error) { setError(errorMessage(error)); } finally { setBusy(false); }
  }

  async function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setSuccess("");
    try {
      const topic = await api<{ name: string }>({ action: "topic", name });
      setName("");
      setSuccess(`Created the topic “${topic.name}”.`);
      refresh();
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  return <>
    <SectionHeading index="02 / TOPIC LIST" title="Topics" subtitle="Organize questions by topic and level or certification. For example: JLPT → N1, N2 or AWS → Cloud Practitioner." />
    <div className="library-grid">
      <section className="panel form-stack">
        <h2>Create a topic</h2>
        <form className="form-stack" onSubmit={add}>
          <Field label="Topic name"><input value={name} onChange={(event) => setName(event.target.value)} required maxLength={80} placeholder="For example: Databricks" /></Field>
          {error && <Notice error>{error}</Notice>}
          {success && <Notice>{success}</Notice>}
          <button className="button primary fit" disabled={busy || !name.trim()}><Icon name="plus" size={17} /> {busy ? "Creating…" : "Add topic"}</button>
        </form>
      </section>
      <section className="panel">
        <div className="panel-title"><h2>All topics</h2><span className="tag">{countLabel(topics.length, "topic")}</span></div>
        {topics.length ? <ul className="topic-list">{topics.map((topic, index) => <li key={topic.id}>
          <div className="topic-row-actions">
            <button className="topic-row" onClick={() => onChoose(topic.id)}>
              <span className="topic-number">{String(index + 1).padStart(2, "0")}</span>
              <span className="topic-name">{topic.name}<small>{countLabel(topic.count, "question")} · {topic.reviews} saved</small></span>
              <Icon name="arrowRight" size={19} />
            </button>
            <div className="topic-actions">
              {editTopic?.id === topic.id ? <form className="inline-edit" onSubmit={updateTopic}>
              <input autoFocus required maxLength={80} value={editTopicName} onChange={(event) => setEditTopicName(event.target.value)} aria-label="Topic name" />
              <button type="submit" className="icon-button compact" disabled={busy || !editTopicName.trim()} aria-label="Save topic"><Icon name="check" size={16} /></button>
              <button type="button" className="icon-button compact" disabled={busy} aria-label="Cancel editing" onClick={() => setEditTopic(null)}><Icon name="close" size={16} /></button>
            </form> : <button type="button" className="icon-button compact" aria-label={`Edit topic "${topic.name}"`} onClick={() => { setEditTopic(topic); setEditTopicName(topic.name); }}><Icon name="file" size={15} /></button>}
            <DeleteButton controls={deletion} target={{
              input: { action: "deleteTopic", id: topic.id },
              name: `the topic “${topic.name}”`,
              impact: "This will also delete all levels, certifications, sections, questions, answers, and saved explanations in this topic.",
            }} />
            </div>
          </div>
          <TopicLevels topic={topic} refresh={refresh} onChoose={onChoose} onManageQuestions={onManageQuestions} deletion={deletion} />
        </li>)}</ul> : <Empty icon="topics" title="No topics yet"><p>Create your first topic or import a file that includes topic names.</p></Empty>}
      </section>
    </div>
  </>;
}

const blanks = (length = 2): AnswerInput[] => Array.from({ length }, () => ({ text: "", correct: false, note: "" }));
const questionImageTypes = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);

function readImage(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => typeof reader.result === "string" ? resolve(reader.result) : reject(new Error("Could not read the image."));
    reader.onerror = () => reject(new Error("Could not read the image."));
    reader.readAsDataURL(file);
  });
}

function QuestionForm({ topics, initialTopic, initialLevel, refresh, onTopics, editingPrompts }: {
  topics: Topic[]; initialTopic: string; initialLevel: string; refresh: () => void; onTopics: () => void; editingPrompts: boolean;
}) {
  const [selectedTopic, setTopicId] = useState(initialTopic);
  const [levelId, setLevelId] = useState(initialLevel);
  const [type, setType] = useState<QuestionType>("single");
  const [question, setQuestion] = useState("");
  const [writingPrompt, setWritingPrompt] = useState<SectionPrompt | null>(null);
  const [mainQuestion, setMainQuestion] = useState("");
  const [image, setImage] = useState("");
  const [imagePrompt, setImagePrompt] = useState("");
  const [videoPrompt, setVideoPrompt] = useState("");
  const [videoUrl, setVideoUrl] = useState("");
  const [answers, setAnswers] = useState(blanks);
  const [busy, setBusy] = useState(false);
  const [mediaBusy, setMediaBusy] = useState<"image" | "video" | null>(null);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const imageInput = useRef<HTMLInputElement>(null);
  const selected = topics.find((item) => String(item.id) === selectedTopic);
  const topic = selected ?? topics[0];
  const topicId = String(topic?.id ?? "");
  const activeLevel = selectedTopic && !selected ? "" : validLevel(topic, levelId);
  if ((!selected && selectedTopic) || activeLevel !== levelId) {
    setTopicId(selected ? selectedTopic : "");
    setLevelId(activeLevel);
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setSuccess("");
    if (!topicId || !levelId) { setError("Select a topic and a level or certification before saving the question."); return; }
    setBusy(true);
    try {
      await api({
        action: "create", topicId: Number(topicId), levelId: Number(levelId),
        question: { type, question, mainQuestion, image: image || undefined, imagePrompt: imagePrompt || undefined,
          videoPrompt: videoPrompt || undefined, videoUrl: videoUrl || undefined, answers },
      });
      setQuestion("");
      setWritingPrompt(null);
      setMainQuestion("");
      setImage("");
      setImagePrompt("");
      setVideoPrompt("");
      setVideoUrl("");
      if (imageInput.current) imageInput.current.value = "";
      setAnswers(blanks());
      setSuccess("Question saved to the question bank.");
      refresh();
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  async function selectImage(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setError("");
    if (!questionImageTypes.has(file.type)) {
      setError("Choose a PNG, JPEG, GIF, or WebP image.");
      return;
    }
    if (file.size > MAX_QUESTION_IMAGE_BYTES) {
      setError("Images must be 1 MB or smaller.");
      return;
    }
    try {
      setImage(await readImage(file));
    } catch (error) {
      setError(errorMessage(error));
    }
  }

  async function generateImage() {
    if (!imagePrompt.trim()) { setError("Enter an image prompt first."); return; }
    setError(""); setSuccess(""); setMediaBusy("image");
    try {
      const result = await api<{ image: string }>({ action: "generateImage", prompt: imagePrompt });
      setImage(result.image);
      setSuccess("Image generated. Review it, then save the question.");
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      setMediaBusy(null);
    }
  }

  async function generateVideo() {
    if (!videoPrompt.trim()) { setError("Enter a video prompt first."); return; }
    setError(""); setSuccess(""); setMediaBusy("video");
    try {
      const result = await api<{ videoUrl: string }>({ action: "generateVideo", prompt: videoPrompt });
      setVideoUrl(result.videoUrl);
      setSuccess("Video generated. Review it, then save the question.");
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      setMediaBusy(null);
    }
  }

  if (!topics.length) return <Empty icon="topics" title="Create a topic first">
    <p>Every question belongs to a topic.</p>
    <button className="button secondary" onClick={onTopics}>Go to topics <Icon name="arrowRight" size={17} /></button>
  </Empty>;

  const classification = <>
    <div className="field-grid">
      <Field label="Topic"><select value={topicId} onChange={(event) => { setTopicId(event.target.value); setLevelId(""); }} required>
        <option value="" disabled>Select a topic</option>
        {topics.map((topic) => <option key={topic.id} value={topic.id}>{topic.name}</option>)}
      </select></Field>
      <LevelSelect topic={topic} value={levelId} onChange={setLevelId} required
        disabled={!topic?.levels.length} placeholder={topic?.levels.length ? "Select a level or certification" : "No levels or certifications yet"} />
    </div>
    {!topic?.levels.length && <p className="play-hint">This topic has no levels or certifications yet.{" "}
      <button className="inline-link" type="button" onClick={onTopics}>Add one in Topics</button></p>}
  </>;
  if (editingPrompts) return <div className="form-stack">
    {classification}
    {activeLevel
      ? <SectionPromptEditor key={`${topicId}:${activeLevel}`} topics={topics} topicId={Number(topicId)} levelId={Number(activeLevel)} onTopics={onTopics} />
      : !!topic?.levels.length && <p className="muted">Choose a level or certification to edit its section prompts.</p>}
  </div>;

  return <form className="form-stack" onSubmit={save}>
    {classification}
    <div className="form-stack tight">
      <BrowsePrompt topics={topics} topicId={Number(topicId)} levelId={Number(activeLevel)} onPick={setWritingPrompt} disabled={busy} />
      {writingPrompt && <>
        <Field label={`Writing prompt: ${writingPrompt.sectionName}`} hint="For reference only. Not included in the saved question.">
          <textarea readOnly rows={4} value={writingPrompt.prompt} />
        </Field>
        <TestPrompt key={writingPrompt.id} prompt={writingPrompt.prompt} />
        <button type="button" className="inline-link fit" onClick={() => setWritingPrompt(null)}>Remove from draft</button>
      </>}
    </div>
    <Field label="Question type"><select value={type} onChange={(event) => {
        const next = event.target.value as QuestionType;
        setType(next);
        if (next === "single") setAnswers((previous) => previous.map((answer, index) => ({
          ...answer, correct: index === previous.findIndex((item) => item.correct),
        })));
      }}>
        <option value="single">One correct answer</option><option value="multiple">Multiple correct answers</option>
    </select></Field>
    <Field label="Main question (optional)"><textarea maxLength={20000} rows={5} value={mainQuestion}
      onChange={(event) => setMainQuestion(event.target.value)} placeholder="Shared passage or context…" /></Field>
    <Field label="Image (optional)" hint="PNG, JPEG, GIF, or WebP; up to 1 MB.">
      <input ref={imageInput} type="file" accept="image/png,image/jpeg,image/gif,image/webp" onChange={(event) => void selectImage(event)} />
    </Field>
    <Field label="Image prompt (optional)" hint="Generate an image with the configured media model.">
      <textarea maxLength={4000} rows={3} value={imagePrompt} disabled={mediaBusy !== null}
        onChange={(event) => setImagePrompt(event.target.value)} placeholder="For example: A Shiba Inu wearing a space helmet" />
    </Field>
    <button type="button" className="button secondary small fit" disabled={mediaBusy !== null || !imagePrompt.trim()}
      onClick={() => void generateImage()}><Icon name="spark" size={16} /> {mediaBusy === "image" ? "Generating image…" : "Generate image"}</button>
    {image && <div className="question-image-preview">
      <Image src={image} alt="Question image preview" width={1280} height={720} unoptimized />
      <button type="button" className="icon-button danger compact" aria-label="Remove image" title="Remove image"
        onClick={() => setImage("")}><Icon name="trash" size={16} /></button>
    </div>}
    <Field label="Video prompt (optional)" hint="Video generation can take up to two minutes.">
      <textarea maxLength={4000} rows={3} value={videoPrompt} disabled={mediaBusy !== null}
        onChange={(event) => setVideoPrompt(event.target.value)} placeholder="For example: A kitten walking through a library" />
    </Field>
    <button type="button" className="button secondary small fit" disabled={mediaBusy !== null || !videoPrompt.trim()}
      onClick={() => void generateVideo()}><Icon name="spark" size={16} /> {mediaBusy === "video" ? "Generating video…" : "Generate video"}</button>
    {videoUrl && <div className="question-video-preview">
      <video src={videoUrl} controls preload="metadata">Your browser cannot play this video.</video>
      <button type="button" className="icon-button danger compact" aria-label="Remove video" title="Remove video"
        onClick={() => setVideoUrl("")}><Icon name="trash" size={16} /></button>
    </div>}
    <Field label="Question"><textarea required maxLength={2000} rows={3} value={question}
      onChange={(event) => setQuestion(event.target.value)} placeholder="Enter your question…" /></Field>
    <fieldset className="edit-answers">
      <legend>Correct answers</legend>
      <p className="muted">{type === "single" ? "Mark exactly one option as correct." : "Mark at least two options as correct."} Notes are optional.</p>
      {answers.map((answer, index) => <div className="edit-answer" key={index}>
        <label className="answer-check">
          <input type={type === "single" ? "radio" : "checkbox"} name="correct-answers" checked={answer.correct}
            aria-label={`Mark option ${letters[index]} as correct`}
            onChange={() => setAnswers((previous) => previous.map((item, i) => ({
              ...item, correct: type === "single" ? i === index : i === index ? !item.correct : item.correct,
            })))} />
          <span>{letters[index]}</span>
        </label>
        <div className="answer-fields">
          <input required maxLength={1000} aria-label={`Answer ${letters[index]}`} placeholder={`Answer ${letters[index]}`}
            value={answer.text} onChange={(event) => setAnswers((previous) => previous.map((item, i) => i === index ? { ...item, text: event.target.value } : item))} />
          <textarea className="note-input" rows={1} maxLength={2000} aria-label={`Note for answer ${letters[index]}`} placeholder="Note (optional)"
            value={answer.note} onChange={(event) => setAnswers((previous) => previous.map((item, i) => i === index ? { ...item, note: event.target.value } : item))} />
        </div>
        <button className="icon-button compact" type="button" disabled={answers.length <= 2} aria-label={`Remove answer ${letters[index]}`}
          onClick={() => setAnswers((previous) => previous.filter((_, i) => i !== index))}><Icon name="close" size={16} /></button>
      </div>)}
      <button type="button" className="button secondary small" disabled={answers.length >= MAX_ANSWERS}
        onClick={() => setAnswers((previous) => [...previous, ...blanks(1)])}><Icon name="plus" size={16} /> Add an answer</button>
    </fieldset>
    {error && <Notice error>{error}</Notice>}
    {success && <Notice>{success}</Notice>}
    <button className="button primary fit" disabled={busy || mediaBusy !== null || !levelId}><Icon name="check" size={18} /> {busy ? "Saving…" : "Save question"}</button>
  </form>;
}

function ImportForm({ topics, initialTopic, initialLevel, refresh }: {
  topics: Topic[]; initialTopic: string; initialLevel: string; refresh: () => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [defaultTopic, setDefaultTopic] = useState(initialTopic);
  const [defaultLevel, setDefaultLevel] = useState(initialLevel);
  const [uploadCount, setUploadCount] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const topic = topics.find((item) => String(item.id) === defaultTopic);
  const activeLevel = validLevel(topic, defaultLevel);
  if ((!topic && defaultTopic) || activeLevel !== defaultLevel) {
    setDefaultTopic(topic ? defaultTopic : "");
    setDefaultLevel(activeLevel);
  }

  async function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setSuccess("");
    if (!file) { setError("Choose a JSON or CSV file."); return; }
    const format = file.name.toLowerCase().split(".").at(-1);
    if (format !== "json" && format !== "csv") { setError("Only .json and .csv files are supported."); return; }
    if (file.size > MAX_IMPORT_BYTES) { setError("Files must be 1 MB or smaller."); return; }
    setBusy(true);
    try {
      const result = await api<{ count: number; newTopics: number; newLevels: number }>({
        action: "import", format, source: await file.text(), defaultTopicId: defaultTopic ? Number(defaultTopic) : undefined,
        defaultLevelId: defaultLevel ? Number(defaultLevel) : undefined,
      });
      const created = [result.newTopics && countLabel(result.newTopics, "topic"),
        result.newLevels && countLabel(result.newLevels, "level or certification", "levels or certifications")].filter(Boolean);
      setSuccess(`Imported ${countLabel(result.count, "question")}${created.length ? ` and created ${created.join(" and ")}` : ""}.`);
      setFile(null);
      setUploadCount((count) => count + 1);
      refresh();
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  return <form className="form-stack" onSubmit={upload}>
    <div className="import-help">
      <p>Import up to <strong>500 questions</strong> per file (1 MB). Topics, levels, and certifications listed in the file are created automatically.</p>
      <div className="template-links">
        <a download href={`${basePath}/quiz-template.json`}><Icon name="file" size={16} /> JSON template</a>
        <a download href={`${basePath}/quiz-template.csv`}><Icon name="file" size={16} /> CSV template</a>
      </div>
    </div>
    <Field label="Default topic" hint="Used when a question in the file has no topic."><select value={defaultTopic}
      onChange={(event) => { setDefaultTopic(event.target.value); setDefaultLevel(""); }}>
      <option value="">Use topics from the file</option>
      {topics.map((topic) => <option key={topic.id} value={topic.id}>{topic.name}</option>)}
    </select></Field>
    {defaultTopic && <LevelSelect topic={topic} value={defaultLevel}
      onChange={setDefaultLevel} label="Default level or certification" placeholder="Use levels from the file" />}
    <label className="upload-zone">
      <Icon name="upload" size={25} />
      <span>{file?.name ?? "Choose a CSV or JSON file"}</span>
      <input key={uploadCount} type="file" accept=".csv,.json,application/json,text/csv" aria-label="Question import file" required
        onChange={(event) => setFile(event.target.files?.[0] ?? null)} />
    </label>
    {error && <Notice error>{error}</Notice>}
    {success && <Notice>{success}</Notice>}
    <button className="button primary fit" disabled={busy || !file}><Icon name="upload" size={17} /> {busy ? "Importing…" : "Import questions"}</button>
  </form>;
}

export type BankMode = "create" | "prompts" | "import" | "sections";

export function BankPanel({ topics, defaultTopic, defaultLevel, initialMode, version, refresh, open, onTopics, deletion }: {
  topics: Topic[]; defaultTopic: string; defaultLevel: string; initialMode: BankMode; version: number; refresh: () => void;
  open: (id: number) => Promise<void>; onTopics: () => void; deletion: DeleteControls;
}) {
  const [mode, setMode] = useState(initialMode);
  return <>
    <SectionHeading index="03 / QUESTION BANK" title="Question Bank" subtitle="Create or import questions and manage their section assignments." />
    <div className="library-grid bank-grid">
      <section className="panel">
        <div className="segmented" aria-label="Question Bank tools">
          <button type="button" aria-pressed={mode === "create"} onClick={() => setMode("create")}><Icon name="plus" size={16} /> Create a question</button>
          <button type="button" aria-pressed={mode === "prompts"} onClick={() => setMode("prompts")}><Icon name="file" size={16} /> Create Prompt For Section</button>
          <button type="button" aria-pressed={mode === "import"} onClick={() => setMode("import")}><Icon name="upload" size={16} /> Import from a file</button>
          <button type="button" aria-pressed={mode === "sections"} onClick={() => setMode("sections")}><Icon name="bank" size={16} /> Section assignments</button>
        </div>
        {mode === "create" || mode === "prompts" ? <QuestionForm topics={topics} initialTopic={defaultTopic} initialLevel={defaultLevel}
          refresh={refresh} onTopics={onTopics} editingPrompts={mode === "prompts"} />
          : mode === "import" ? <ImportForm topics={topics} initialTopic={defaultTopic} initialLevel={defaultLevel} refresh={refresh} />
            : <p className="muted">Find a question in Saved questions and open <strong>Manage section assignments</strong>. A question can belong to several sections in its level or certification.</p>}
      </section>
      <section className="panel">
        <div className="panel-title"><h2>Saved questions</h2><Icon name="bank" size={22} /></div>
        <QuestionList topics={topics} initialTopic={defaultTopic} initialLevel={defaultLevel} version={version} open={open} refresh={refresh} deletion={deletion} scrollList />
      </section>
    </div>
  </>;
}

function QuestionLevelEditor({ item, topic, onSave }: {
  item: QuestionSummary; topic?: Topic; onSave: (levelId: number) => void;
}) {
  const [level, setLevel] = useState(item.levelId?.toString() ?? "");
  const activeLevel = validLevel(topic, level);
  if (activeLevel !== level) setLevel(activeLevel);
  if (!topic?.levels.length) return <p className="play-hint">Add a level or certification to this topic first.</p>;
  return <form className="form-stack tight" onSubmit={(event) => { event.preventDefault(); if (level) onSave(Number(level)); }}>
    <div className="level-editor">
      <LevelSelect topic={topic} value={level} onChange={setLevel} required placeholder="Select a level or certification" />
      <button className="button secondary small" disabled={!level || Number(level) === item.levelId}>Save changes</button>
    </div>
    {item.levelId !== null && <p className="muted">Moving this question removes its section assignments in the previous level or certification.</p>}
  </form>;
}

type PlayReview = (count: number, topicId?: number, difficulty?: Difficulty, levelId?: number | null) => Promise<void>;

function QuestionList({ topics, initialTopic = "", initialLevel = "", reviewOnly = false, version, open, refresh, playReview, deletion, scrollList = false }: {
  topics: Topic[]; initialTopic?: string; initialLevel?: string; reviewOnly?: boolean; scrollList?: boolean; version: number;
  open: (id: number) => Promise<void>; refresh: () => void; playReview?: PlayReview; deletion?: DeleteControls;
}) {
  const [topic, setTopic] = useState(initialTopic);
  const [level, setLevel] = useState(initialLevel);
  const [difficulty, setDifficulty] = useState<Difficulty | "">("");
  const [search, setSearch] = useState("");
  const [offset, setOffset] = useState(0);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<number | "play" | null>(null);
  const [editingLevel, setEditingLevel] = useState<number | null>(null);
  const [count, setCount] = useState(1);
  const selectedTopic = topics.find((item) => String(item.id) === topic);
  const activeTopic = selectedTopic ? topic : "";
  const activeLevel = validLevel(selectedTopic, level, activeTopic === topic);
  if (activeTopic !== topic || activeLevel !== level) {
    setTopic(activeTopic);
    setLevel(activeLevel);
    setOffset(0);
    setCount(1);
    setEditingLevel(null);
  }

  const request = useMemo(() => ({ version, input: {
    action: "list", topicId: activeTopic ? Number(activeTopic) : undefined, levelId: levelFilter(activeLevel),
    difficulty: difficulty || undefined, reviewOnly, search, offset,
  } }), [version, activeTopic, activeLevel, difficulty, reviewOnly, search, offset]);
  const [result, setResult] = useState<{ request: typeof request; list?: QuestionPage; error?: string }>();
  const current = result?.request === request ? result : undefined;
  const list = current?.list;
  const loading = !current;

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      api<QuestionPage>(request.input, controller.signal)
        .then((next) => {
          if (controller.signal.aborted) return;
          const lastOffset = lastQuestionPageOffset(next.total);
          if (request.input.offset > lastOffset) setOffset(lastOffset);
          else setResult({ request, list: next });
        })
        .catch((error) => { if (!controller.signal.aborted) setResult({ request, error: errorMessage(error) }); });
    }, request.input.search ? 200 : 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [request]);

  async function run(id: number | "play", action: () => Promise<void>) {
    setBusy(id);
    setError("");
    try { await action(); } catch (error) { setError(errorMessage(error)); }
    finally { setBusy(null); }
  }

  const available = Math.min(list?.total ?? 0, MAX_REVIEW_QUESTIONS);
  const activeCount = Math.min(count, available);

  const questionList = list && list.items.length > 0 && <ul className="question-list" role={scrollList ? "list" : undefined} aria-busy={loading}>
      {list.items.map((item) => <li key={item.id}>
        <div className="question-row">
          <button className="question-link" disabled={busy !== null} onClick={() => void run(item.id, () => open(item.id))}>
            <span className="question-meta"><span>{item.topic}</span><span className="tag level-tag">{item.level ?? "Unassigned"}</span>
              <span>{item.type === "single" ? "Single answer" : "Multiple answers"}</span>
              {item.difficulty && <span className={`difficulty ${item.difficulty}`}>{labels[item.difficulty]}</span>}</span>
            <span className="question-link-title">{item.question}</span>
          </button>
          <Bookmark active={item.reviewed} busy={busy !== null} onClick={() => void run(item.id, async () => {
            await api({ action: "review", id: item.id, reviewed: !item.reviewed });
            refresh();
          })} />
          {deletion && <DeleteButton controls={{ ...deletion, disabled: deletion.disabled || busy !== null }} target={{
            input: { action: "deleteQuestion", topicId: item.topicId, id: item.id },
            name: `question #${item.id}, “${item.question},” from the topic “${item.topic}”`,
            impact: "Only this question, its answers, its saved explanations, and its assignments will be deleted.",
          }} />}
        </div>
        {!reviewOnly && <button className="inline-link level-edit-toggle" type="button" disabled={busy !== null}
          aria-expanded={editingLevel === item.id} onClick={() => setEditingLevel(editingLevel === item.id ? null : item.id)}>
          {editingLevel === item.id ? "Close editor" : item.levelId ? "Change level or certification" : "Assign a level or certification"}
        </button>}
        {!reviewOnly && editingLevel === item.id && <QuestionLevelEditor item={item} topic={topics.find((entry) => entry.id === item.topicId)}
          onSave={(levelId) => { if (busy === null) void run(item.id, async () => {
            await api({ action: "assignLevel", id: item.id, levelId });
            setEditingLevel(null);
            refresh();
          }); }} />}
        {!reviewOnly && item.levelId !== null && <QuestionSectionEditor key={`${item.topicId}:${item.levelId}`}
          topicId={item.topicId} levelId={item.levelId} questionId={item.id} disabled={busy !== null || !!deletion?.disabled} />}
      </li>)}
    </ul>;

  return <div className="form-stack">
    <div className={reviewOnly ? "field-grid review-filters" : "form-stack tight"}>
      <Field label="Filter by topic"><select value={topic} onChange={(event) => {
        setError(""); setTopic(event.target.value); setLevel(""); setEditingLevel(null); setOffset(0); setCount(1);
      }}>
        <option value="">All topics</option>
        {topics.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select></Field>
      <LevelSelect topic={selectedTopic} label="Filter by level or certification" value={level}
        includeUnassigned onChange={(value) => { setError(""); setLevel(value); setEditingLevel(null); setOffset(0); setCount(1); }} />
      {reviewOnly && <Field label="Difficulty"><select value={difficulty} onChange={(event) => { setError(""); setDifficulty(event.target.value as Difficulty | ""); setOffset(0); setCount(1); }}>
        <option value="">All difficulty levels</option>
        {DIFFICULTIES.map((level) => <option key={level} value={level}>{labels[level]}</option>)}
      </select></Field>}
      <label className="search-field"><Icon name="search" size={17} /><input aria-label="Search questions" placeholder="Search questions…" maxLength={200}
        value={search} onChange={(event) => { setError(""); setSearch(event.target.value); setOffset(0); }} /></label>
    </div>
    {current?.error && <div className="load-error">
      <Notice error>{current.error}</Notice>
      <button type="button" className="button secondary small" onClick={refresh}>Try again</button>
    </div>}
    {error && <Notice error>{error}</Notice>}
    {playReview && available > 0 && !search.trim() && <div className="review-play">
      <Field label="Questions to review"><select value={activeCount} onChange={(event) => setCount(Number(event.target.value))}>
        {Array.from({ length: available }, (_, index) => <option key={index + 1} value={index + 1}>{index + 1}</option>)}
      </select></Field>
      <button className="button primary" disabled={busy !== null || loading} onClick={() => void run("play", () =>
        playReview(activeCount, topic ? Number(topic) : undefined, difficulty || undefined, levelFilter(level)))}>
        <Icon name="play" size={17} /> {busy === "play" ? "Opening…" : "Start review"}
      </button>
    </div>}
    {loading && <p className="muted" role="status">Loading questions…</p>}
    {list?.items.length === 0 && <Empty icon={reviewOnly ? "bookmark" : "bank"} title={reviewOnly ? "No review questions found" : "No questions found"}>
      <p>{reviewOnly ? "Save questions with the bookmark button, or try different filters." : "Add questions or try different filters."}</p>
    </Empty>}
    {scrollList && questionList ? (
      <div className="bank-question-scroll" role="region" aria-label="Saved question list" tabIndex={0}>
        {questionList}
      </div>
    ) : questionList}
    {list && list.total > QUESTION_PAGE_SIZE && <div className="pagination">
      <button className="icon-button" disabled={offset === 0} aria-label="Previous page" onClick={() => setOffset(offset - QUESTION_PAGE_SIZE)}><Icon name="arrowLeft" size={17} /></button>
      <span>{offset + 1}–{Math.min(offset + QUESTION_PAGE_SIZE, list.total)} / {list.total}</span>
      <button className="icon-button" disabled={offset + QUESTION_PAGE_SIZE >= list.total} aria-label="Next page" onClick={() => setOffset(offset + QUESTION_PAGE_SIZE)}><Icon name="arrowRight" size={17} /></button>
    </div>}
  </div>;
}

export function ReviewPanel({ topics, version, refresh, open, playReview }: {
  topics: Topic[]; version: number; refresh: () => void; open: (id: number) => Promise<void>;
  playReview: PlayReview;
}) {
  return <>
    <SectionHeading index="04 / REVIEW DECK" title="Review Deck" subtitle="Revisit saved questions and filter by topic, level or certification, or difficulty." />
    <section className="panel review-panel">
      <QuestionList topics={topics} reviewOnly version={version} open={open} refresh={refresh} playReview={playReview} />
    </section>
  </>;
}
