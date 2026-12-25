"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { DIFFICULTIES, PLAY_COUNTS, type Dashboard, type Difficulty, type LevelSection, type PlayOptions, type QuizQuestion } from "@/lib/types";
import { BankPanel, ReviewPanel, TopicsPanel, type BankMode } from "./library";
import { QuizSession } from "./session";
import { ExamsPanel } from "./exams";
import { ScheduledLearning } from "./scheduled-learning";
import { api, countLabel, errorMessage, Field, Icon, labels, levelFilter, LevelSelect, Notice, validLevel, type DeleteTarget, type IconName } from "./ui";

const tabs = [
  { id: "play", label: "Play", icon: "play" },
  { id: "exams", label: "Exams", icon: "file" },
  { id: "schedule", label: "Schedule", icon: "clock" },
  { id: "topics", label: "Topics", icon: "topics" },
  { id: "bank", label: "Question Bank", icon: "bank" },
  { id: "review", label: "Review", icon: "bookmark" },
] as const;
type Tab = (typeof tabs)[number]["id"];
const empty: Dashboard = {
  topics: [], totals: { questions: 0, reviews: 0, rated: 0 }, aiEnabled: false, aiProviders: [], aiDefaultProvider: null,
  pushEnabled: false, pushPublicKey: null,
};

function Hero() {
  return <section className="hero">
    <div className="hero-content">
      <p className="eyebrow hero-kicker"><span>✦</span> YOUR COZY STUDY SPACE</p>
      <h1>Small steps.<br /><em>Big brain energy.</em></h1>
      <p>Pick a topic, flip a card, learn something new. Your little corner for curious minds.</p>
    </div>
    <div className="hero-art" aria-hidden="true">
      <span className="pixel-spark spark-one">✦</span>
      <span className="pixel-spark spark-two">+</span>
      <div className="pixel-note note-back">REVIEW<br />LATER!</div>
      <div className="pixel-note note-front"><span>Q</span><small>YOU GOT THIS!</small></div>
      <div className="pixel-computer">
        <div className="computer-top"><i /><i /><i /><span>QUIZ.EXE</span></div>
        <div className="computer-screen"><span className="pixel-face">•‿•</span><strong>READY TO LEARN?</strong><span className="screen-cursor">PRESS START _</span></div>
        <div className="computer-base"><i /><i /><i /></div>
      </div>
      <div className="pixel-keyboard"><i /><i /><i /><i /><i /><i /><i /><i /></div>
    </div>
    <span className="hero-index" aria-hidden="true">STUDY ROOM <span>01</span></span>
  </section>;
}

function QuickLink({ icon, title, detail, onClick }: { icon: IconName; title: string; detail: string; onClick: () => void }) {
  return <button className="quick-link" onClick={onClick}>
    <span className="quick-icon"><Icon name={icon} size={20} /></span>
    <span><strong>{title}</strong><small>{detail}</small></span>
    <Icon name="arrowRight" size={18} />
  </button>;
}

function DeleteDialog({ target, busy, error, cancel, submit }: {
  target: DeleteTarget; busy: boolean; error: string; cancel: () => void; submit: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    heading.current?.focus();
    return () => element?.close();
  }, []);
  return <dialog ref={dialog} className="delete-dialog panel form-stack" aria-labelledby="delete-title" aria-describedby="delete-impact"
    aria-busy={busy} onCancel={(event) => { event.preventDefault(); cancel(); }}>
    <h2 ref={heading} id="delete-title" tabIndex={-1}>Confirm deletion</h2>
    <div id="delete-impact">
      <p>Delete {target.name}?</p>
      <p>{target.impact} This cannot be undone.</p>
    </div>
    {error && <Notice error>{error}</Notice>}
    <div className="delete-actions">
      <button className="button secondary" type="button" disabled={busy} onClick={cancel}>Cancel</button>
      <button className="icon-button danger" type="button" disabled={busy} onClick={submit}
        aria-label={busy ? "Deleting" : "Confirm deletion"} title={busy ? "Deleting…" : "Confirm deletion"}>
        <Icon name={busy ? "clock" : "trash"} size={18} />
      </button>
    </div>
  </dialog>;
}

