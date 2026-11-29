// `mod.open:backlog-split`: a hidden 1x1 launcher that opens the backlog board as a split to the
// right of the focused pane and closes itself. Like the backlog mod's toggle, it decides the
// board's folder now and saves it in the board's props, so the board never works it out again
// from whatever is focused when it reloads.
import { View, div } from "gpui-kit";
import { run, spaces, panes, focused, props, home, checking, closeOverlay } from "herdr";

// The focused terminal's live folder when it is in the space, else the active tab's first terminal,
// else any terminal in the space, else the space's own folder. (A space's folder is where it was
// created; terminals' folders follow cd.)
function boardProps() {
  const f = focused();
  const space = spaces().find((s) => s.id === f?.space) ?? spaces().find((s) => s.active);
  if (!space) return { folder: f?.cwd || home() };
  const tabIds = new Set(space.tabs.map((t) => t.id));
  const active = space.tabs.find((t) => t.active)?.id;
  const terms = panes().filter((p) => p.terminal && p.cwd && tabIds.has(p.tab));
  const cwd = terms.find((p) => p.terminal === f?.terminal)?.cwd
    ?? terms.find((p) => p.tab === active)?.cwd ?? terms[0]?.cwd ?? space.folder;
  return { folder: cwd || (space.machine ? "" : home()), ...(space.machine ? { machine: space.machine } : {}) };
}

export default class BacklogSplit extends View {
  init(_props, cx) {
    const overlay = props()?.overlay;
    if (!overlay || checking()) return;
    cx.spawn(async () => {
      try { run("pane.split", { direction: "right", mod: "backlog", props: boardProps() }); }
      finally { closeOverlay(overlay); }
    });
  }

  render() { return div(); }
}
