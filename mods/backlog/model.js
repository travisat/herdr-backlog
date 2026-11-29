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

// ---- Drafts, docs and decisions: read from their Markdown files ----

/**
 * `cli.dumpFolder` output: [{ path, text }], one per file. With `dir`, only records whose path is a
 * plain `.md` file under it are kept: a path is handed to an editor, so it must never be text a
 * file's contents could forge (an editor reads a leading "+" or "-" as a command or an option).
 */
export function parseDump(out, dir = null) {
  return String(out ?? "").split("\x1e").filter(Boolean).map((chunk) => {
    const nl = chunk.indexOf("\n");
    return nl < 0 ? { path: chunk.trim(), text: "" } : { path: chunk.slice(0, nl), text: chunk.slice(nl + 1) };
  }).filter((f) => dir == null || safePath(f.path, dir));
}

/** An absolute `.md` path inside `dir`, with no "..", newline or control characters. */
export function safePath(path, dir) {
  const p = String(path ?? "");
  return Boolean(dir) && p.startsWith(String(dir).replace(/\/+$/, "") + "/") && p.endsWith(".md")
    && !/[\x00-\x1f\x7f]/.test(p) && !p.split("/").includes("..");
}

const unquote = (v) => {
  const s = v.trim();
  if (s.length >= 2 && s[0] === "'" && s.at(-1) === "'") return s.slice(1, -1).replace(/''/g, "'");
  if (s.length >= 2 && s[0] === '"' && s.at(-1) === '"') { try { return JSON.parse(s); } catch { return s.slice(1, -1); } }
  return s;
};
const inlineList = (v) => v.trim().slice(1, -1).split(",").map((x) => unquote(x)).filter((x) => x !== "");

/**
 * Front matter as Backlog.md writes it: `key: value`, `key: []`, `key: [a, b]` and `key:` followed
 * by `  - item` lines. Returns { meta, body }. Not a YAML parser; enough for these files.
 */
export function parseFrontmatter(text) {
  const src = String(text ?? "").replace(/\r\n/g, "\n");
  const m = src.match(/^---\n([\s\S]*?)\n---\n?/);
  if (!m) return { meta: {}, body: src };
  const meta = {};
  let listKey = null;
  for (const line of m[1].split("\n")) {
    const item = line.match(/^\s+-\s+(.*)$/);
    if (item && listKey) { if (!Array.isArray(meta[listKey])) meta[listKey] = []; meta[listKey].push(unquote(item[1])); continue; }
    const kv = line.match(/^([A-Za-z0-9_]+):\s*(.*)$/);
    if (!kv) continue;
    const [, key, raw] = kv;
    // `key:` alone is a list only if `  - item` lines follow; otherwise an empty value.
    if (raw === "") { meta[key] = ""; listKey = key; continue; }
    listKey = null;
    meta[key] = raw.trim().startsWith("[") && raw.trim().endsWith("]") ? inlineList(raw) : unquote(raw);
  }
  return { meta, body: src.slice(m[0].length) };
}

const asList = (v) => (Array.isArray(v) ? v : v ? [v] : []);
const blockBetween = (body, begin, end) => {
  const i = body.indexOf(begin);
  if (i < 0) return null;
  const j = body.indexOf(end, i + begin.length);
  return j < 0 ? null : body.slice(i + begin.length, j).replace(/^\n+|\n+$/g, "");
};
/** The text inside `<!-- SECTION:NAME:BEGIN -->` … `END`, or null. */
export const sectionText = (body, name) => blockBetween(body, `<!-- SECTION:${name}:BEGIN -->`, `<!-- SECTION:${name}:END -->`);

