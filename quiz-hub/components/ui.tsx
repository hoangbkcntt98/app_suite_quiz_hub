import { cloneElement, useId, type ReactElement, type ReactNode } from "react";
import type { Difficulty, Topic } from "@/lib/types";

const icons = {
  logo: <><rect x="4" y="5" width="13" height="15" rx="2" /><path d="m8 4 11-2 2 14M8 12l2 2 4-4" /></>,
  play: <path d="m8 5 12 7-12 7V5Z" />,
  topics: <><path d="M3 7h6l2 2h10v10H3z" /><path d="M3 7V5h7l2 2h7v2" /></>,
  bank: <><rect x="5" y="5" width="14" height="16" rx="2" /><path d="M9 5V3h6v2M9 10h6m-6 4h6m-6 4h4" /></>,
  bookmark: <path d="M6 4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v17l-6-4-6 4V4Z" />,
  flag: <><path d="M5 21V4m0 0c4-2 7 2 14 0v10c-7 2-10-2-14 0" /><path d="m12 7 .6 1.7 1.8.1-1.4 1.1.5 1.8-1.5-1-1.5 1 .5-1.8-1.4-1.1 1.8-.1Z" /></>,
  arrowRight: <path d="M4 12h15m-6-6 6 6-6 6" />,
  arrowLeft: <path d="M20 12H5m6-6-6 6 6 6" />,
  plus: <path d="M12 5v14M5 12h14" />,
  minus: <path d="M5 12h14" />,
  upload: <><path d="M12 16V3m-4 4 4-4 4 4" /><path d="M4 15v5h16v-5" /></>,
  check: <path d="m5 12 4 4L19 6" />,
  close: <path d="m6 6 12 12M18 6 6 18" />,
  trash: <><path d="M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14M10 11v6M14 11v6" /></>,
  spark: <><path d="M12 2c0 6-4 10-10 10 6 0 10 4 10 10 0-6 4-10 10-10-6 0-10-4-10-10Z" /><path d="M20 2v5m-2.5-2.5h5" /></>,
  shuffle: <><path d="M3 6h3c4 0 6 12 10 12h5m-4-4 4 4-4 4M3 18h3c1.5 0 2.7-1.7 3.7-3.8M14 7.8C14.7 6.7 15.3 6 16 6h5m-4-4 4 4-4 4" /></>,
  search: <><circle cx="10.8" cy="10.8" r="5.8" /><path d="m15 15 4 4" /></>,
  flip: <><path d="M20 8a8.5 8.5 0 0 0-14-3L3 8m0-5v5h5m-4 8a8.5 8.5 0 0 0 14 3l3-3m0 5v-5h-5" /></>,
  trophy: <><path d="M8 21h8m-4-5v5M7 4h10v6a5 5 0 0 1-10 0V4ZM7 5H3v3a4 4 0 0 0 4 4m10-7h4v3a4 4 0 0 1-4 4" /></>,
  chevron: <path d="m6 9 6 6 6-6" />,
  file: <><path d="M6 3h8l4 4v14H6zM14 3v5h4M9 12h6m-6 4h6" /></>,
  clock: <><circle cx="12" cy="12" r="8.5" /><path d="M12 7v5l3.5 2" /></>,
};

export type IconName = keyof typeof icons;

export function Icon({ name, size = 20 }: { name: IconName; size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.8" strokeLinecap="square" strokeLinejoin="miter" aria-hidden="true">{icons[name]}</svg>;
}

export const labels: Record<Difficulty, string> = { easy: "Easy", medium: "Medium", hard: "Hard" };
export const letters = "ABCDEFGHIJ";
export const basePath = process.env.NEXT_PUBLIC_QUIZ_HUB_BASE_PATH ?? "";

export function countLabel(count: number, singular: string, plural = `${singular}s`) {
  return `${count} ${count === 1 ? singular : plural}`;
}

export async function api<T>(action?: Record<string, unknown>, signal?: AbortSignal): Promise<T> {
  const response = await fetch(`${basePath}/api/quiz`, {
    cache: "no-store", signal,
    ...(action ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(action) } : {}),
  }).catch(() => { throw new Error("Could not connect to the server."); });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) throw new Error(data?.error ?? "Could not connect to the server.");
  return data as T;
}

