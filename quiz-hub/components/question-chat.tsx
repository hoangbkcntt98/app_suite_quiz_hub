import { useEffect, useId, useRef, useState } from "react";
import { CHAT_HISTORY_TURNS, CHAT_USER_LIMIT, type AiProvider, type ChatLanguage, type ChatMessage } from "@/lib/types";
import { api, errorMessage, Icon, Notice } from "./ui";

type Thread = { messages: ChatMessage[]; draft: string; dropped: number; sent?: string; error?: string };
const emptyThread: Thread = { messages: [], draft: "", dropped: 0 };

type ChatRequest = { provider: AiProvider; proof: string; messages: ChatMessage[]; language: ChatLanguage };

export function useQuestionChat(id: string | number, provider: AiProvider | null, proof?: string,
  request?: (payload: ChatRequest, signal: AbortSignal) => Promise<{ reply: string }>) {
  const [threads, setThreads] = useState<Record<string, Thread>>({});
  const [language, setLanguage] = useState<ChatLanguage>("en");
  const requests = useRef(new Map<string, AbortController>());
  const key = `${id}:${provider ?? ""}`;
  const thread = threads[key] ?? emptyThread;

  useEffect(() => {
    const active = requests.current;
    return () => {
      for (const controller of active.values()) controller.abort();
      active.clear();
    };
  }, []);

  function update(change: (previous: Thread) => Thread) {
    setThreads((previous) => ({ ...previous, [key]: change(previous[key] ?? emptyThread) }));
  }

  async function send(retry = false) {
    const content = retry ? thread.sent : thread.draft;
    if (!provider || !proof || !content?.trim() || requests.current.has(key)) return;
    const controller = new AbortController();
    requests.current.set(key, controller);
    const messages: ChatMessage[] = [...thread.messages, { role: "user", content }];
    update((previous) => ({ ...previous, sent: content, draft: "", error: undefined }));
    try {
      const { reply } = request
        ? await request({ provider, proof, messages, language }, controller.signal)
        : await api<{ reply: string }>({ action: "chat", id, provider, proof, messages, language }, controller.signal);
      if (controller.signal.aborted) return;
      const next: ChatMessage[] = [...messages, { role: "assistant", content: reply }];
      const drop = Math.max(0, next.length - CHAT_HISTORY_TURNS * 2);
      update((previous) => ({ messages: next.slice(drop), draft: "", dropped: previous.dropped + drop }));
    } catch (error) {
      if (!controller.signal.aborted) update((previous) => ({ ...previous, error: errorMessage(error) }));
    } finally {
      if (requests.current.get(key) === controller) requests.current.delete(key);
    }
  }

  return {
    thread,
    language,
    setLanguage,
    send,
    setDraft: (draft: string) => update((previous) => ({ ...previous, draft })),
    edit: () => update((previous) => ({ ...previous, draft: previous.sent ?? "", sent: undefined, error: undefined })),
  };
}

export function QuestionChat({ chat, providerName }: { chat: ReturnType<typeof useQuestionChat>; providerName: string }) {
  const { thread, language, setLanguage, send, setDraft, edit } = chat;
  const field = useId();
  const log = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const loading = Boolean(thread.sent && !thread.error);
  const messages: ChatMessage[] = thread.sent ? [...thread.messages, { role: "user", content: thread.sent }] : thread.messages;

  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [thread.messages, thread.sent]);

  return <details className="ai-chat" onToggle={(event) => {
    if (event.currentTarget.open && log.current) log.current.scrollTop = log.current.scrollHeight;
  }}>
    <summary><Icon name="spark" size={17} /> Chat with AI</summary>
    <div className="chat-body">
      <p className="muted" id={`${field}-hint`}>
        Ask {providerName} about this question. When you send a message, the provider receives this question and up to {CHAT_HISTORY_TURNS} previous exchanges from this chat. Chats are not saved by Quiz Hub.
      </p>
      <label className="field-label" htmlFor={`${field}-language`}>Response language</label>
      <select id={`${field}-language`} value={language} onChange={(event) => setLanguage(event.target.value as ChatLanguage)}>
        <option value="en">English</option>
        <option value="vi">Tiếng Việt</option>
        <option value="ja">Japanese (日本語)</option>
      </select>
      <div className="chat-log" role="log" aria-label={`Chat with ${providerName}`}
        tabIndex={messages.length ? 0 : undefined} ref={log}>
        {messages.length > 0 && <ol>{messages.map(({ role, content }, index) => <li key={thread.dropped + index} className={`chat-message ${role}`}>
          <strong>{role === "user" ? "You" : providerName}</strong>
          <p>{content}</p>
        </li>)}</ol>}
      </div>
      <div className="chat-status muted" role="status">{loading ? `Waiting for ${providerName} to reply...` : ""}</div>
      {thread.error && <div className="form-stack tight">
        <Notice error>{thread.error}</Notice>
        <div className="chat-actions">
          <button type="button" className="button secondary small" onClick={() => { input.current?.focus(); void send(true); }}>Retry message</button>
          <button type="button" className="button secondary small" onClick={() => { edit(); input.current?.focus(); }}>Edit message</button>
        </div>
      </div>}
      <form className="form-stack tight" onSubmit={(event) => {
        event.preventDefault();
        if (!thread.sent) void send();
      }}>
        <label className="field-label" htmlFor={field}>Your message</label>
        <textarea id={field} ref={input} rows={3} maxLength={CHAT_USER_LIMIT} value={thread.draft}
          readOnly={Boolean(thread.sent)} required aria-describedby={`${field}-hint`}
          onChange={(event) => setDraft(event.target.value)} />
        <button className="button primary small fit" disabled={Boolean(thread.sent) || !thread.draft.trim()}>
          <Icon name="arrowRight" size={17} /> Send message
        </button>
      </form>
    </div>
  </details>;
}
