import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { questionText } from "../components/question-text";
import { parseImport } from "../lib/import";

test("Japanese paired underscores become bold text without exposing HTML", () => {
  const text = "最近、仕事が＿＿はかどっている＿＿。 __順調__ と <script>";
  assert.equal(renderToStaticMarkup(<>{questionText(text, true)}</>),
    '最近、仕事が<strong class="question-blank">はかどっている</strong>。 <strong class="question-blank">順調</strong> と &lt;script&gt;');
  assert.equal(renderToStaticMarkup(<>{questionText(text, false)}</>),
    '最近、仕事が＿＿はかどっている＿＿。 __順調__ と &lt;script&gt;');
  assert.equal(renderToStaticMarkup(<>{questionText("文 ＿＿ と ____", true)}</>), "文 ＿＿ と ____");
});

test("optional main question survives JSON and CSV imports", () => {
  const answers = [{ text: "yes", correct: true }, { text: "no", correct: false }];
  assert.equal(parseImport("json", JSON.stringify([{ question: "Q", mainQuestion: " Passage ", type: "single", answers }]))[0].mainQuestion, "Passage");
  assert.equal(parseImport("csv", 'question,type,answer_1,answer_2,correct,main_question\nQ,single,yes,no,1,"A, B"\n')[0].mainQuestion, "A, B");
});
