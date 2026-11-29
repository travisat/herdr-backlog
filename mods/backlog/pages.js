// The board's other pages, as in `backlog browser`: Drafts, Docs, Decisions and Statistics.
// Methods mixed into the board (main.js), so `this` is the board. Drafts are task-shaped and use
// the board's own detail panel and forms; docs and decisions have a list beside a reader that
// turns into a form for editing. Every change goes through the `backlog` CLI.
import { div } from "gpui-kit";
import { v_flex, h_flex, Input, Textarea, TextView, InputState, TextareaState } from "gpui-base";
import { notify } from "herdr";
import * as M from "./model.js";
import { backlog, dumpFolder } from "./cli.js";
import { S, mono, stop, icon, priorityColor, statusColor, pill, button, choices, sectionTitle, field, inputBox } from "./ui.js";

/** [key, icon, label] for the view switch, in order (Tab cycles, 1-6 jump). */
export const VIEWS = [
  ["kanban", "board", "Board"], ["list", "list", "List"], ["drafts", "draft", "Drafts"],
  ["docs", "doc", "Docs"], ["decisions", "decision", "Decisions"], ["stats", "stats", "Statistics"],
];
export const TASK_VIEWS = ["kanban", "list"];
const DOC_TYPES = ["readme", "guide", "specification", "other"];
const DECISION_STATUSES = ["proposed", "accepted", "rejected", "superseded"];
const SPIN = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
// Long documents: Markdown this long is drawn as plain text, so a 60 KB dev log can't run past
// the render deadline.
const MARKDOWN_LIMIT = 200000;

const NOUN = { drafts: ["draft", "drafts"], docs: ["doc", "docs"], decisions: ["decision", "decisions"] };

