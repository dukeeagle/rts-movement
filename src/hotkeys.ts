// KeyboardEvent.code keeps Option and Shift punctuation stable across macOS layouts.
export type Binding = {
  id: string;
  section: string;
  label: string;
  code: string;
};
export const definitiveBindings: Binding[] = [];
function add(section: string, rows: string[][]) {
  for (const [id, label, code] of rows)
    definitiveBindings.push({ id, section, label, code });
}
add("Army", [
  ["idle", "Next idle soldier", "Comma"],
  ["idleAll", "All idle soldiers", "Shift+Comma"],
  ["pointers", "Show idle markers", "Alt+KeyP"],
  ["all", "All land military", "Ctrl+Comma"],
  ["visible", "Military in view", "Alt+Comma"],
  ["center", "Center selection", "Space"],
  ["stop", "Stop", "KeyG"],
  ["ungroup", "Remove from groups", "KeyU"],
  ["line", "Line", "KeyZ"],
  ["block", "Box", "KeyX"],
  ["staggered", "Staggered", "KeyC"],
  ["split", "Flank", "KeyV"],
]);
add("Camera", [
  ["grab", "Hold to drag", "Slash"],
  ...["Left", "Right", "Up", "Down"].map((x) => [
    "Arrow" + x,
    "Scroll " + x.toLowerCase(),
    "Arrow" + x,
  ]),
  ["previous", "Previous view", "Backspace"],
  ["zoomIn", "Zoom in", "Ctrl+Equal"],
  ["zoomOut", "Zoom out", "Ctrl+Minus"],
  ["zoomReset", "Reset zoom", "Ctrl+Backspace"],
  ["grid", "Tile grid", "Alt+Shift+KeyG"],
]);
add("Game", [
  ["signal", "Signal allies", "Alt+KeyF"],
  ["pause", "Pause or resume", "F3"],
  ["faster", "Speed up", "NumpadAdd"],
  ["slower", "Slow down", "NumpadSubtract"],
  ["options", "Options", "F9"],
]);
for (let n = 1; n <= 20; n++) {
  const alt = n > 10 ? "Alt+" : "",
    key = "Digit" + (n % 10);
  add("Groups", [
    ["recall" + n, "Select group " + n, alt + key],
    ["save" + n, "Create group " + n, "Ctrl+" + alt + key],
    ["append" + n, "Add to group " + n, alt + "Shift+" + key],
    [
      "focus" + n,
      "Center group " + n,
      "Ctrl+" + alt + "Shift+" + (n % 10 ? key : "F10"),
    ],
  ]);
}
export function chord(e: KeyboardEvent) {
  if (
    e.metaKey ||
    /^(Shift|Alt|Control|Meta)(Left|Right)$/.test(e.code) ||
    !e.code
  )
    return "";
  return (
    (e.ctrlKey ? "Ctrl+" : "") +
    (e.altKey ? "Alt+" : "") +
    (e.shiftKey ? "Shift+" : "") +
    e.code
  );
}
export function keyLabel(code: string) {
  const names: Record<string, string> = {
    Comma: ",",
    Period: ".",
    Slash: "/",
    Space: "Space",
    Minus: "−",
    Equal: "=",
    ArrowUp: "↑",
    ArrowDown: "↓",
    ArrowLeft: "←",
    ArrowRight: "→",
    NumpadAdd: "Num +",
    NumpadSubtract: "Num −",
    Backquote: "`",
    BracketLeft: "[",
    BracketRight: "]",
    Semicolon: ";",
    Quote: "'",
  };
  return code
    ? code
        .split("+")
        .map((k) => names[k] ?? k.replace(/^(Key|Digit)/, ""))
        .join(" + ")
    : "Unbound";
}
