import type { ReactNode } from "react";

// Only Japanese topic questions treat paired underscores as bold markup.
export function questionText(text: string, japanese: boolean): ReactNode {
  if (!japanese) return text;
  const parts: ReactNode[] = [];
  const pairs = /(__|＿＿)([^_＿\n]+?)\1/gu;
  let start = 0;
  for (const match of text.matchAll(pairs)) {
    const index = match.index;
    if (index > start) parts.push(text.slice(start, index));
    parts.push(<strong className="question-blank" key={index}>{match[2]}</strong>);
    start = index + match[0].length;
  }
  if (start < text.length) parts.push(text.slice(start));
  return parts;
}
