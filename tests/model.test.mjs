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
