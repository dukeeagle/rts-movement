import { readFileSync } from "node:fs";
import { definitiveBindings } from "./src/hotkeys.ts";
import { writeReport } from "./report.mjs";
const defaults = new Map();
for (const group of Object.values(JSON.parse(readFileSync(0))).flat()) {
  for (const item of group.hotkey_list) {
    const d = item.defaults_list?.find((x) => x.name === "definitive");
    if (d) defaults.set(item.data_name, d);
  }
}
const ids = {
  idle: "NEXT_IDLE_MILITARY_UNIT",
  idleAll: "SELECT_ALL_IDLE_MILITARY",
  pointers: "TOGGLE_IDLE_POINTERS",
  all: "SELECT_ALL_LAND_MILITARY",
  visible: "SELECT_ALL_VISIBLE_LAND_MILITARY",
  center: "GOTO_SELECTED_OBJECT",
  stop: "STOP",
  ungroup: "UNGROUP_CONTROL_GROUP",
  line: "FORMATION_LINE",
  block: "FORMATION_BOX",
  staggered: "FORMATION_STAGGARD",
  split: "FORMATION_FLANK",
  grab: "CLICK_DRAG_SCROLL",
  previous: "PREVIOUS_VIEW",
  zoomIn: "ZOOM_IN2",
  zoomOut: "ZOOM_OUT2",
  zoomReset: "RESET_ZOOM",
  grid: "TOGGLE_VISUAL_GRID",
  signal: "FLARE",
  pause: "PAUSE_GAME",
  faster: "SPEED_UP",
  slower: "SPEED_DOWN",
  options: "OPTIONS_SCREEN",
};
const names = {
  VK_ADD: "NumpadAdd",
  VK_SUBTRACT: "NumpadSubtract",
  VK_BACK: "Backspace",
  VK_OEM_PLUS: "Equal",
  VK_OEM_MINUS: "Minus",
  VK_OEM_2: "Slash",
  VK_OEM_COMMA: "Comma",
  VK_SPACE: "Space",
};
for (const dir of ["Up", "Down", "Left", "Right"]) {
  ids["Arrow" + dir] = "SCROLL_" + dir.toUpperCase();
  names["VK_" + dir.toUpperCase()] = "Arrow" + dir;
}
for (let i = 1; i <= 20; i++)
  for (const [action, prefix] of Object.entries({
    save: "CREATE",
    append: "APPEND",
    focus: "SELECT_CENTER",
    recall: "SELECT",
  }))
    ids[action + i] = prefix + "_GROUP" + i;
const local = new Map(definitiveBindings.map(({ id, code }) => [id, code]));
const seen = new Set();
const total = Object.keys(ids).length;
let passed = 0;
for (const [id, action] of Object.entries(ids)) {
  const code = local.get(id);
  const d = defaults.get(action);
  if (!code || seen.has(code) || typeof d?.key !== "string") continue;
  const k =
    names[d.key] ??
    (/^\d$/.test(d.key)
      ? "Digit" + d.key
      : d.key.startsWith("VK_F")
        ? d.key.slice(3)
        : "Key" + d.key);
  const chord =
    (d.control ? "Ctrl+" : "") +
    (d.alternate ? "Alt+" : "") +
    (d.shift ? "Shift+" : "") +
    k;
  if (code === chord) passed++;
  seen.add(code);
}
const mismatched = total - passed;
if (process.env.RTS_KEYS_REPORT)
  writeReport(process.env.RTS_KEYS_REPORT, { passed, mismatched, total });
if (mismatched) {
  console.error(mismatched, "of", total, "bindings mismatched or missing");
  process.exitCode = 1;
} else
  console.log(passed, "unique bindings match the installed definitive profile");
