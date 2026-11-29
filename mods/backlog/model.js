// Pure data helpers for the Backlog.md board: parsing CLI output, filtering, grouping and
// ordering. No herdr or gpui imports, so this file runs under plain node for tests.

export const PRIORITIES = ["high", "medium", "low"];
export const DEFAULT_TYPES = ["bug", "feature", "enhancement", "task", "chore", "docs", "spike"];
export const NO_MILESTONE = "__none__";
export const NO_ASSIGNEE = "__nobody__";

// `backlog config list` prints "  key: value" lines; lists look like "[a, b]".
export function parseConfig(text) {
  const out = {};
  for (const line of String(text ?? "").split("\n")) {
    const m = line.match(/^\s+([A-Za-z]+)(?: \(read-only\))?:\s?(.*)$/);
    if (!m) continue;
    const [, key, raw] = m;
    const v = raw.trim();
    if (v === "(not set)" || v === "(disabled)") out[key] = null;
    else if (v.startsWith("[") && v.endsWith("]")) {
      const inner = v.slice(1, -1).trim();
      out[key] = inner ? inner.split(",").map((s) => s.trim()).filter(Boolean) : [];
    } else if (v === "true" || v === "false") out[key] = v === "true";
    else out[key] = v;
  }
  return out;
}

// `backlog milestone list --plain`: "  m-0: v1.0 (0/1 done)" under Active / Completed headings.
export function parseMilestones(text) {
  const out = [];
  let completed = false;
  for (const line of String(text ?? "").split("\n")) {
    if (/^Completed milestones/i.test(line)) completed = true;
    else if (/^Active milestones/i.test(line)) completed = false;
    const m = line.match(/^\s+([^\s:]+):\s+(.*?)(?:\s+\((\d+)\/(\d+) done\))?\s*$/);
    if (m && m[1] !== "(none)") out.push({ id: m[1], title: m[2], done: Number(m[3] ?? 0), total: Number(m[4] ?? 0), completed });
  }
  return out;
}

export function parseJSON(text) {
  try { return JSON.parse(text); } catch { return null; }
}

// What the board needs from config, with Backlog.md's own defaults filled in.
export function boardConfig(cfg) {
  const c = cfg ?? {};
  return {
    projectName: c.projectName ?? "Backlog",
    statuses: c.statuses?.length ? c.statuses : ["To Do", "In Progress", "Done"],
    priorities: (c.priorities?.length ? c.priorities : ["High", "Medium", "Low"]).map((p) => p.toLowerCase()),
    types: c.types?.length ? c.types : DEFAULT_TYPES,
    labels: c.labels ?? [],
    defaultStatus: c.defaultStatus ?? null,
    hideEmptyColumns: c.hideEmptyColumns === true,
    defaultEditor: c.defaultEditor ?? null,
  };
}

export const lc = (s) => String(s ?? "").toLowerCase();
export const sameStatus = (a, b) => lc(a) === lc(b);

// Every label in use plus the configured ones, sorted.
export function allLabels(tasks, configured = []) {
  const set = new Set(configured);
  for (const t of tasks) for (const l of t.labels ?? []) set.add(l);
  return [...set].sort((a, b) => a.localeCompare(b));
}

// "@claude" and "claude" are the same person.
const who = (a) => lc(a).replace(/^@/, "");
export function allAssignees(tasks) {
  const seen = new Map();
  for (const t of tasks) for (const a of t.assignees ?? []) if (!seen.has(who(a))) seen.set(who(a), a);
  return [...seen.values()].sort((a, b) => who(a).localeCompare(who(b)));
}

export function milestoneTitle(milestones, id) {
  if (!id) return null;
  return milestones.find((m) => m.id === id || lc(m.title) === lc(id))?.title ?? id;
}

// filter: { query, searchIds (Set|null, from the CLI's full-text search), type, priority, milestone, labels: [] }
export function filterTasks(tasks, f, milestones = []) {
  const q = lc(f.query).trim();
  return tasks.filter((t) => {
    if (f.type && lc(t.type) !== lc(f.type)) return false;
    if (f.priority && lc(t.priority) !== lc(f.priority)) return false;
    if (f.milestone) {
      if (f.milestone === NO_MILESTONE ? t.milestone : (t.milestone !== f.milestone && lc(milestoneTitle(milestones, t.milestone)) !== lc(f.milestone))) return false;
    }
    if (f.assignee) {
      const as = t.assignees ?? [];
      if (f.assignee === NO_ASSIGNEE ? as.length : !as.some((a) => who(a) === who(f.assignee))) return false;
    }
    if (f.labels?.length && !f.labels.every((l) => (t.labels ?? []).some((x) => lc(x) === lc(l)))) return false;
    if (q) {
      const hay = lc([t.id, t.title, ...(t.labels ?? []), ...(t.assignees ?? [])].join(" "));
      const local = q.split(/\s+/).every((w) => hay.includes(w));
      if (!local && !(f.searchIds && f.searchIds.has(t.id))) return false;
    }
    return true;
  });
}

