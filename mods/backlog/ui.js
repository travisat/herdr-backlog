// Small drawing helpers shared by the board's parts. Theme tokens only.
import { div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { settings } from "herdr";

export function S() {
  const b = Number(settings().ui_font_size) || 13;
  return { title: b + 3, head: b + 1, body: b, small: b - 1, tiny: b - 2 };
}
export const mono = () => settings().font_family || settings().font || "JetBrains Mono";
export const stop = (_e, cx) => cx.stop_propagation();
export const icon = (name, size, color) => svg(`mods/backlog/icons/${name}.svg`).size(size).flex_none().text_color(color);

export function priorityColor(t, p) {
  switch (String(p ?? "").toLowerCase()) {
    case "high": return t.ansi1;
    case "medium": return t.ansi3;
    case "low": return t.ansi4;
    default: return t.dim;
  }
}

// A column's colour: the first status idle, the last done, the rest working.
export function statusColor(t, cfg, status) {
  const i = cfg.statuses.findIndex((s) => s.toLowerCase() === String(status ?? "").toLowerCase());
  if (i === cfg.statuses.length - 1) return t.done;
  if (i <= 0) return t.muted;
  return t.working;
}

export const pill = (t, text, o = {}) => h_flex().h(o.h ?? 18).px(o.px ?? 6).flex_none().items_center().gap(3).rounded(o.r ?? 9)
  .bg(o.bg ?? t.selected).text_size(o.size ?? S().tiny).text_color(o.color ?? t.muted)
  .when(Boolean(o.icon), (el) => el.child(icon(o.icon, 10, o.color ?? t.muted))).child(text);

export function button(t, id, label, onClick, o = {}) {
  const h = o.h ?? 26, primary = o.primary, danger = o.danger;
  const fg = primary ? t.solid_foreground : danger ? t.ansi1 : (o.color ?? t.foreground);
  return h_flex().id(id).h(h).px(label ? (o.px ?? 10) : 0).when(!label, (el) => el.w(h).justify_center()).gap(6).flex_none().items_center()
    .rounded(o.r ?? 6).text_size(o.size ?? S().small).text_color(fg).cursor_pointer()
    .when(primary, (el) => el.bg(t.solid).font_semibold().hover((s) => s.opacity(0.88)).active((s) => s.opacity(0.7)))
    .when(!primary, (el) => el.when(!o.quiet, (e) => e.border_1().border_color(o.active ? t.accent : t.border))
      .bg(o.active ? t.selected : "#00000000").hover((s) => s.bg(t.hover)).active((s) => s.bg(t.selected)))
    .on_mouse_down("left", stop).on_click(onClick)
    .when(Boolean(o.icon), (el) => el.child(icon(o.icon, o.iconSize ?? 13, fg)))
    .when(Boolean(label), (el) => el.child(label))
    .when(Boolean(o.kbd), (el) => el.child(kbd(t, o.kbd, primary)));
}

export const kbd = (t, k, onSolid = false) => h_flex().h(16).px(4).flex_none().items_center().rounded(3)
  .border_1().border_color(onSolid ? t.solid_foreground : t.border).text_size(S().tiny - 1)
  .text_color(onSolid ? t.solid_foreground : t.dim).opacity(onSolid ? 0.7 : 1).child(k);

// Options as a row of small pills; the picked one is filled.
export function choices(t, id, options, value, onPick, o = {}) {
  return h_flex().id(id).flex_wrap().gap(4).children(options.map(([k, label, color]) => {
    const on = String(k ?? "").toLowerCase() === String(value ?? "").toLowerCase();
    return h_flex().id(`${id}-${k ?? "none"}`).h(22).px(8).gap(5).items_center().rounded(11).cursor_pointer()
      .border_1().border_color(on ? (color ?? t.accent) : t.border).bg(on ? t.selected : "#00000000")
      .text_size(S().small).text_color(on ? t.foreground : t.muted).hover((s) => s.bg(t.hover))
      .on_mouse_down("left", stop).on_click((_e, cx) => onPick(k, cx))
      .when(Boolean(color), (el) => el.child(div().size(7).rounded_full().bg(color)))
      .child(label);
  }));
}

export const sectionTitle = (t, text, extra) => h_flex().gap(8).items_center().mt(6)
  .child(div().text_size(S().small).font_semibold().text_color(t.muted).child(text.toUpperCase()))
  .when(Boolean(extra), (el) => el.child(extra));

export const field = (t, label, el) => h_flex().gap(10).items_start().min_h(24)
  .child(div().w(96).flex_none().pt(3).text_size(S().small).text_color(t.muted).child(label))
  .child(h_flex().flex_1().min_w(0).flex_wrap().gap(4).items_center().child(el));

export const inputBox = (t, inner, o = {}) => h_flex().w_full().min_h(o.h ?? 28).px(8).gap(6).items_center().rounded(6)
  .border_1().border_color(o.focus ? t.accent : t.input).bg(t.background).child(inner);
