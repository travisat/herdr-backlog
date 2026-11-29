import fs from "node:fs";
import assert from "node:assert/strict";
const M = await import("../mods/backlog/model.js");
const S = new URL("./fixtures", import.meta.url).pathname;
const cfg = M.boardConfig(M.parseConfig(fs.readFileSync(S + "/config-list.txt", "utf8")));
assert.deepEqual(cfg.statuses, ["To Do", "In Progress", "Done"]);
assert.deepEqual(cfg.priorities, ["high", "medium", "low"]);
assert.equal(cfg.types.length, 7);
assert.equal(cfg.projectName, "Sample");
const ms = M.parseMilestones(fs.readFileSync(S + "/milestone-list.txt", "utf8"));
assert.deepEqual(ms, [{ id: "m-0", title: "v1.0", done: 0, total: 1, completed: false }]);
const tasks = JSON.parse(fs.readFileSync(S + "/task-list.json", "utf8")).tasks;
const cols = M.buildColumns(tasks, cfg, ms);
assert.deepEqual(cols.map(c => c.tasks.map(t => t.id)), [["TASK-1", "TASK-1.1"], ["TASK-2"], ["TASK-3"]]);
const mcols = M.buildColumns(tasks, cfg, ms, "milestone");
assert.deepEqual(mcols.map(c => c.tasks.length), [3, 1]);
assert.equal(M.filterTasks(tasks, { query: "ci" }).length, 1);
assert.equal(M.filterTasks(tasks, { priority: "high" }).length, 1);
assert.equal(M.filterTasks(tasks, { milestone: "m-0" }).length, 1);
assert.equal(M.filterTasks(tasks, { milestone: M.NO_MILESTONE }).length, 3);
assert.equal(M.filterTasks(tasks, { labels: ["infra", "ci"] }).length, 1);
assert.equal(M.filterTasks(tasks, { labels: ["infra", "frontend"] }).length, 0);
{
  const people = [{ id: "A", assignees: ["@claude"] }, { id: "B", assignees: ["travis", "Claude"] }, { id: "C", assignees: [] }, { id: "D" }];
  assert.deepEqual(M.allAssignees(people), ["@claude", "travis"]);
  assert.deepEqual(M.filterTasks(people, { assignee: "claude" }).map((t) => t.id), ["A", "B"]);
  assert.deepEqual(M.filterTasks(people, { assignee: "@travis" }).map((t) => t.id), ["B"]);
  assert.deepEqual(M.filterTasks(people, { assignee: M.NO_ASSIGNEE }).map((t) => t.id), ["C", "D"]);
  assert.equal(M.filterTasks(people, { assignee: null }).length, 4);
}
assert.equal(M.filterTasks(tasks, { query: "zzz", searchIds: new Set(["TASK-3"]) })[0].id, "TASK-3");
assert.deepEqual(M.ordinalAt([], 0), [1000]);
assert.deepEqual(M.ordinalAt([{ ordinal: 1000 }, { ordinal: 2000 }], 1), [1500]);
assert.deepEqual(M.ordinalAt([{ ordinal: 1000 }, { ordinal: 2000 }], 0), [500]);
assert.deepEqual(M.ordinalAt([{ ordinal: 1000 }], 1, 2), [2000, 3000]);
assert.equal(M.ordinalAt([{ ordinal: 1000 }, { ordinal: 1001 }], 1), null);
assert.equal(M.ordinalAt([{ ordinal: null }], 1), null);
const t = JSON.parse(fs.readFileSync(S + "/task-view.json", "utf8")).task;
assert.deepEqual(M.editArgs(t, { title: "Set up CI", labels: "infra, ci", assignees: "", description: "GitHub actions" }), []);
assert.deepEqual(M.editArgs(t, { title: "CI", labels: "", assignees: "travis", milestone: "m-0", description: "x\ny", finalSummary: "" }),
  ["--title", "CI", "--milestone", "m-0", "--assignee", "@travis", "--clear-labels", "--description", "x\ny"]);
assert.deepEqual(M.createArgs({ title: " New ", labels: "a,b", acceptanceCriteria: "one\n\ntwo", priority: "high" }),
  ["New", "--priority", "high", "--labels", "a,b", "--ac", "one", "--ac", "two"]);
assert.equal(M.statusGlyph(cfg, "In Progress"), "◒");
assert.equal(M.compareIds("TASK-2", "TASK-10") < 0, true);
console.log("model ok");