// Tasks keep the CLI's order (ordinal, then priority, then ID); this restates it for local edits.
const PRI_RANK = { high: 0, medium: 1, low: 2 };
export function compareTasks(a, b) {
  const ao = a.ordinal ?? Infinity, bo = b.ordinal ?? Infinity;
  if (ao !== bo) return ao - bo;
  const ap = PRI_RANK[lc(a.priority)] ?? 3, bp = PRI_RANK[lc(b.priority)] ?? 3;
  if (ap !== bp) return ap - bp;
  return compareIds(a.id, b.id);
}

export function compareIds(a, b) {
  const pa = String(a).replace(/^[A-Za-z]+-/, "").split(".").map(Number);
  const pb = String(b).replace(/^[A-Za-z]+-/, "").split(".").map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? -1) - (pb[i] ?? -1);
    if (d) return d;
  }
  return String(a).localeCompare(String(b));
}

// Whether a task belongs in a milestone column: the "No milestone" column, else by the
// milestone's id or its title (task files may store either), the same rule buildColumns uses.
export function inMilestoneColumn(task, col) {
  if (col.key === NO_MILESTONE) return !task.milestone;
  return Boolean(task.milestone) && (task.milestone === col.key || lc(task.milestone) === lc(col.title));
}

// `path` with a leading home folder shown as ~ (only a whole folder: /home/t never shortens /home/tom).
export function tildePath(path, homeDir) {
  if (!homeDir || !path) return path ?? "";
  const h = homeDir.replace(/\/+$/, "");
  if (path === h) return "~";
  return path.startsWith(`${h}/`) ? `~${path.slice(h.length)}` : path;
}

// Columns: by status (configured order, plus any status a task has that config lacks), or by milestone.
export function buildColumns(tasks, cfg, milestones, mode = "status") {
  if (mode === "milestone") {
    const cols = [{ key: NO_MILESTONE, title: "No milestone", tasks: [] }];
    for (const m of milestones) cols.push({ key: m.id, title: m.title, tasks: [], milestone: m });
    for (const t of tasks) {
      let col = t.milestone ? cols.find((c) => c.key !== NO_MILESTONE && inMilestoneColumn(t, c)) : cols[0];
      if (!col) { col = { key: t.milestone, title: t.milestone, tasks: [] }; cols.push(col); }
      col.tasks.push(t);
    }
    for (const c of cols) c.tasks.sort(compareTasks);
    return cols;
  }
  const cols = cfg.statuses.map((s) => ({ key: s, title: s, tasks: [] }));
  for (const t of tasks) {
    let col = cols.find((c) => sameStatus(c.key, t.status));
    if (!col) { col = { key: t.status, title: t.status, tasks: [] }; cols.push(col); }
    col.tasks.push(t);
  }
  for (const c of cols) c.tasks.sort(compareTasks);
  return cols;
}

// An ordinal that puts a task at `index` in `list` (the column without the moving tasks).
// Returns the `count` new ordinals when there is room between the neighbours, else null and the
// caller renumbers the column (see renumber).
export function ordinalAt(list, index, count = 1) {
  const before = list[index - 1], after = list[index];
  const lo = before ? before.ordinal : 0;
  if (lo == null) return null;
  if (!after) return Array.from({ length: count }, (_, i) => lo + 1000 * (i + 1));
  const hi = after.ordinal;
  if (hi == null) return null;
  const step = (hi - lo) / (count + 1);
  if (step < 1) return null;
  return Array.from({ length: count }, (_, i) => Math.round(lo + step * (i + 1)));
}

// Renumbered ordinals for a column with `moving` inserted at `index`.
export function renumber(list, index, moving) {
  const next = [...list.slice(0, index), ...moving, ...list.slice(index)];
  return next.map((t, i) => ({ id: t.id, ordinal: (i + 1) * 1000 }));
}