function PlayPanel({ dashboard, loading, start, navigate, openBank }: {
  dashboard: Dashboard; loading: boolean; start: (options: PlayOptions) => Promise<void>;
  navigate: (tab: Tab) => void; openBank: (mode: "create" | "import") => void;
}) {
  const [topic, setTopic] = useState("");
  const [level, setLevel] = useState("");
  const [section, setSection] = useState("");
  const [sectionAttempt, setSectionAttempt] = useState(0);
  const [count, setCount] = useState<PlayOptions["count"]>(10);
  const [difficulty, setDifficulty] = useState<Difficulty | "">("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const selectedTopic = dashboard.topics.find((item) => item.id === Number(topic));
  const unassigned = selectedTopic ? selectedTopic.count - selectedTopic.levels.reduce((sum, item) => sum + item.count, 0) : 0;
  const activeTopic = selectedTopic ? topic : "";
  const activeLevel = validLevel(selectedTopic, level, unassigned > 0);
  if (activeTopic !== topic || activeLevel !== level) {
    setTopic(activeTopic);
    setLevel(activeLevel);
    setSection("");
  }
  const levelId = levelFilter(activeLevel);
  const sectionRequest = useMemo(() => activeTopic && typeof levelId === "number"
    ? { attempt: sectionAttempt, input: { action: "listSections", topicId: Number(activeTopic), levelId } }
    : null, [activeTopic, levelId, sectionAttempt]);
  const [sectionResult, setSectionResult] = useState<{ request: typeof sectionRequest; sections?: LevelSection[]; error?: string }>();
  const currentSections = sectionResult?.request === sectionRequest ? sectionResult : undefined;
  const activeSection = currentSections?.sections?.some(({ id }) => String(id) === section) ? section : "";
  if (activeSection !== section) setSection(activeSection);
  const total = !selectedTopic ? dashboard.totals.questions : levelId === null ? unassigned
    : levelId ? selectedTopic.levels.find((item) => item.id === levelId)?.count ?? 0 : selectedTopic.count;

  useEffect(() => {
    if (!sectionRequest) return;
    const controller = new AbortController();
    api<LevelSection[]>(sectionRequest.input, controller.signal)
      .then((sections) => { if (!controller.signal.aborted) setSectionResult({ request: sectionRequest, sections }); })
      .catch((error) => { if (!controller.signal.aborted) setSectionResult({ request: sectionRequest, error: errorMessage(error) }); });
    return () => controller.abort();
  }, [sectionRequest]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!total || busy) return;
    setError("");
    setBusy(true);
    try {
      await start({
        count, topicId: activeTopic ? Number(activeTopic) : undefined, levelId,
        sectionId: activeSection ? Number(activeSection) : undefined, difficulty: difficulty || undefined,
      });
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  return <>
    <Hero />
    <div className="dashboard-grid">
      <section className="panel play-panel">
        <div className="panel-title">
          <div><p className="eyebrow">01 / QUICK PLAY</p><h2>Start a round</h2></div>
          <span className="feature-icon"><Icon name="shuffle" size={22} /></span>
        </div>
        <form className="form-stack" onSubmit={submit}>
          <Field label="Topic"><select value={activeTopic} disabled={busy}
            onChange={(event) => { setTopic(event.target.value); setLevel(""); setSection(""); setError(""); }}>
            <option value="">All topics</option>
            {dashboard.topics.map((item) => <option key={item.id} value={item.id}>{item.name} ({countLabel(item.count, "question")})</option>)}
          </select></Field>
          {selectedTopic && <LevelSelect topic={selectedTopic} value={activeLevel} includeUnassigned={unassigned > 0} counts disabled={busy}
            onChange={(value) => { setLevel(value); setSection(""); setError(""); }} />}
          {sectionRequest && !currentSections && <p className="muted" role="status">Loading sections...</p>}
          {currentSections?.error && <div className="load-error">
            <Notice error>Could not load sections. You can still start a round without a section filter.</Notice>
            <button type="button" className="button secondary small" onClick={() => setSectionAttempt((now) => now + 1)}>Try again</button>
          </div>}
          {!!currentSections?.sections?.length && <Field label="Section" hint="All sections includes questions without a section.">
            <select value={activeSection} disabled={busy} onChange={(event) => { setSection(event.target.value); setError(""); }}>
              <option value="">All sections</option>
              {currentSections.sections.map(({ id, sectionName }) => <option key={id} value={id}>{sectionName}</option>)}
            </select>
          </Field>}
          <div className="field-grid">
            <Field label="Difficulty"><select value={difficulty} onChange={(event) => {
              setDifficulty(event.target.value as Difficulty | ""); setError("");
            }}>
              <option value="">All difficulty levels</option>
              {DIFFICULTIES.map((option) => <option key={option} value={option}>{labels[option]}</option>)}
            </select></Field>
            <Field label="Questions per round"><select value={count} onChange={(event) => {
              const value = event.target.value;
              setCount(value === "unlimited" ? value : Number(value)); setError("");
            }}>
              <option value="unlimited">Unlimited</option>
              {PLAY_COUNTS.map((option) => <option key={option} value={option}>{option}</option>)}
            </select></Field>
          </div>
          <button className="button primary play-start" disabled={busy || !total}><Icon name="play" size={17} /> {busy ? "Opening…" : "Start quiz"}<Icon name="arrowRight" size={17} /></button>
          {error && <Notice error>{error}</Notice>}
          {!loading && !total && <p className="play-hint">No matching questions. <button type="button" className="inline-link" onClick={() => openBank(dashboard.topics.length ? "create" : "import")}>
            {dashboard.topics.length ? "Add a question" : "Import a sample file"}
          </button>.</p>}
          {total > 0 && <p className="play-hint">Rounds draw up to the selected number of questions at random. Unlimited includes every matching question.</p>}
        </form>
      </section>
      <aside className="panel shelf">
        <div className="panel-title">
          <div><p className="eyebrow">02 / YOUR STASH</p><h2>Study stats</h2></div>
          <span className="shelf-mark" aria-hidden="true"><Icon name="bank" size={23} /></span>
        </div>
        <dl className="stat-row">
          <div><dt>Topics</dt><dd>{dashboard.topics.length}</dd></div>
          <div><dt>Questions</dt><dd>{dashboard.totals.questions}</dd></div>
          <div><dt>Saved</dt><dd>{dashboard.totals.reviews}</dd></div>
        </dl>
        <div className="stash-note"><span aria-hidden="true">✦</span><p>Every card you save is a little gift to future you.</p></div>
      </aside>
      <aside className="panel quick-actions">
        <div className="panel-title">
          <div><p className="eyebrow">03 / SHORTCUTS</p><h2>Quick actions</h2></div>
          <span className="feature-icon" aria-hidden="true"><Icon name="spark" size={22} /></span>
        </div>
        <QuickLink icon="topics" title="Create a topic" detail="Organize questions by subject" onClick={() => navigate("topics")} />
        <QuickLink icon="upload" title="Import questions" detail="From a JSON or CSV file" onClick={() => openBank("import")} />
        <QuickLink icon="bookmark" title="Review deck" detail="Revisit your saved questions" onClick={() => navigate("review")} />
        <p className="quick-note"><span aria-hidden="true">▦</span> Tiny steps. Real progress.</p>
      </aside>
    </div>
  </>;
}

export function QuizHub() {
  const [tab, setTab] = useState<Tab>("play");
  const [dashboard, setDashboard] = useState(empty);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [version, setVersion] = useState(0);
  const [bank, setBank] = useState({ initialMode: "create" as BankMode, defaultTopic: "", defaultLevel: "", key: 0 });
  const [session, setSession] = useState<QuizQuestion[] | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<DeleteTarget | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const [deleteSuccess, setDeleteSuccess] = useState("");
  const deletePending = useRef(false);
  const sequence = useRef(0);
  const location = useRef(0);

  const refresh = useCallback((signal?: AbortSignal) => {
    const id = ++sequence.current;
    return api<Dashboard>(undefined, signal)
      .then((data) => {
        if (id !== sequence.current || signal?.aborted) return;
        setDashboard(data);
        setLoadError("");
      })
      .catch((error) => { if (id === sequence.current && !signal?.aborted) setLoadError(errorMessage(error)); })
      .finally(() => {
        if (id === sequence.current && !signal?.aborted) {
          // Refresh lists even if the separate dashboard request fails.
          setVersion((n) => n + 1);
          setLoaded(true);
        }
      });
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void refresh(controller.signal);
    return () => controller.abort();
  }, [refresh]);

  const deletion = {
    disabled: Boolean(loadError) || deleteTarget !== null,
    confirm(target: DeleteTarget) {
      if (loadError || deleteTarget || deletePending.current) return;
      setDeleteError("");
      setDeleteSuccess("");
      setDeleteTarget(target);
    },
  };

  async function remove() {
    if (!deleteTarget || deletePending.current) return;
    deletePending.current = true;
    setDeleting(true);
    setDeleteError("");
    try {
      await api({ ...deleteTarget.input, confirmed: true });
      if (deleteTarget.input.action === "deleteTopic" || deleteTarget.input.action === "deleteLevel") {
        // Drop deleted filter options even if refreshing the dashboard fails.
        const input = deleteTarget.input;
        setDashboard((current) => {
          if (input.action === "deleteLevel") return {
            ...current,
            topics: current.topics.map((topic) => topic.id === input.topicId
              ? { ...topic, levels: topic.levels.filter((level) => level.id !== input.id) } : topic),
          };
          const topic = current.topics.find((item) => item.id === input.id);
          if (!topic) return current;
          return {
            ...current,
            topics: current.topics.filter((item) => item.id !== topic.id),
            totals: { ...current.totals, questions: current.totals.questions - topic.count, reviews: current.totals.reviews - topic.reviews },
          };
        });
      }
      if (deleteTarget.input.action === "deleteSection") {
        deleteTarget.onDeleted?.();
      } else {
        await refresh();
        const name = deleteTarget.input.action === "deleteQuestion" ? `question #${deleteTarget.input.id}` : deleteTarget.name;
        setDeleteSuccess(`Deleted ${name}.`);
      }
      setDeleteTarget(null);
    } catch (error) {
      setDeleteError(errorMessage(error));
    } finally {
      deletePending.current = false;
      setDeleting(false);
    }
  }

  function navigate(to: Tab) {
    location.current += 1;
    setSession(null);
    setTab(to);
    window.scrollTo(0, 0);
  }

  function openBank(initialMode: BankMode, id?: number, levelId?: number) {
    setBank((current) => ({ initialMode, defaultTopic: id ? String(id) : "", defaultLevel: levelId ? String(levelId) : "", key: current.key + 1 }));
    navigate("bank");
  }

  function showSession(questions: QuizQuestion[], from: number) {
    if (location.current !== from) return;
    setSession(questions);
    window.scrollTo(0, 0);
  }

  async function start(options: PlayOptions) {
    const from = location.current;
    showSession(await api<QuizQuestion[]>({ action: "play", ...options }), from);
  }

  async function open(id: number) {
    const from = location.current;
    showSession([await api<QuizQuestion>({ action: "open", id })], from);
  }

  return <div className="site">
    <header className="site-header">
      <div className="shell header-inner">
        <button className="brand" onClick={() => navigate("play")} aria-label="Quiz Hub home">
          <span className="brand-symbol"><Icon name="logo" size={23} /></span><span>Quiz<span className="brand-separator"> Hub</span></span>
        </button>
        <nav className="main-nav" aria-label="Main navigation">
          {tabs.map((item) => <button key={item.id} aria-current={tab === item.id ? "page" : undefined}
            onClick={() => item.id === "bank" && tab !== "bank" ? openBank("create") : navigate(item.id)}>
            <Icon name={item.icon} size={17} /><span>{item.label}</span>
          </button>)}
        </nav>
        <span className="header-index"><span /> STUDY ROOM</span>
      </div>
    </header>
    <main className="shell site-main" id="main">
      {loadError && <div className="load-error"><Notice error>{loadError}</Notice><button className="button secondary small" onClick={() => refresh()}>Try again</button></div>}
      {deleteSuccess && <Notice>{deleteSuccess}</Notice>}
      {deleteTarget && <DeleteDialog target={deleteTarget} busy={deleting} error={deleteError}
        cancel={() => { if (!deletePending.current) setDeleteTarget(null); }} submit={() => void remove()} />}
      {session ? <QuizSession initial={session} aiProviders={dashboard.aiProviders} aiDefaultProvider={dashboard.aiDefaultProvider}
        close={() => navigate(tab)} reviewDeck={() => navigate("review")} refresh={refresh} />
        : tab === "play" ? <PlayPanel dashboard={dashboard} loading={!loaded} start={start} navigate={navigate} openBank={openBank} />
          : tab === "exams" ? <ExamsPanel topics={dashboard.topics} aiProviders={dashboard.aiProviders} aiDefaultProvider={dashboard.aiDefaultProvider} />
          : tab === "schedule" ? <ScheduledLearning topics={dashboard.topics} pushEnabled={dashboard.pushEnabled} pushPublicKey={dashboard.pushPublicKey} />
          : tab === "topics" ? <TopicsPanel topics={dashboard.topics} refresh={refresh} deletion={deletion}
            onChoose={(id, levelId) => openBank("create", id, levelId)}
            onManageQuestions={(id, levelId) => openBank("sections", id, levelId)} />
            : tab === "bank" ? <BankPanel {...bank} key={bank.key} topics={dashboard.topics} version={version} refresh={refresh} deletion={deletion} open={open} onTopics={() => navigate("topics")} />
              : <ReviewPanel topics={dashboard.topics} version={version} refresh={refresh} open={open}
                playReview={(count, topicId, difficulty, levelId) => start({ count, topicId, difficulty, levelId, reviewOnly: true })} />}
    </main>
    <footer className="site-footer shell"><strong>QUIZ HUB</strong><span>Understand the answers, not just memorize them.</span><span>✦</span></footer>
  </div>;
}
