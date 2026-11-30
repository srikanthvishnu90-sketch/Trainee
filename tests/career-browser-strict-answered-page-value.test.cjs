"use strict";
// The strict bench's answered column (scripts/browser-eval/synth-answers.cjs), from rs-10 (333c222b5, split of ag/runner-strict
// 4fb4605d6), kept as its own file so tests/career-browser-strict-answered.test.cjs stays unedited: a value the page set and the
// person never confirmed is confirmed as the page shows it (Breezy's currency box), never answered with a salary figure; a page
// value with no label cannot be answered by label and is named unanswerable.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { synthesize } = require("../scripts/browser-eval/synth-answers.cjs");

test("answered column: a page-set value is confirmed as shown; an unlabelled one is page_value_without_label", () => {
  const pd = synthesize([{ label: "salaryCurrency", reason: "no_confirmed_answer", kind: "select-one", detail: "set by the page, not confirmed by you: US Dollar ($)" },
    { label: "", reason: "no_confirmed_answer", kind: "select-one", detail: "set by the page, not confirmed by you: Yearly" }]);
  assert.equal(pd.answers.salaryCurrency, "US Dollar ($)");
  assert.deepEqual(pd.unanswerable, [{ label: "", reason: "page_value_without_label" }]);
});