export const PageMethods = {
  isTaskView(v = this.view) { return TASK_VIEWS.includes(v); },
  isPage(v = this.view) { return !TASK_VIEWS.includes(v); },

  // ---- Switching ----

  setView(cx, v) {
    if (!VIEWS.some(([k]) => k === v) || v === this.view) return;
    if (this.form) { notify({ title: "Save or cancel the form first", level: "warning", timeout: 2500 }); return; }
    const wasTask = this.isTaskView(), nowTask = this.isTaskView(v);
    this.view = v; this.saveViewState();
    this.menu = null; this.move = null; this.drag = null;
    if (!(wasTask && nowTask)) { this.panel = null; this.confirm = null; }
    if (nowTask) { if (this.sel) this.scrollTo(this.sel); }
    else cx.spawn(async (cx) => { await this.loadPage(cx, v); this.openPageSelection(cx); });
    cx.notify();
  },

  cycleView(cx, dir) {
    const i = VIEWS.findIndex(([k]) => k === this.view);
    this.setView(cx, VIEWS[(i + dir + VIEWS.length) % VIEWS.length][0]);
  },

  // ---- Loading ----

  async loadPage(cx, v = this.view) {
    if (!this.project) return;
    if (v === "stats") { await Promise.all(["drafts", "docs", "decisions"].map((k) => this.loadPage(cx, k))); return; }
    if (!NOUN[v]) return;
    const dir = `${this.project.dir}/${v}`;
    const seq = (this.pageSeq[v] = (this.pageSeq[v] ?? 0) + 1);
    const r = await dumpFolder(dir, this.on);
    if (seq !== this.pageSeq[v]) return;
    if (r.code !== 0) { this.error = M.errorLine(r); cx.notify(); return; }
    const files = M.parseDump(r.stdout, dir);
    const parse = v === "drafts" ? M.parseDraft : v === "docs" ? (f) => M.parseDoc(f, dir) : M.parseDecision;
    let items = files.map(parse).filter(Boolean);
    items = v === "drafts" ? items.sort(M.compareTasks) : items.sort(v === "docs" ? (a, b) => (a.folder || "").localeCompare(b.folder || "") || a.title.localeCompare(b.title) : M.byId);
    this.pages[v] = items;
    const sel = this.pageSel[v];
    if (!sel || !items.some((x) => x.id === sel)) this.pageSel[v] = this.pageItems(v)[0]?.id ?? null;
    // Keep an open draft panel or reader on fresh data.
    if (v === "drafts" && this.panel?.kind === "view" && this.panel.task?.draft) {
      const d = items.find((x) => x.id === this.panel.id);
      if (d) this.panel.task = d; else if (!this.form) this.panel = null;
    }
    cx.notify();
  },

  // A page's items after the search box (and, for drafts, the filters).
  pageItems(v = this.view) {
    const items = this.pages[v] ?? [];
    if (v === "drafts") return M.filterTasks(items, { ...this.f, searchIds: null }, this.milestones);
    if (v === "docs") return M.matchText(items, this.f.query, (d) => [d.type ?? "", d.folder, ...(d.tags ?? []), d.content]);
    if (v === "decisions") return M.matchText(items, this.f.query, (d) => [d.status, ...M.DECISION_SECTIONS.map(([k]) => d[k])]);
    return items;
  },

  pageItem(v, id) { return (this.pages[v] ?? []).find((x) => x.id === id) ?? null; },

  // ---- Selection ----

  selectPage(cx, id, open = true) {
    if (!id) return;
    const v = this.view;
    this.pageSel[v] = id;
    const i = this.pageItems(v).findIndex((x) => x.id === id);
    if (i >= 0) this.pageScroll.scroll_to_item(i);
    if (open && !this.form) this.openPageItem(cx, id);
    cx.notify();
  },

  openPageItem(cx, id) {
    if (!id || this.form) return;
    const v = this.view;
    if (v === "drafts") { const d = this.pageItem("drafts", id); if (d) this.panel = { kind: "view", id, task: d }; }
    else if (v === "docs") this.panel = { kind: "doc", id };
    else if (v === "decisions") this.panel = { kind: "decision", id };
    this.readerScroll.scroll_to_item(0); this.panelScroll.scroll_to_item(0);
    cx.notify();
  },

  // Docs and decisions show the selected one beside the list as soon as the page opens.
  openPageSelection(cx) {
    if (this.panel || this.form || !["docs", "decisions"].includes(this.view)) return;
    if (this.narrow()) return;
    this.openPageItem(cx, this.pageSel[this.view]);
  },

  stepPage(cx, dy) {
    const items = this.pageItems(), i = items.findIndex((x) => x.id === this.pageSel[this.view]);
    const next = items[Math.max(0, Math.min(items.length - 1, i < 0 ? 0 : i + dy))];
    if (next) this.selectPage(cx, next.id, Boolean(this.panel) && !this.form);
  },

  currentPageId() {
    const p = this.panel;
    if (p && !["create", "doc-create", "decision-create"].includes(p.kind) && p.id) return p.id;
    return this.pageSel[this.view] ?? null;
  },

  // ---- Keys on a page; true when the key was used ----

  pageKey(cx, k, ch) {
    const v = this.view;
    switch (true) {
      case k === "escape" || ch === "q":
        if (this.panel) this.closePanel(cx); else if (this.filtersOn()) this.clearFilters(cx); return true;
      case ch === "?": this.help = true; return true;
      case ch === "n": if (v !== "stats") this.startNew(cx); return true;
      case ch === "r": cx.spawn(async (cx) => { await this.reload(cx, true); }); return true;
      case v === "stats": return false; // no search box, no items
      case ch === "/": this.search.focus(); return true;
      // An open edit or new form closes only by Esc, Cancel or saving: item keys wait.
      case Boolean(this.form): return true;
      case k === "up" || ch === "k" || k === "left" || ch === "h": this.stepPage(cx, -1); return true;
      case k === "down" || ch === "j" || k === "right" || ch === "l": this.stepPage(cx, 1); return true;
      case k === "enter": {
        const id = this.pageSel[v];
        if (this.panel && this.panel.id === id) this.closePanel(cx); else this.openPageItem(cx, id);
        return true;
      }
      case ch === "e": this.editPageItem(cx, this.currentPageId()); return true;
      case ch === "a": this.askArchive(cx, this.currentPageId()); return true;
      case ch === "y": this.copyId(cx, this.currentPageId()); return true;
      case ch === "o": { const it = this.pageItem(v, this.currentPageId()); if (it?.path && this.editorHere()) this.openFile(it.path); return true; }
      case v === "drafts" && (ch === "P" || k === "shift-p"): this.promoteDraft(cx, this.currentPageId()); return true;
      case v === "drafts" && ["t", "p", "i", "u", "f"].includes(ch):
        this.openMenu(cx, { t: "type", p: "priority", i: "milestone", u: "assignee", f: "labels" }[ch]); return true;
      default: return false;
    }
  },

  // ---- Actions ----

  startNew(cx) {
    if (this.view === "docs") return this.startDocForm(cx, null);
    if (this.view === "decisions") return this.startDecisionForm(cx, null);
    return this.startCreate(cx); // tasks, and drafts (it checks the view)
  },

  newLabel() {
    return { drafts: "New draft", docs: "New doc", decisions: "New decision" }[this.view] ?? "New task";
  },

  editPageItem(cx, id) {
    const it = this.pageItem(this.view, id);
    if (!it) return;
    if (this.view === "drafts") return this.startEdit(cx, it);
    if (this.view === "docs") return this.startDocForm(cx, it);
    if (this.view === "decisions") return this.startDecisionForm(cx, it);
  },

  // The CLI noun for the task-shaped item in the panel.
  itemCmd() { return this.panel?.task?.draft || (this.view === "drafts" && this.panel?.kind === "create") ? "draft" : "task"; },

  promoteDraft(cx, id) {
    if (!id) return;
    const title = this.pageItem("drafts", id)?.title;
    cx.spawn(async (cx) => {
      const r = await this.cli(cx, ["draft", "promote", id], { reload: false });
      if (r.code !== 0) return;
      if (this.panel?.id === id) this.panel = null;
      await this.reload(cx);
      // The CLI doesn't say the new ID: the newest task with the draft's title.
      const made = this.tasks.filter((x) => x.title === title).sort((a, b) => M.compareIds(b.id, a.id))[0];
      notify({ title: `Promoted ${id}`, body: made ? `Now ${made.id} on the board` : "Now a task on the board", level: "success", timeout: 2500 });
    });
  },

  // Drafts take only a title, description, assignees and labels when made; the rest is an edit.
  saveDraftCreate(cx) {
    const f = this.form;
    const title = f.title.value().trim();
    if (!title) { notify({ title: "A draft needs a title", level: "warning", timeout: 2500 }); f.title.focus(); return; }
    const args = [title];
    const desc = f.description.value();
    if (desc.trim()) args.push("--description", desc);
    const assignees = M.splitList(f.assignees.value()).map(M.normalizeAssignee);
    if (assignees.length) args.push("--assignee", assignees.join(","));
    const labels = M.splitList(f.labels.value());
    if (labels.length) args.push("--labels", labels.join(","));
    const more = [];
    if (f.priority) more.push("--priority", f.priority);
    if (f.type) more.push("--type", f.type);
    if (f.milestone) more.push("--milestone", f.milestone);
    const deps = M.splitList(f.dependencies.value()).map((s) => s.toUpperCase());
    if (deps.length) more.push("--depends-on", deps.join(","));
    if (f.dueDate.value().trim()) more.push("--due-date", f.dueDate.value().trim());
    for (const line of f.acceptanceCriteria.value().split("\n").map((s) => s.trim()).filter(Boolean)) more.push("--ac", line);
    cx.spawn(async (cx) => {
      const r = await this.cli(cx, ["draft", "create", ...args, "--plain"], { reload: false });
      if (r.code !== 0) return;
      const id = (r.stdout.match(/Created draft ([A-Za-z]+-\d+)/) ?? r.stdout.match(/^Task ([A-Za-z]+-\d+) - /m) ?? [])[1];
      if (id && more.length) await this.cli(cx, ["draft", "edit", id, ...more], { reload: false });
      this.releaseForm(); this.panel = null; this.focusBoard();
      await this.loadPage(cx, "drafts");
      if (id) { this.pageSel.drafts = id; this.openPageItem(cx, id); }
      notify({ title: `Created ${id ?? "draft"}`, body: title, level: "success", timeout: 2500 });
      cx.notify();
    });
  },

  // ---- Doc and decision forms ----

  startDocForm(cx, doc) {
    this.releaseForm();
    this.form = {
      title: this.newField("title", doc?.title ?? "", false, "Document title"),
      tags: this.newField("tags", (doc?.tags ?? []).join(", "), false, "tag, other"),
      path: this.newField("path", "", false, "Folder under docs (optional)"),
      content: this.bigField("content", doc?.content ?? "", "Markdown"),
      type: doc ? doc.type : "other", // an edit leaves a missing type missing
    };
    this.form.title.on("submit", (_e, cx) => this.saveForm(cx));
    this.panel = doc ? { kind: "doc-edit", id: doc.id, item: doc } : { kind: "doc-create" };
    this.readerScroll.scroll_to_item(0);
    this.form.title.focus();
    cx.notify();
  },

  startDecisionForm(cx, d) {
    this.releaseForm();
    this.form = {
      title: this.newField("title", d?.title ?? "", false, "Decision title"),
      status: d?.status ?? "proposed",
    };
    for (const [key, , label] of M.DECISION_SECTIONS) this.form[key] = this.newField(key, d?.[key] ?? "", true, label);
    this.form.title.on("submit", (_e, cx) => this.saveForm(cx));
    this.panel = d ? { kind: "decision-edit", id: d.id, item: d } : { kind: "decision-create" };
    this.readerScroll.scroll_to_item(0);
    this.form.title.focus();
    cx.notify();
  },

  bigField(name, value, placeholder) {
    const st = TextareaState.new({ value: value ?? "", placeholder });
    st.set_auto_grow(12, 60);
    this.track(st, name);
    return st;
  },

  // Ctrl+S, Save and Enter in a title: whichever form is open.
  saveForm(cx) {
    const k = this.panel?.kind;
    if (k === "create") return this.view === "drafts" ? this.saveDraftCreate(cx) : this.saveCreate(cx);
    if (k === "edit") return this.saveEdit(cx);
    if (k === "doc-edit" || k === "doc-create") return this.saveDoc(cx);
    if (k === "decision-edit" || k === "decision-create") return this.saveDecision(cx);
  },

  cancelForm(cx) {
    const p = this.panel;
    this.releaseForm();
    if (p?.kind === "doc-edit") this.panel = { kind: "doc", id: p.id };
    else if (p?.kind === "decision-edit") this.panel = { kind: "decision", id: p.id };
    else if (p?.kind === "edit" && p.task?.draft) this.panel = { kind: "view", id: p.id, task: this.pageItem("drafts", p.id) ?? p.task };
    else if (p?.kind === "edit") { this.cxDetail(cx, p.id); }
    else this.panel = null;
    this.focusBoard(); cx.notify();
  },

  saveDoc(cx) {
    const p = this.panel, f = this.form;
    const title = f.title.value().trim();
    if (!title) { notify({ title: "A document needs a title", level: "warning", timeout: 2500 }); f.title.focus(); return; }
    const content = f.content.value();
    cx.spawn(async (cx) => {
      let id = p.id;
      if (p.kind === "doc-create") {
        const args = ["doc", "create", title, "--type", f.type];
        const path = f.path.value().trim();
        if (path) args.push("--path", path);
        const r = await this.cli(cx, [...args, "--plain"], { reload: false });
        if (r.code !== 0) return;
        id = (r.stdout.match(/Created document (\S+)/) ?? [])[1];
        const more = [];
        const tags = M.splitList(f.tags.value());
        if (tags.length) more.push("--tags", tags.join(","));
        if (content.trim()) more.push("--content", content);
        if (id && more.length) await this.cli(cx, ["doc", "update", id, ...more], { reload: false });
        notify({ title: `Created ${id ?? "document"}`, body: title, level: "success", timeout: 2500 });
      } else {
        const args = M.docArgs(p.item, { title, type: f.type, tags: f.tags.value(), content });
        if (args.length) { const r = await this.cli(cx, ["doc", "update", id, ...args], { reload: false }); if (r.code !== 0) return; }
      }
      this.releaseForm(); this.focusBoard();
      await this.loadPage(cx, "docs");
      if (id) { this.pageSel.docs = id; this.panel = { kind: "doc", id }; } else this.panel = null;
      cx.notify();
    });
  },

  saveDecision(cx) {
    const p = this.panel, f = this.form;
    const title = f.title.value().trim();
    if (!title) { notify({ title: "A decision needs a title", level: "warning", timeout: 2500 }); f.title.focus(); return; }
    const form = { title, status: f.status };
    for (const [key] of M.DECISION_SECTIONS) form[key] = f[key].value();
    cx.spawn(async (cx) => {
      let id = p.id;
      if (p.kind === "decision-create") {
        const r = await this.cli(cx, ["decision", "create", ...M.decisionCreateArgs(form), "--plain"], { reload: false });
        if (r.code !== 0) return;
        id = (r.stdout.match(/Created decision (\S+)/) ?? [])[1];
        notify({ title: `Created ${id ?? "decision"}`, body: title, level: "success", timeout: 2500 });
      } else {
        const args = M.decisionArgs(p.item, form);
        if (args.length) { const r = await this.cli(cx, ["decision", "edit", id, ...args], { reload: false }); if (r.code !== 0) return; }
      }
      this.releaseForm(); this.focusBoard();
      await this.loadPage(cx, "decisions");
      if (id) { this.pageSel.decisions = id; this.panel = { kind: "decision", id }; } else this.panel = null;
      cx.notify();
    });
  },

  setDecisionStatus(cx, d, status) {
    if (M.lc(status) === M.lc(d.status)) return;
    d.status = status; cx.notify();
    cx.spawn(async (cx) => { await this.cli(cx, ["decision", "edit", d.id, "--status", status], { reload: false, ok: `${d.id} → ${status}` }); await this.loadPage(cx, "decisions"); });
  },

  // Archive for a page item: the confirm card's Enter.
  archivePageItem(cx, id) {
    const v = this.view, noun = { drafts: "draft", docs: "doc", decisions: "decision" }[v];
    if (!noun) return;
    if (this.panel?.id === id) { this.releaseForm(); this.panel = null; }
    const items = this.pageItems(v), i = items.findIndex((x) => x.id === id);
    this.pageSel[v] = (items[i + 1] ?? items[i - 1])?.id ?? null;
    this.pages[v] = (this.pages[v] ?? []).filter((x) => x.id !== id);
    cx.notify();
    cx.spawn(async (cx) => {
      await this.cli(cx, [noun, "archive", id], { reload: false, ok: `Archived ${id}` });
      await this.loadPage(cx, v);
      this.openPageSelection(cx);
    });
  },

  // ---- Drawing ----

  pageBody(t, narrow) {
    const v = this.view;
    if (v === "stats") return this.statsView(t);
    if (!this.pages[v]) return this.centered(t, [div().text_color(t.muted).frames(SPIN, 90), div().text_color(t.muted).child(`Loading ${NOUN[v][1]}…`)]);
    if (v === "drafts") {
      return h_flex().flex_1().min_h(0).w_full()
        .when(!(this.panel && narrow), (el) => el.child(v_flex().flex_1().min_w(0).h_full().child(this.pageList(t))))
        .when(Boolean(this.panel), (el) => el.child(this.panelView(t, narrow)));
    }
    // Docs and decisions: a list beside a reader that takes the rest.
    const open = Boolean(this.panel);
    const listW = Math.max(240, Math.min(360, this.size.width * 0.3));
    return h_flex().flex_1().min_h(0).w_full()
      .when(!(open && narrow), (el) => el.child(v_flex().h_full().when(narrow, (e) => e.flex_1()).when(!narrow, (e) => e.w(listW).flex_none().border_r(1).border_color(t.border)).child(this.pageList(t))))
      .when(!narrow || open, (el) => el.child(v_flex().flex_1().min_w(0).h_full().bg(t.chrome).child(open ? this.readerView(t) : this.readerEmpty(t))));
  },

  readerEmpty(t) {
    const [one] = NOUN[this.view];
    return this.centered(t, [icon(this.view === "docs" ? "doc" : "decision", 28, t.dim), div().text_color(t.muted).child(`Pick a ${one}, or N for a new one`)]);
  },

  pageList(t) {
    const v = this.view, s = S(), items = this.pageItems(v), all = this.pages[v] ?? [];
    if (!items.length) {
      const [one, many] = NOUN[v];
      return this.centered(t, [
        icon(VIEWS.find(([k]) => k === v)[1], 28, t.dim),
        div().text_color(t.muted).child(all.length ? `No ${many} match` : `No ${many} yet`),
        all.length ? div() : button(t, "page-new", `New ${one}`, (_e, cx) => this.startNew(cx), { primary: true, icon: "plus", kbd: "N" }),
      ]);
    }
    const rows = [];
    let folder = null;
    items.forEach((it) => {
      if (v === "docs" && (it.folder || "") !== folder) {
        folder = it.folder || "";
        if (folder || items.some((x) => x.folder)) rows.push(h_flex().id(`pf-${folder || "root"}`).h(26).px(12).gap(6).items_center().bg(t.chrome).border_b(1).border_color(t.border)
          .text_size(s.tiny).text_color(t.muted).child(icon("folder", 12, t.muted)).child(folder || "docs"));
      }
      rows.push(this.pageRow(t, it, s));
    });
    return v_flex().id(`plist-${v}`).flex_1().min_h(0).w_full().overflow_y_scrollbar().track_scroll(this.pageScroll).children(rows);
  },

  pageRow(t, it, s) {
    const v = this.view, sel = this.pageSel[v] === it.id, open = this.panel?.id === it.id;
    const row = (this.view === "drafts" ? h_flex().h(32).px(14).gap(10) : v_flex().px(12).py(7).gap(3))
      .id(`prow-${it.id}`).w_full().cursor_pointer().items_start()
      .bg(sel ? t.selected : "#00000000").border_b(1).border_color(t.border).hover((st) => st.bg(t.hover))
      .when(open, (el) => el.border_color(t.accent)) // the open one: its bottom line in accent
      .on_mouse_down("left", stop).on_click((_e, cx) => { this.focusBoard(); this.selectPage(cx, it.id, true); });
    if (v === "drafts") {
      return row.items_center()
        .child(div().w(84).flex_none().font_family(mono()).text_size(s.tiny).text_color(t.muted).child(it.id))
        .child(div().flex_1().min_w(0).truncate().child(it.title))
        .children((it.labels ?? []).slice(0, 3).map((l) => pill(t, l)))
        .when(it.acceptanceCriteriaCount > 0, (el) => el.child(pill(t, `${it.acceptanceCriteriaCompleted}/${it.acceptanceCriteriaCount}`, { icon: "check" })))
        .when((it.assignees ?? []).length > 0, (el) => el.child(div().flex_none().text_size(s.tiny).text_color(t.muted).child(it.assignees.join(", "))))
        .child(h_flex().w(70).flex_none().gap(4).items_center().text_size(s.tiny).text_color(priorityColor(t, it.priority))
          .when(Boolean(it.priority), (el) => el.child(div().size(7).rounded_full().bg(priorityColor(t, it.priority))).child(it.priority)));
    }
    const top = h_flex().w_full().gap(6).items_center()
      .child(div().flex_none().font_family(mono()).text_size(s.tiny).text_color(t.muted).child(it.id))
      .child(div().flex_1())
      .when(v === "docs" && Boolean(it.type), (el) => el.child(pill(t, it.type, { bg: t.raised })))
      .when(v === "decisions", (el) => el.child(this.decisionPill(t, it.status)));
    return row.child(top).child(div().w_full().text_size(s.body).truncate().child(it.title))
      .when(v === "docs" && (it.tags ?? []).length > 0, (el) => el.child(h_flex().gap(4).flex_wrap().children(it.tags.slice(0, 4).map((x) => pill(t, x)))));
  },

  decisionColor(t, status) {
    return { accepted: t.done, proposed: t.working, rejected: t.ansi1, superseded: t.dim, deprecated: t.dim }[M.lc(status)] ?? t.muted;
  },
  decisionPill(t, status) {
    const c = this.decisionColor(t, status);
    return pill(t, status ?? "", { color: c, bg: t.raised });
  },

  markdown(id, text) {
    const s = S();
    if (String(text ?? "").length > MARKDOWN_LIMIT) return div().w_full().font_family(mono()).text_size(s.small).child(text);
    return TextView.markdown(id, text ?? "").selectable(true).w_full().text_size(s.body);
  },

  readerHead(t, left, right) {
    return h_flex().h(46).flex_none().w_full().px(16).gap(8).items_center().border_b(1).border_color(t.border)
      .child(h_flex().flex_1().min_w(0).gap(8).items_center().children(left))
      .children(right)
      .child(button(t, "reader-close", null, (_e, cx) => this.closePanel(cx), { quiet: true, icon: "close" }));
  },

  readerScrollBox(content) {
    return v_flex().id("reader-scroll").flex_1().min_h(0).w_full().overflow_y_scrollbar().track_scroll(this.readerScroll)
      .child(v_flex().w_full().max_w(920).mx_auto().px(24).py(18).gap(10).child(content));
  },

  readerView(t) {
    const p = this.panel;
    if (p.kind === "doc-edit" || p.kind === "doc-create") return this.docForm(t);
    if (p.kind === "decision-edit" || p.kind === "decision-create") return this.decisionForm(t);
    const it = this.pageItem(this.view, p.id);
    if (!it) return this.centered(t, [div().text_color(t.muted).child(`${p.id} isn't here any more`)]);
    const s = S();
    const actions = [
      button(t, "r-copy", null, (_e, cx) => this.copyId(cx, it.id), { quiet: true, icon: "copy" }),
      button(t, "r-open", null, (_e, cx) => { if (this.editorHere()) this.openFile(it.path); }, { quiet: true, icon: "external" }),
      button(t, "r-archive", null, (_e, cx) => this.askArchive(cx, it.id), { quiet: true, icon: "archive" }),
      button(t, "r-edit", "Edit", (_e, cx) => this.editPageItem(cx, it.id), { icon: "edit", kbd: "E" }),
    ];
    const dates = M.shortDate(it.createdAt ?? it.date) + (it.updatedAt ? `  ·  updated ${M.shortDate(it.updatedAt)}` : "");
    if (p.kind === "doc") {
      const head = this.readerHead(t, [icon("doc", 15, t.accent), div().flex_none().font_family(mono()).text_size(s.small).text_color(t.muted).child(it.id),
        it.folder ? div().min_w(0).truncate().text_size(s.small).text_color(t.dim).child(it.folder) : null].filter(Boolean), actions);
      const body = v_flex().w_full().gap(10)
        .child(div().w_full().text_size(s.title + 2).font_semibold().child(it.title))
        .child(h_flex().gap(6).flex_wrap().items_center()
          .when(Boolean(it.type), (el) => el.child(pill(t, it.type, { bg: t.raised, size: s.small, h: 20 })))
          .children((it.tags ?? []).map((x) => pill(t, x, { size: s.small, h: 20 })))
          .child(div().text_size(s.tiny).text_color(t.dim).child(dates)))
        .child(div().h(1).w_full().bg(t.border))
        .child(it.content.trim() ? this.markdown(`doc-${it.id}`, it.content) : div().text_color(t.dim).child("Empty document. E to write it."));
      return v_flex().size_full().child(head).child(this.readerScrollBox(body));
    }
    // Decision
    const head = this.readerHead(t, [icon("decision", 15, this.decisionColor(t, it.status)), div().flex_none().font_family(mono()).text_size(s.small).text_color(t.muted).child(it.id)], actions);
    const statusOpts = [...new Set([...DECISION_STATUSES, M.lc(it.status)])].map((x) => [x, x[0].toUpperCase() + x.slice(1), this.decisionColor(t, x)]);
    const link = (id) => h_flex().id(`dlink-${id}`).h(20).px(6).items_center().rounded(4).cursor_pointer().bg(t.raised)
      .font_family(mono()).text_size(s.tiny).text_color(t.accent).hover((st) => st.bg(t.hover))
      .on_mouse_down("left", stop).on_click((_e, cx) => this.selectPage(cx, id, true)).child(id);
    const body = v_flex().w_full().gap(10)
      .child(div().w_full().text_size(s.title + 2).font_semibold().child(it.title))
      .child(field(t, "Status", choices(t, "dec-status", statusOpts, M.lc(it.status), (k, cx) => this.setDecisionStatus(cx, it, k))))
      .child(field(t, "Date", div().text_size(s.small).text_color(t.muted).child(dates)))
      .when(Boolean(it.supersededBy), (el) => el.child(field(t, "Superseded by", link(it.supersededBy))))
      .children(M.DECISION_SECTIONS.flatMap(([key, , label]) => it[key]?.trim() ? [sectionTitle(t, label), this.markdown(`dec-${it.id}-${key}`, it[key])] : []))
      .when(M.DECISION_SECTIONS.every(([key]) => !it[key]?.trim()), (el) => el.child(div().text_color(t.dim).child("Nothing written yet. E to write it.")));
    return v_flex().size_full().child(head).child(this.readerScrollBox(body));
  },

  formHead(t, title, id) {
    const s = S();
    return this.readerHead(t, [
      icon(id ? "edit" : "plus", 14, t.accent),
      id ? div().flex_none().font_family(mono()).text_size(s.small).text_color(t.muted).child(id) : null,
      div().text_size(s.small).text_color(t.muted).child(title),
    ].filter(Boolean), [
      button(t, "form-cancel", "Cancel", (_e, cx) => this.cancelForm(cx)),
      button(t, "form-save", id ? "Save" : "Create", (_e, cx) => this.saveForm(cx), { primary: true, icon: "check", kbd: "Ctrl+S" }),
    ]);
  },

  formArea(t, label, name, st) {
    const s = S();
    return v_flex().w_full().gap(4).child(sectionTitle(t, label))
      .child(v_flex().w_full().p(8).rounded(6).border_1().border_color(this.typing === name ? t.accent : t.input).bg(t.background)
        .child(Textarea.new(st).w_full().text_size(s.body)));
  },

  docForm(t) {
    const p = this.panel, f = this.form, s = S();
    if (!f) return div();
    const one = (label, name) => field(t, label, inputBox(t, Input.new(f[name]).flex_1().min_w(0).text_size(s.body), { focus: this.typing === name }));
    const body = v_flex().w_full().gap(10)
      .child(v_flex().w_full().gap(4).child(sectionTitle(t, "Title"))
        .child(inputBox(t, Input.new(f.title).flex_1().min_w(0).text_size(s.head), { h: 34, focus: this.typing === "title" })))
      .child(field(t, "Type", choices(t, "doc-type", DOC_TYPES.map((x) => [x, x]), f.type, (k, cx) => { f.type = k; cx.notify(); })))
      .child(one("Tags", "tags"))
      .when(p.kind === "doc-create", (el) => el.child(one("Folder", "path")))
      .child(this.formArea(t, "Content (Markdown)", "content", f.content))
      .child(div().h(16));
    return v_flex().size_full().child(this.formHead(t, p.kind === "doc-create" ? "New document" : "Editing", p.id)).child(this.readerScrollBox(body));
  },

  decisionForm(t) {
    const p = this.panel, f = this.form, s = S();
    if (!f) return div();
    const statusOpts = [...new Set([...DECISION_STATUSES, M.lc(f.status)])].map((x) => [x, x[0].toUpperCase() + x.slice(1), this.decisionColor(t, x)]);
    const body = v_flex().w_full().gap(10)
      .child(v_flex().w_full().gap(4).child(sectionTitle(t, "Title"))
        .child(inputBox(t, Input.new(f.title).flex_1().min_w(0).text_size(s.head), { h: 34, focus: this.typing === "title" })))
      .child(field(t, "Status", choices(t, "decf-status", statusOpts, M.lc(f.status), (k, cx) => { f.status = k; cx.notify(); })))
      .children(M.DECISION_SECTIONS.map(([key, , label]) => this.formArea(t, label, key, f[key])))
      .child(div().h(16));
    return v_flex().size_full().child(this.formHead(t, p.kind === "decision-create" ? "New decision" : "Editing", p.id)).child(this.readerScrollBox(body));
  },

  pageStatus(t) {
    const v = this.view, s = S();
    let count, hint;
    if (v === "stats") {
      count = `${this.tasks.length} tasks`;
      hint = "Tab / 1-6 views · click a task to open it on the board · R reload · ? help";
    } else {
      const shown = this.pageItems(v).length, total = (this.pages[v] ?? []).length, [one, many] = NOUN[v];
      count = shown === total ? `${total} ${total === 1 ? one : many}` : `${shown} of ${total} ${many}`;
      if (this.typing) hint = this.form ? "Ctrl+S save · Esc leave field" : "Enter/↓ back to the list · Esc clear";
      else hint = v === "drafts" ? "Tab / 1-6 views · N new · Enter details · E edit · Shift+P promote · A archive · O editor · ? help"
        : `Tab / 1-6 views · N new · ↑↓ pick · E edit · A archive · Y copy ID · O editor · ? help`;
    }
    return h_flex().h(24).flex_none().w_full().px(12).gap(12).items_center().bg(t.chrome).border_t(1).border_color(t.border).text_size(s.tiny).text_color(t.muted)
      .child(div().flex_none().child(count))
      .child(div().flex_1().min_w(0).truncate().text_color(t.dim).child(hint));
  },

  // ---- Statistics ----

  statsView(t) {
    const s = S(), st = M.projectStats(this.tasks, this.cfg, this.milestones);
    const card = (id, title, kids, o = {}) => v_flex().id(id).flex_grow_1().flex_basis(o.basis ?? 320).min_w(260).p(14).gap(8).rounded(10)
      .bg(t.chrome).border_1().border_color(t.border)
      .child(div().text_size(s.small).font_semibold().text_color(t.muted).child(title.toUpperCase())).children(kids);
    const tile = (id, value, label, color) => v_flex().id(id).flex_grow_1().flex_basis(150).min_w(130).p(14).gap(2).rounded(10)
      .bg(t.chrome).border_1().border_color(t.border)
      .child(div().text_size(s.title + 8).font_semibold().text_color(color ?? t.foreground).child(String(value)))
      .child(div().text_size(s.small).text_color(t.muted).child(label));
    const bar = (id, label, n, total, color, extra) => v_flex().id(id).w_full().gap(3)
      .child(h_flex().w_full().gap(8).items_center().text_size(s.small)
        .child(div().flex_1().min_w(0).truncate().child(label))
        .child(div().flex_none().text_color(t.muted).child(extra ?? `${n} · ${total ? Math.round((n / total) * 100) : 0}%`)))
      .child(div().w_full().h(6).rounded(3).bg(t.background)
        .child(div().h_full().rounded(3).bg(color).w(`${total ? Math.max(n ? 1.5 : 0, (n / total) * 100) : 0}%`)));
    const taskLink = (task, sub) => h_flex().id(`st-${sub}-${task.id}`).w_full().h(26).px(6).gap(8).items_center().rounded(5).cursor_pointer()
      .hover((x) => x.bg(t.hover)).on_mouse_down("left", stop).on_click((_e, cx) => this.showTask(cx, task.id))
      .child(this.statusIcon(t, task.status, 12))
      .child(div().w(84).flex_none().font_family(mono()).text_size(s.tiny).text_color(t.muted).child(task.id))
      .child(div().flex_1().min_w(0).truncate().text_size(s.small).child(task.title));
    const none = (text) => div().text_size(s.small).text_color(t.dim).child(text);
    const counts = ["drafts", "docs", "decisions"].map((k) => this.pages[k]?.length);
    const tiles = h_flex().w_full().gap(10).flex_wrap()
      .child(tile("t-total", st.total, "Tasks"))
      .child(tile("t-done", `${st.completion}%`, `Done (${st.done} of ${st.total})`, t.done))
      .child(tile("t-open", st.open, "Open"))
      .child(tile("t-week", `+${st.createdLastWeek} / ✓${st.doneLastWeek}`, "Made / done this week"))
      .child(tile("t-age", `${st.averageAge}d`, "Average age of open tasks"))
      .child(tile("t-other", counts.map((n) => n ?? "…").join(" · "), "Drafts · docs · decisions"));
    const grid = h_flex().w_full().gap(10).flex_wrap().items_start()
      .child(card("c-status", "Status", st.byStatus.map((x) => bar(`bs-${x.key}`, x.key, x.count, st.total, statusColor(t, this.cfg, x.key)))))
      .child(card("c-pri", "Priority", st.byPriority.filter((x) => x.key || x.count).map((x) => bar(`bp-${x.key || "none"}`, x.key ? x.key[0].toUpperCase() + x.key.slice(1) : "No priority", x.count, st.total, x.key ? priorityColor(t, x.key) : t.dim))))
      .child(card("c-ms", "Milestones", st.byMilestone.length ? st.byMilestone.map((m) => bar(`bm-${m.key}`, m.title, m.done, m.total, m.done === m.total ? t.done : t.accent, `${m.done}/${m.total}`)) : [none("No milestones with tasks")]))
      .child(card("c-who", "Assignees", st.byAssignee.slice(0, 10).map((x) => bar(`ba-${x.key || "none"}`, x.key || "Unassigned", x.count, st.total, x.key ? t.working : t.dim))))
      .child(card("c-type", "Types", st.byType.map((x) => bar(`bt-${x.key || "none"}`, x.key || "No type", x.count, st.total, x.key ? t.accent : t.dim))))
      .child(card("c-labels", "Top labels", st.byLabel.length ? st.byLabel.map((x) => bar(`bl-${x.key}`, x.key, x.count, st.total, t.muted)) : [none("No labels")]))
      .child(card("c-new", "Recently created", st.recentlyCreated.length ? st.recentlyCreated.map((x) => taskLink(x, "new")) : [none("Nothing yet")], { basis: 420 }))
      .child(card("c-upd", "Recently updated", st.recentlyUpdated.length ? st.recentlyUpdated.map((x) => taskLink(x, "upd")) : [none("Nothing yet")], { basis: 420 }))
      .child(card("c-blocked", `Blocked (${st.blocked.length})`, st.blocked.length ? st.blocked.slice(0, 12).map((x) => taskLink(x, "blk")) : [none("No blocked tasks")], { basis: 420 }))
      .child(card("c-stale", `Stale: no update in 30 days (${st.stale.length})`, st.stale.length ? st.stale.slice(0, 12).map((x) => taskLink(x, "stale")) : [none("No stale tasks")], { basis: 420 }));
    return v_flex().id("stats").flex_1().min_h(0).w_full().overflow_y_scrollbar().track_scroll(this.pageScroll)
      .child(v_flex().w_full().p(14).gap(10).child(tiles).child(grid));
  },

  // From the statistics: the task on the list view, with its details open.
  showTask(cx, id) {
    this.setView(cx, "list");
    if (this.view !== "list") return;
    if (!this.columns().some((c) => c.tasks.some((x) => x.id === id))) this.clearFilters(cx);
    this.select(cx, id);
    this.openDetail(cx, id);
  },
};