export function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : "Something went wrong.";
}

export function Field({ label, hint, children }: {
  label: string; hint?: string; children: ReactElement<{ id?: string; "aria-describedby"?: string }>;
}) {
  const id = useId();
  const hintId = hint ? `${id}-hint` : undefined;
  return <div className="field">
    <label className="field-label" htmlFor={id}>{label}</label>
    {cloneElement(children, { id, "aria-describedby": hintId })}
    {hint && <small id={hintId}>{hint}</small>}
  </div>;
}

export function LevelSelect({ topic, value, onChange, label = "Level or certification", placeholder = "All levels and certifications",
  required, includeUnassigned, counts, disabled }: {
  topic?: Topic; value: string; onChange: (value: string) => void; label?: string; placeholder?: string;
  required?: boolean; includeUnassigned?: boolean; counts?: boolean; disabled?: boolean;
}) {
  return <Field label={label}>
    <select value={value} onChange={(event) => onChange(event.target.value)} required={required} disabled={disabled}>
      <option value="" disabled={required}>{placeholder}</option>
      {includeUnassigned && <option value="unassigned">Unassigned</option>}
      {topic?.levels.map((level) => <option key={level.id} value={level.id}>
        {level.name}{counts ? ` (${countLabel(level.count, "question")})` : ""}
      </option>)}
    </select>
  </Field>;
}

export function levelFilter(value: string) {
  return value === "unassigned" ? null : value ? Number(value) : undefined;
}

export function validLevel(topic: Topic | undefined, value: string, includeUnassigned = false) {
  if (value === "unassigned") return includeUnassigned ? value : "";
  return topic?.levels.some((level) => String(level.id) === value) ? value : "";
}

export type DeleteTarget = {
  input: { action: "deleteTopic"; id: number }
    | { action: "deleteLevel" | "deleteQuestion"; topicId: number; id: number }
    | { action: "deleteSection"; topicId: number; levelId: number; id: number };
  name: string;
  impact: string;
  onDeleted?: () => void;
};
export type DeleteControls = { disabled: boolean; confirm: (target: DeleteTarget) => void };

export function DeleteButton({ controls, target }: { controls: DeleteControls; target: DeleteTarget }) {
  const label = `Delete ${target.name}`;
  return <button type="button" className="icon-button danger compact" disabled={controls.disabled}
    aria-label={label} title={label} onClick={() => controls.confirm(target)}><Icon name="trash" size={16} /></button>;
}

export function Notice({ children, error }: { children: ReactNode; error?: boolean }) {
  return <p className={`notice${error ? " notice-error" : ""}`} role={error ? "alert" : "status"}>{children}</p>;
}

export function Empty({ icon, title, children }: { icon: IconName; title: string; children: ReactNode }) {
  return <div className="empty-state">
    <span className="empty-icon"><Icon name={icon} size={23} /></span>
    <h3>{title}</h3>
    <div>{children}</div>
  </div>;
}

export function SectionHeading({ index, title, subtitle }: { index: string; title: string; subtitle: string }) {
  return <header className="section-heading">
    <p className="eyebrow">{index}</p>
    <h1>{title}</h1>
    <p>{subtitle}</p>
  </header>;
}

export function Bookmark({ active, busy, onClick }: { active: boolean; busy?: boolean; onClick: () => void }) {
  const label = active ? "Remove from review" : "Save for review";
  return <button className={`icon-button bookmark${active ? " bookmarked" : ""}`} type="button"
    aria-label={label} title={label} aria-pressed={active} disabled={busy} onClick={onClick}>
    <Icon name="bookmark" size={19} />
  </button>;
}

export function ErrorFlag({ active, busy, onClick }: { active: boolean; busy?: boolean; onClick: () => void }) {
  const label = active ? "Remove error flag" : "Flag an error";
  return <button className={`icon-button error-flag${active ? " error-flagged" : ""}`} type="button"
    aria-label={label} title={label} aria-pressed={active} disabled={busy} onClick={onClick}>
    <Icon name="flag" size={19} />
  </button>;
}
