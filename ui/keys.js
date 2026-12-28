import { definitiveBindings, chord, keyLabel } from "../src/index.ts";
const $ = (id) => document.getElementById(id);
const training = [
  ...definitiveBindings,
  ...[
    ["clear", "Clear or cancel", "Escape"],
    ["view", "Recenter room", "KeyF"],
    ["restart", "Restart room", "Shift+KeyR"],
    ["help", "Controls", "Shift+Slash"],
    ["select", "Select army shortcut", "KeyA"],
  ].map(([id, label, code]) => ({ id, label, code, section: "Training" })),
];
export function keyEditor(
  dialog,
  update,
  items = training,
  store = "rts-movement.keys.v1",
) {
  const status = $("keyStatus"),
    list = $("keyList"),
    filter = $("keySearch"),
    section = $("category");
  const defaults = () =>
    Object.fromEntries(items.map((i) => [i.id, [i.code, ""]]));
  let keys = defaults(),
    capture = null,
    conflict = null;
  try {
    const saved = JSON.parse(localStorage.getItem(store) || "{}");
    for (const i of items)
      if (
        Array.isArray(saved[i.id]) &&
        saved[i.id].length === 2 &&
        saved[i.id].every((k) => typeof k === "string")
      )
        keys[i.id] = saved[i.id];
  } catch {
    status.textContent =
      "Local settings unavailable. Changes last for this session.";
  }
  const label = (id) => keyLabel(keys[id].find(Boolean) || "");
  const lookup = new Map();
  function refresh() {
    lookup.clear();
    for (const item of items)
      keys[item.id].forEach((code, slot) => {
        if (code) lookup.set(code, { item, slot });
      });
  }
  refresh();
  function save() {
    refresh();
    try {
      localStorage.setItem(store, JSON.stringify(keys));
      status.textContent = "Saved on this device.";
    } catch {
      status.textContent = "Changes last for this session.";
    }
    update();
    render();
  }
  function cancel() {
    capture = conflict = null;
    $("replace").hidden = true;
    status.textContent =
      "Choose a key to change it. Backspace clears it. Esc cancels.";
  }
  function render() {
    list.replaceChildren();
    const query = filter.value.trim().toLowerCase();
    let prev = "";
    for (const item of items) {
      if (section.value !== "All" && item.section !== section.value) continue;
      if (
        ![item.label, item.section, ...keys[item.id].map(keyLabel)]
          .join(" ")
          .toLowerCase()
          .includes(query)
      )
        continue;
      if (item.section !== prev) {
        prev = item.section;
        const h = document.createElement("h3");
        h.textContent = prev;
        list.append(h);
      }
      const row = document.createElement("div");
      row.append(item.label);
      keys[item.id].forEach((code, slot) => {
        const btn = document.createElement("button");
        btn.dataset.id = item.id;
        btn.dataset.slot = slot;
        btn.textContent =
          capture?.item === item && capture.slot === slot
            ? "Press a key…"
            : code
              ? keyLabel(code)
              : "—";
        btn.classList.toggle(
          "on",
          capture?.item === item && capture.slot === slot,
        );
        btn.setAttribute(
          "aria-label",
          item.label +
            (slot ? " alternate" : " primary") +
            " · " +
            keyLabel(code),
        );
        btn.onclick = () => {
          cancel();
          capture = { item, slot };
          status.textContent =
            item.label + " · Press a key, Backspace to clear or Esc to cancel.";
          render();
        };
        row.append(btn);
      });
      list.append(row);
    }
    if (!list.children.length) list.textContent = "No matching commands.";
  }
  function assign(code) {
    keys[capture.item.id][capture.slot] = code;
    cancel();
    save();
  }
  $("replace").onclick = () => {
    keys[conflict.item.id][conflict.slot] = "";
    assign(conflict.code);
  };
  window.addEventListener(
    "keydown",
    (e) => {
      if (!capture) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.repeat) return;
      if (e.code === "Escape" && capture.item.id !== "clear") {
        cancel();
        render();
        return;
      }
      const code = chord(e);
      if (!code) {
        if (e.metaKey)
          status.textContent =
            "Command is reserved for macOS. Use Control or Option.";
        return;
      }
      if (code === "Backspace" && keys[capture.item.id][capture.slot]) {
        assign("");
        return;
      }
      const other = lookup.get(code);
      if (
        other &&
        (other.item !== capture.item || other.slot !== capture.slot)
      ) {
        conflict = { ...other, code };
        status.textContent =
          keyLabel(code) + " is assigned to " + other.item.label + ".";
        $("replace").hidden = false;
      } else assign(code);
    },
    true,
  );
  dialog.addEventListener("close", () => {
    cancel();
    render();
  });
  for (const name of new Set(items.map((i) => i.section)))
    section.add(new Option(name, name));
  filter.oninput = section.onchange = () => {
    cancel();
    list.scrollTop = 0;
    render();
  };
  $("defaults").onclick = () => {
    cancel();
    keys = defaults();
    save();
  };
  $("mouseTab").onclick = $("keyTab").onclick = (e) => {
    const mouse = e.currentTarget.id === "mouseTab";
    $("mouseSettings").hidden = !mouse;
    $("keyboardSettings").hidden = mouse;
    $("mouseTab").classList.toggle("on", mouse);
    $("keyTab").classList.toggle("on", !mouse);
    cancel();
    render();
  };
  render();
  return { label, resolve: (e) => lookup.get(chord(e))?.item.id };
}