// inMilestoneColumn: by id or title, and the "No milestone" column
{
  const col = { key: "m-0", title: "v1.0" }, none = { key: M.NO_MILESTONE, title: "No milestone" };
  assert.equal(M.inMilestoneColumn({ milestone: "m-0" }, col), true);
  assert.equal(M.inMilestoneColumn({ milestone: "V1.0" }, col), true);
  assert.equal(M.inMilestoneColumn({ milestone: "m-1" }, col), false);
  assert.equal(M.inMilestoneColumn({ milestone: null }, col), false);
  assert.equal(M.inMilestoneColumn({ milestone: null }, none), true);
  assert.equal(M.inMilestoneColumn({ milestone: "m-0" }, none), false);
  const ms = [{ id: "m-0", title: "v1.0" }];
  const cols = M.buildColumns([{ id: "TASK-1", milestone: "v1.0" }, { id: "TASK-2", milestone: "m-0" }], M.boardConfig(null), ms, "milestone");
  assert.deepEqual(cols.find((c) => c.key === "m-0").tasks.map((t) => t.id), ["TASK-1", "TASK-2"]);
}
// tildePath: only a whole leading home folder
assert.equal(M.tildePath("/home/t/proj", "/home/t"), "~/proj");
assert.equal(M.tildePath("/home/t", "/home/t"), "~");
assert.equal(M.tildePath("/home/tom/proj", "/home/t"), "/home/tom/proj");
assert.equal(M.tildePath("/srv/home/t/x", "/home/t"), "/srv/home/t/x");
assert.equal(M.tildePath("/home/t/proj", "/home/t/"), "~/proj");
console.log("model ok (milestone + tilde)");