/** `- [x] #1 text` lines inside `<!-- AC:BEGIN -->` (or DOD) as { index, text, checked }. */
export function parseChecklist(body, name) {
  const block = blockBetween(body, `<!-- ${name}:BEGIN -->`, `<!-- ${name}:END -->`) ?? "";
  const items = [];
  for (const line of block.split("\n")) {
    const m = line.match(/^\s*-\s*\[( |x|X)\]\s*(?:#(\d+)\s*)?(.*)$/);
    if (m) items.push({ index: m[2] ? Number(m[2]) : items.length + 1, text: m[3].trim(), checked: m[1] !== " " });
  }
  return items;
}

/** Comments: `key: value` lines, `---`, the body, `---`, for each one. */
export function parseComments(body) {
  const block = blockBetween(body, "<!-- COMMENTS:BEGIN -->", "<!-- COMMENTS:END -->");
  if (!block) return [];
  const parts = block.split(/^---$/m).map((s) => s.replace(/^\n+|\n+$/g, ""));
  const out = [];
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const meta = {};
    for (const l of parts[i].split("\n")) { const kv = l.match(/^([a-z_]+):\s*(.*)$/i); if (kv) meta[kv[1]] = unquote(kv[2]); }
    out.push({ index: out.length + 1, author: meta.author ?? null, createdAt: meta.created ?? meta.created_date ?? null, body: parts[i + 1] });
  }
  return out;
}

/** A draft file as the task object the panel draws (the fields `task view --json` has). */
export function parseDraft({ path, text }) {
  const { meta, body } = parseFrontmatter(text);
  if (!meta.id) return null;
  const ac = parseChecklist(body, "AC");
  return {
    id: String(meta.id).toUpperCase(), title: String(meta.title || ""), status: String(meta.status || "Draft"), path, draft: true,
    type: meta.type || null, priority: meta.priority || null, milestone: meta.milestone || null,
    assignees: asList(meta.assignee ?? meta.assignees), labels: asList(meta.labels), dependencies: asList(meta.dependencies),
    references: asList(meta.references), documentation: asList(meta.documentation), modifiedFiles: asList(meta.modified_files),
    parentTaskId: meta.parent_task_id || meta.parent || null, dueDate: meta.due_date || null,
    ordinal: meta.ordinal != null && meta.ordinal !== "" ? Number(meta.ordinal) : null,
    createdAt: meta.created_date || null, updatedAt: meta.updated_date || null,
    description: sectionText(body, "DESCRIPTION") ?? "", implementationPlan: sectionText(body, "PLAN") ?? "",
    implementationNotes: sectionText(body, "NOTES") ?? "", finalSummary: sectionText(body, "FINAL_SUMMARY") ?? "",
    acceptanceCriteria: ac, definitionOfDone: parseChecklist(body, "DOD"), comments: parseComments(body),
    acceptanceCriteriaCount: ac.length, acceptanceCriteriaCompleted: ac.filter((x) => x.checked).length,
  };
}

/** A document: { id, title, type, tags, createdAt, updatedAt, path, folder, content }. */
export function parseDoc({ path, text }, docsDir = "") {
  const { meta, body } = parseFrontmatter(text);
  if (!meta.id) return null;
  const rel = docsDir && path.startsWith(docsDir + "/") ? path.slice(docsDir.length + 1) : path.split("/").pop();
  const folder = rel.includes("/") ? rel.slice(0, rel.lastIndexOf("/")) : "";
  return { id: String(meta.id), title: String(meta.title || meta.id), type: meta.type ? String(meta.type) : null, tags: asList(meta.tags), createdAt: meta.created_date || null, updatedAt: meta.updated_date || null, path, folder, content: body.replace(/^\n+/, "") };
}

export const DECISION_SECTIONS = [["context", "CONTEXT", "Context"], ["decision", "DECISION", "Decision"], ["consequences", "CONSEQUENCES", "Consequences"], ["alternatives", "ALTERNATIVES", "Alternatives"]];

/** A decision: { id, title, status, date, supersededBy, path, context, decision, consequences, alternatives }. */
export function parseDecision({ path, text }) {
  const { meta, body } = parseFrontmatter(text);
  if (!meta.id) return null;
  const d = { id: String(meta.id), title: String(meta.title || meta.id), status: String(meta.status || "proposed"), date: meta.date || null, updatedAt: meta.updated_date || null, supersededBy: meta.superseded_by || null, path };
  for (const [key, name] of DECISION_SECTIONS) d[key] = sectionText(body, name) ?? "";
  // A decision written by hand without any markers: its whole body as the context. (A new one from
  // `decision create` has the markers with nothing between them, and stays empty.)
  if (DECISION_SECTIONS.every(([, name]) => sectionText(body, name) === null)) d.context = body.trim();
  return d;
}

/** IDs like doc-12 and decision-3 in number order. */
export const byId = (a, b) => compareIds(String(a.id).toUpperCase(), String(b.id).toUpperCase());

/** Rows matching a search: every word in the ID, title or the given extra fields. */
export function matchText(items, query, fields = () => []) {
  const words = lc(query).trim().split(/\s+/).filter(Boolean);
  if (!words.length) return items;
  return items.filter((x) => { const hay = lc([x.id, x.title, ...fields(x)].join(" ")); return words.every((w) => hay.includes(w)); });
}

// `backlog decision create|edit` arguments for what changed.
export function decisionArgs(prev, form) {
  const args = [];
  if (form.title?.trim() && form.title.trim() !== (prev.title ?? "")) args.push("--title", form.title.trim());
  if (form.status?.trim() && lc(form.status.trim()) !== lc(prev.status)) args.push("--status", form.status.trim());
  for (const [key] of DECISION_SECTIONS) {
    const next = form[key] ?? "";
    if (next.trim() !== String(prev[key] ?? "").trim()) args.push(`--${key}`, next);
  }
  return args;
}
export function decisionCreateArgs(form) {
  const args = [form.title.trim()];
  if (form.status?.trim()) args.push("--status", form.status.trim());
  for (const [key] of DECISION_SECTIONS) if (!blank(form[key])) args.push(`--${key}`, form[key]);
  return args;
}

// `backlog doc update` arguments for what changed.
export function docArgs(prev, form) {
  const args = [];
  if (form.title?.trim() && form.title.trim() !== prev.title) args.push("--title", form.title.trim());
  if (form.type && form.type !== prev.type) args.push("--type", form.type);
  const tags = splitList(form.tags ?? "");
  if (!same(tags, prev.tags ?? [])) args.push("--tags", tags.join(","));
  if (form.content !== undefined && form.content.trim() !== String(prev.content ?? "").trim()) args.push("--content", form.content);
  return args;
}

// ---- Statistics ----

const DAY = 86400000;
const time = (iso) => { const n = Date.parse(iso ?? ""); return Number.isFinite(n) ? n : null; };

/**
 * What the Statistics page shows, from the task list: totals, completion, counts by status,
 * priority, type, assignee and milestone, recent activity, stale and blocked tasks, and age.
 */
export function projectStats(tasks, cfg, milestones = [], now = Date.now()) {
  const last = cfg.statuses.at(-1);
  const isDone = (t) => sameStatus(t.status, last);
  const count = (keyOf) => {
    const m = new Map();
    for (const t of tasks) for (const k of keyOf(t)) m.set(k, (m.get(k) ?? 0) + 1);
    return m;
  };
  const statusCounts = count((t) => [t.status ?? ""]);
  const byStatus = [...cfg.statuses, ...[...statusCounts.keys()].filter((s) => !cfg.statuses.some((c) => sameStatus(c, s)))]
    .map((s) => ({ key: s, count: [...statusCounts].filter(([k]) => sameStatus(k, s)).reduce((n, [, c]) => n + c, 0) }));
  const pri = count((t) => [lc(t.priority) || ""]);
  const byPriority = [...cfg.priorities.map((p) => ({ key: p, count: pri.get(lc(p)) ?? 0 })), { key: "", count: pri.get("") ?? 0 }];
  const sorted = (m) => [...m].map(([key, n]) => ({ key, count: n })).sort((a, b) => b.count - a.count || String(a.key).localeCompare(String(b.key)));
  const byType = sorted(count((t) => [t.type || ""]));
  const byAssignee = sorted(count((t) => (t.assignees?.length ? t.assignees : [""])));
  const byLabel = sorted(count((t) => t.labels ?? [])).slice(0, 12);
  const byMilestone = milestones.map((m) => {
    const own = tasks.filter((t) => t.milestone === m.id || lc(t.milestone) === lc(m.title));
    return { key: m.id, title: m.title, total: own.length, done: own.filter(isDone).length, completed: m.completed };
  }).filter((m) => m.total);
  const open = tasks.filter((t) => !isDone(t));
  const ages = open.map((t) => time(t.createdAt)).filter((n) => n != null).map((n) => (now - n) / DAY);
  const recent = (key) => tasks.filter((t) => time(t[key]) != null).sort((a, b) => time(b[key]) - time(a[key])).slice(0, 6);
  const done = tasks.filter(isDone).length;
  return {
    total: tasks.length, done, open: open.length,
    completion: tasks.length ? Math.round((done / tasks.length) * 100) : 0,
    byStatus, byPriority, byType, byAssignee, byLabel, byMilestone,
    recentlyCreated: recent("createdAt"), recentlyUpdated: recent("updatedAt"),
    stale: open.filter((t) => { const u = time(t.updatedAt) ?? time(t.createdAt); return u != null && now - u > 30 * DAY; }),
    blocked: open.filter((t) => t.isReady === false && (t.dependencies ?? []).length),
    averageAge: ages.length ? Math.round(ages.reduce((a, b) => a + b, 0) / ages.length) : 0,
    createdLastWeek: tasks.filter((t) => (time(t.createdAt) ?? 0) > now - 7 * DAY).length,
    doneLastWeek: tasks.filter((t) => isDone(t) && (time(t.updatedAt) ?? 0) > now - 7 * DAY).length,
  };
}
