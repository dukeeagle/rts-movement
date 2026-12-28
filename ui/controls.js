import { bindControls } from "../src/index.ts";
const $ = (id) => document.getElementById(id);
export const types = ["block", "line", "staggered", "split"];
export function squadButtons(canvas, controller, pickForm, note, changed) {
  types.forEach((t, i) => {
    const b = document.createElement("button");

    const xy = [
      [
        [6, 6],
        [12, 6],
        [18, 6],
        [6, 12],
        [12, 12],
        [18, 12],
        [6, 18],
        [12, 18],
        [18, 18],
      ],
      [
        [4, 9],
        [9, 9],
        [14, 9],
        [19, 9],
        [4, 15],
        [9, 15],
        [14, 15],
        [19, 15],
      ],
      [
        [5, 5],
        [13, 5],
        [9, 12],
        [17, 12],
        [5, 19],
        [13, 19],
      ],
      [
        [4, 6],
        [9, 6],
        [4, 12],
        [9, 12],
        [15, 12],
        [20, 12],
        [15, 18],
        [20, 18],
      ],
    ][i];
    b.innerHTML =
      '<svg viewBox="0 0 24 24">' +
      xy
        .map(
          ([x, y]) =>
            '<circle cx="' +
            x +
            '" cy="' +
            y +
            '" r="1.85" fill="currentColor" stroke="none"/>',
        )
        .join("") +
      "</svg>";
    b.onclick = () => {
      pickForm(i);
      note(b.title.split(" ")[0] + " formation");
      canvas.focus();
    };
    $("forms").append(b);
  });
  for (let i = 1; i <= 5; i++) {
    const b = document.createElement("button");
    b.title =
      "Group " + i + " · Click to save or recall · Ctrl-click to replace";
    b.onclick = (e) => {
      const ctrl = controller();
      const save = e.ctrlKey || !ctrl.groups.get(i)?.length;
      if (save && !ctrl.selected.size) note("Select units first");
      else {
        ctrl.key(String(i), e.timeStamp, {
          ctrl: save,
          shift: e.shiftKey && !save,
        });
        if (save) note("Group " + i + " saved");
      }
      canvas.focus();
      changed();
    };
    $("groups").append(b);
  }
}
export function groupCounts(ctrl) {
  const live = ctrl.groups.size
    ? new Set(ctrl.owned().map((a) => a.id))
    : new Set();
  Array.from($("groups").children).forEach((b, i) => {
    const count =
      ctrl.groups.get(i + 1)?.filter((id) => live.has(id)).length ?? 0;
    if (b.dataset.count !== String(count)) {
      b.dataset.count = count;
      b.innerHTML = i + 1 + "<small>" + (count || "–") + "</small>";
      b.classList.toggle("saved", !!count);
    }
  });
}
export function cameraSettings(current, note) {
  const cameraStore = "rts-movement.camera.v1";
  const panSpeed = $("panSpeed"),
    edgeWidth = $("edgeWidth");
  try {
    const saved = JSON.parse(localStorage.getItem(cameraStore) || "{}");
    for (const slider of [panSpeed, edgeWidth])
      if (Number.isFinite(saved[slider.id])) slider.value = saved[slider.id];
    for (const id of ["edges", "trackpad"])
      if (typeof saved[id] === "boolean") $(id).checked = saved[id];
  } catch {
    note("Camera settings unavailable. Using defaults.");
  }
  function cameraOptions() {
    const input = current();
    edgeWidth.disabled = !$("edges").checked;
    input.settings.edge = edgeWidth.disabled ? 0 : edgeWidth.valueAsNumber;
    input.settings.trackpad = $("trackpad").checked;
    input.settings.windowTop = true;
    $("panValue").value = panSpeed.value + "%";
    $("edgeValue").value = edgeWidth.disabled ? "Off" : edgeWidth.value + " px";
  }
  for (const control of [panSpeed, edgeWidth, $("edges"), $("trackpad")]) {
    control.oninput = cameraOptions;
    control.onchange = () => {
      try {
        localStorage.setItem(
          cameraStore,
          JSON.stringify({
            panSpeed: panSpeed.valueAsNumber,
            edgeWidth: edgeWidth.valueAsNumber,
            edges: $("edges").checked,
            trackpad: $("trackpad").checked,
          }),
        );
      } catch {
        note("Camera changes apply only to this session.");
      }
    };
  }
  return { panSpeed, cameraOptions };
}

export function squadLabels(keys) {
  Array.from($("forms").children).forEach((b, i) => {
    b.title =
      ["Box", "Line", "Staggered", "Flank"][i] +
      " (" +
      keys.label(types[i]) +
      ")";
    b.setAttribute("aria-label", b.title);
  });
  $("stop").title = "Stop (" + keys.label("stop") + ")";
  $("help").title = "Controls (" + keys.label("help") + ")";
}

export function regroup(ctrl, units) {
  const group = units.filter((a) => ctrl.selected.has(a.id));
  if (group.length < 2) return;
  const goals = group.map((a) => a.path.at(-1) ?? a);
  const mean = (k) => goals.reduce((sum, u) => sum + u[k], 0) / goals.length;
  return {
    ids: group.map((a) => a.id),
    center: { x: mean("x"), y: mean("y") },
  };
}

// Only scenario actions (construction, time controls etc.) belong in the host.
export function bindSquad(
  canvas,
  ctrl,
  hit,
  { keys, pickForm, note, run, resetZoom, changed },
) {
  const dialog = document.querySelector("dialog");
  let previous;
  const input = bindControls(canvas, ctrl, hit, undefined, undefined, {
    resolve: keys.resolve,
    run: command,
  });
  $("help").onclick = () => {
    input.reset();
    dialog.showModal();
  };
  $("close").onclick = () => dialog.close();
  dialog.onclose = () => canvas.focus();
  return input;

  function command(action, e) {
    changed?.();
    const cam = ctrl.camera;
    const view = { x: cam.x, y: cam.y, zoom: cam.zoom };
    if (ctrl.groupAction(action, e.timeStamp)) {
      const n = Number(action.match(/\d+$/)[0]);
      note("Group " + n + " · " + (ctrl.groups.get(n)?.length ?? 0) + " units");
    } else if (types.includes(action)) pickForm(types.indexOf(action));
    else
      switch (action) {
        case "clear":
          if (input.down) input.reset();
          else if (ctrl.mode !== "normal") ctrl.mode = "normal";
          else ctrl.select([]);
          break;
        case "idle":
        case "idleAll":
        case "visible":
        case "all":
        case "center":
        case "ungroup":
          if (
            action.startsWith("idle") &&
            !ctrl.owned().some((u) => u.role === "unit" && u.idle)
          ) {
            note("No idle soldiers");
            break;
          }
          ctrl.army(action);
          if (action === "ungroup")
            note("Removed selection from control groups");
          break;
        case "options":
        case "help":
          $("help").click();
          break;
        case "stop":
          $("stop").click();
          break;
        case "previous":
          if (previous) Object.assign(cam, previous);
          break;
        case "zoomReset":
          cam.zoom = resetZoom();
          break;
        case "zoomIn":
        case "zoomOut":
          input.zoom(
            { x: cam.width / 2, y: cam.height / 2 },
            action === "zoomIn" ? -190 : 190,
          );
          break;
        default:
          run(action, e);
      }
    if (cam.x !== view.x || cam.y !== view.y || cam.zoom !== view.zoom)
      previous = view;
  }
}