export const STATUS_GLYPHS = ["○", "◒", "✔"];
export function statusGlyph(cfg, status) {
  const i = cfg.statuses.findIndex((s) => sameStatus(s, status));
  if (i < 0) return "○";
  if (i === cfg.statuses.length - 1) return "✔";
  if (i === 0) return "○";
  return "◒";
}

// Split "a, b ,c" (or "@a @b") into a clean list.
export function splitList(text) {
  return String(text ?? "").split(/[,\n]/).map((s) => s.trim()).filter(Boolean);
}

export function normalizeAssignee(a) {
  const s = a.trim();
  return s.startsWith("@") ? s : `@${s}`;
}

const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const blank = (s) => s == null || String(s).trim() === "";

// The `backlog task edit` arguments that turn task `t` (a task-view JSON task) into `form`.
export function editArgs(t, form) {
  const args = [];
  if (form.title !== undefined && form.title.trim() && form.title.trim() !== t.title) args.push("--title", form.title.trim());
  if (form.status !== undefined && !sameStatus(form.status, t.status)) args.push("--status", form.status);
  if (form.priority !== undefined && lc(form.priority) !== lc(t.priority)) {
    if (form.priority) args.push("--priority", form.priority);
  }
  if (form.type !== undefined && lc(form.type) !== lc(t.type)) args.push("--type", form.type ?? "");
  if (form.milestone !== undefined && (form.milestone ?? null) !== (t.milestone ?? null)) {
    if (form.milestone) args.push("--milestone", form.milestone); else args.push("--clear-milestone");
  }
  if (form.assignees !== undefined) {
    const next = splitList(form.assignees).map(normalizeAssignee);
    if (!same(next, t.assignees ?? [])) args.push("--assignee", next.join(","));
  }
  if (form.labels !== undefined) {
    const next = splitList(form.labels);
    if (!same(next, t.labels ?? [])) next.length ? args.push("--label", next.join(",")) : args.push("--clear-labels");
  }
  if (form.dependencies !== undefined) {
    const next = splitList(form.dependencies).map((s) => s.toUpperCase());
    if (!same(next, t.dependencies ?? [])) next.length ? args.push("--depends-on", next.join(",")) : args.push("--clear-deps");
  }
  if (form.dueDate !== undefined && (form.dueDate.trim() || null) !== (t.dueDate ?? null)) {
    if (form.dueDate.trim()) args.push("--due-date", form.dueDate.trim()); else args.push("--clear-due-date");
  }
  const text = (key, flag, clear) => {
    if (form[key] === undefined) return;
    const prev = t[key] ?? "", next = form[key];
    if (next.trim() === String(prev).trim()) return;
    if (blank(next) && clear) args.push(clear); else args.push(flag, next);
  };
  text("description", "--description");
  text("implementationPlan", "--plan");
  text("implementationNotes", "--notes");
  text("finalSummary", "--final-summary", "--clear-final-summary");
  return args;
}

// `backlog task create` arguments from the new-task form.
export function createArgs(form) {
  const args = [form.title.trim()];
  if (!blank(form.description)) args.push("--description", form.description);
  if (form.status) args.push("--status", form.status);
  if (form.priority) args.push("--priority", form.priority);
  if (form.type) args.push("--type", form.type);
  if (form.milestone) args.push("--milestone", form.milestone);
  const assignees = splitList(form.assignees).map(normalizeAssignee);
  if (assignees.length) args.push("--assignee", assignees.join(","));
  const labels = splitList(form.labels);
  if (labels.length) args.push("--labels", labels.join(","));
  const deps = splitList(form.dependencies).map((s) => s.toUpperCase());
  if (deps.length) args.push("--depends-on", deps.join(","));
  if (!blank(form.parent)) args.push("--parent", form.parent.trim().toUpperCase());
  if (!blank(form.dueDate)) args.push("--due-date", form.dueDate.trim());
  for (const line of String(form.acceptanceCriteria ?? "").split("\n").map((s) => s.trim()).filter(Boolean)) args.push("--ac", line);
  return args;
}

export function shortDate(iso) {
  if (!iso) return "";
  return String(iso).replace("T", " ").replace(/:\d\dZ?$/, "").replace(/Z$/, "");
}

// The last non-empty line of an error, for a toast.
export function errorLine(r) {
  const lines = `${r?.stderr ?? ""}\n${r?.stdout ?? ""}`.split("\n").map((s) => s.trim()).filter(Boolean);
  return lines.find((l) => /error|unknown|invalid|not found|cannot/i.test(l)) ?? lines[0] ?? `exit ${r?.code}`;
}