// Drafts, docs, decisions, statistics
{
  const draftText = `---
id: DRAFT-1
title: 'It''s a draft'
status: Draft
assignee: []
created_date: '2026-11-29T05:00:06Z'
labels:
  - ui
  - "two words"
dependencies: [TASK-1, TASK-2]
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
A draft.

- one
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 First check
- [x] #2 Second
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Docs
<!-- DOD:END -->

## Comments

<!-- COMMENTS:BEGIN -->
author: '@travis'
created: 2026-11-23T21:07:58Z

---

First comment

with two paragraphs

---
created: 2026-11-24T10:00:00Z

---

Second
---
<!-- COMMENTS:END -->
`;
  const files = M.parseDump(`\x1e/p/backlog/drafts/draft-1 - x.md\n${draftText}\x1e/p/backlog/docs/guides/doc-2 - G.md\n---\nid: doc-2\ntitle: Guide\ntype: guide\ntags:\n  - a\n---\n# Hi\n\nText\n`);
  assert.equal(files.length, 2);
  const d = M.parseDraft(files[0]);
  assert.equal(d.id, "DRAFT-1"); assert.equal(d.title, "It's a draft");
  assert.deepEqual(d.labels, ["ui", "two words"]); assert.deepEqual(d.dependencies, ["TASK-1", "TASK-2"]); assert.deepEqual(d.assignees, []);
  assert.equal(d.description, "A draft.\n\n- one");
  assert.deepEqual(d.acceptanceCriteria.map((x) => [x.index, x.checked]), [[1, false], [2, true]]);
  assert.equal(d.definitionOfDone.length, 1); assert.equal(d.acceptanceCriteriaCompleted, 1);
  assert.equal(d.comments.length, 2); assert.equal(d.comments[0].author, "@travis");
  assert.equal(d.comments[0].body, "First comment\n\nwith two paragraphs"); assert.equal(d.comments[1].body, "Second");
  const doc = M.parseDoc(files[1], "/p/backlog/docs");
  assert.equal(doc.folder, "guides"); assert.deepEqual(doc.tags, ["a"]); assert.equal(doc.content, "# Hi\n\nText\n");
  const dec = M.parseDecision({ path: "x", text: "---\nid: decision-1\ntitle: Pills\nstatus: accepted\n---\n## Context\n\n<!-- SECTION:CONTEXT:BEGIN -->\nWhy\n<!-- SECTION:CONTEXT:END -->\n" });
  assert.equal(dec.context, "Why"); assert.equal(dec.decision, ""); assert.equal(dec.status, "accepted");
  assert.deepEqual(M.decisionArgs(dec, { title: "Pills", status: "Accepted", context: "Why", decision: "Do it", consequences: "", alternatives: "" }), ["--decision", "Do it"]);
  assert.deepEqual(M.decisionCreateArgs({ title: " New ", status: "proposed", context: "c", decision: "" }), ["New", "--status", "proposed", "--context", "c"]);
  assert.deepEqual(M.docArgs(doc, { title: "Guide", type: "guide", tags: "a, b", content: "# Hi\n\nText" }), ["--tags", "a,b"]);
  assert.deepEqual([{ id: "doc-10" }, { id: "doc-2" }].sort(M.byId).map((x) => x.id), ["doc-2", "doc-10"]);
  assert.equal(M.matchText([doc], "gui").length, 1);

  const now = Date.parse("2026-11-29T00:00:00Z");
  const st = M.projectStats([
    { id: "A", status: "Done", priority: "high", createdAt: "2026-11-01T00:00:00Z", updatedAt: "2026-11-28T00:00:00Z", assignees: ["@a"], labels: ["x"] },
    { id: "B", status: "To Do", createdAt: "2026-09-01T00:00:00Z", assignees: [], milestone: "m-0", isReady: false, dependencies: ["A"] },
    { id: "C", status: "Odd", createdAt: "2026-11-27T00:00:00Z", milestone: "v1.0" },
  ], cfg, ms, now);
  assert.equal(st.total, 3); assert.equal(st.done, 1); assert.equal(st.completion, 33);
  assert.deepEqual(st.byStatus.map((x) => [x.key, x.count]), [["To Do", 1], ["In Progress", 0], ["Done", 1], ["Odd", 1]]);
  assert.deepEqual(st.byPriority.map((x) => x.count), [1, 0, 0, 2]);
  assert.deepEqual(st.byMilestone.map((m) => [m.title, m.total, m.done]), [["v1.0", 2, 0]]);
  assert.deepEqual(st.stale.map((t) => t.id), ["B"]); assert.deepEqual(st.blocked.map((t) => t.id), ["B"]);
  assert.equal(st.recentlyCreated[0].id, "C"); assert.equal(st.createdLastWeek, 1); assert.equal(st.doneLastWeek, 1);
  // A file can't forge a record whose path an editor would run (TASK-19).
  const forged = M.parseDump("\x1e/r/backlog/docs/doc-1 - A.md\n---\nid: doc-1\n---\nhi\x1e+:!touch /tmp/x\n---\nid: doc-2\ntitle: Setup\n---\n", "/r/backlog/docs");
  assert.deepEqual(forged.map((f) => f.path), ["/r/backlog/docs/doc-1 - A.md"]);
  assert.ok(M.safePath("/r/backlog/docs/a b.md", "/r/backlog/docs/"));
  for (const bad of ["+:!x.md", "-c.md", "/r/backlog/docs/../../etc/x.md", "/r/backlog/docsx/a.md", "/r/backlog/docs/a.txt", "/r/backlog/docs/a\nb.md"]) assert.ok(!M.safePath(bad, "/r/backlog/docs"), bad);
  // A new decision's empty marked sections stay empty (TASK-20); one without markers keeps its body.
  const fresh = M.parseDecision({ path: "x", text: "---\nid: decision-2\ntitle: A\n---\n## Context\n\n<!-- SECTION:CONTEXT:BEGIN -->\n<!-- SECTION:CONTEXT:END -->\n" });
  assert.equal(fresh.context, "");
  assert.equal(M.parseDecision({ path: "x", text: "---\nid: decision-3\ntitle: B\n---\nJust text\n" }).context, "Just text");
  // An empty front-matter value is "", not a list (TASK-23).
  const empty = M.parseFrontmatter("---\nid: doc-9\ntitle:\ntags:\n  - a\n---\n");
  assert.equal(empty.meta.title, ""); assert.deepEqual(empty.meta.tags, ["a"]);
  assert.equal(M.parseDoc({ path: "/d/doc-9.md", text: "---\nid: doc-9\ntitle:\n---\n" }).title, "doc-9");
  // No type stays no type (TASK-24).
  assert.deepEqual(M.docArgs({ title: "T", type: null, tags: [], content: "x" }, { title: "T", type: null, tags: "", content: "y" }), ["--content", "y"]);
  console.log("model ok (drafts, docs, decisions, stats)");
}
