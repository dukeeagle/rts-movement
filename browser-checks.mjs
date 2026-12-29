import assert from "node:assert/strict";
import { build } from "esbuild";
import { fileURLToPath } from "node:url";
import { prepareCrossing } from "./research/gate-course.mjs";
import { chromium } from "playwright";
import { gateSweep, gateStress, gateTurns, gateColumns } from "./research/gate-sweep.mjs";
import { spawn } from "./demo/rooms.js";

const roster = spawn(60);
const ids = roster.map((u) => u.id);
const desktop = { width: 1120, height: 740 };
const phone = { width: 390, height: 844 };

// Test the shipped page without exposing a debug API. The coordinates come
// from the original room at the two viewport sizes, in CSS pixels.
async function yard(browser, mobile, { stepped = false } = {}) {
  const page = await browser.newPage({
    viewport: mobile ? phone : desktop,
    deviceScaleFactor: mobile ? 2 : 1,
    isMobile: mobile,
    hasTouch: mobile,
    reducedMotion: "reduce",
  });
  page.setDefaultTimeout(15000);
  const session = await page.context().newCDPSession(page);
  if (stepped) {
    // Install before the game samples performance.now() or starts its RAF.
    await page.clock.install({ time: 0 });
    // Keep real frames flowing through touch delivery and group recall.
    // Only the six-second movement budget needs a paused clock.
  }
  const text = async (id, value) => {
    await page.waitForFunction(
      ([id, value]) => document.getElementById(id).textContent === value,
      [id, value],
    );
  };
  const paint = async () => {
    // Keep the 15 s Playwright deadline even if the browser stops producing
    // frames. The game queued its RAF first, so two callbacks include a draw.
    const drawn = await page.waitForFunction(
      () =>
        new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))),
        ),
    );
    await drawn.dispose();
  };
  const map = async () => {
    await paint();
    return page.locator("#map").evaluate((canvas) => canvas.toDataURL());
  };
  // Sample each starting position independently. Equal counts alone would
  // miss a wrong actor or a stale unit when switching between groups.
  async function rosterColors(expected, preview = false) {
    await text("count", String(expected.length));
    await text("countLabel", preview ? "preview" : "selected");
    // Cycling to another single unit never changes the count. Wait for the
    // actual minimap redraw, even when the counters already match.
    await paint();
    const observed = await page.evaluate(
      ({ roster, preview }) => {
        const map = document.getElementById("map").getContext("2d");
        return roster
          .filter(({ x, y }) => {
            const [r, g, b] = map.getImageData(
              Math.floor(170 + 10 * x),
              Math.floor(140 + 10 * y),
              1,
              1,
            ).data;
            return preview
              ? r === 188 && g === 103 && b === 0
              : r === 0 && g === 124 && b === 97;
          })
          .map((u) => u.id);
      },
      { roster, preview },
    );
    assert.deepEqual(observed, expected);
  }
  const key = (k) => page.keyboard.press(k);
  await page.goto(new URL("Play.html", import.meta.url).href);
  await text("score", "0 / 60");
  return { page, session, text, paint, map, rosterColors, key };
}

async function glow(page, mobile, preview) {
  const clip = mobile
    ? { x: 36, y: 420, width: 120, height: 65 }
    : { x: 100, y: 270, width: 335, height: 160 };
  const image = await page.screenshot({ clip });
  // Read actual rendered rings, including the high-density phone viewport.
  const pixels = await page.evaluate(
    async ({ png, preview }) => {
      const bitmap = await createImageBitmap(
        new Blob([Uint8Array.from(atob(png), (c) => c.charCodeAt(0))]),
      );
      const ctx = new OffscreenCanvas(bitmap.width, bitmap.height).getContext(
        "2d",
      );
      ctx.drawImage(bitmap, 0, 0);
      const { data } = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
      let n = 0;
      for (let i = 0; i < data.length; i += 4) {
        const r = data[i],
          g = data[i + 1],
          b = data[i + 2];
        if (
          preview
            ? r > 245 && g > 185 && g < 215 && b < 65
            : r < 115 && g > 242 && b > 145 && b < 190
        )
          n++;
      }
      return n;
    },
    { png: image.toString("base64"), preview },
  );
  assert(
    pixels > 20,
    "Missing " +
      (preview ? "gold preview" : "mint selection") +
      " on the stage",
  );
}
async function touchDrag(session) {
  await session.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [{ x: 26, y: 405 }],
  });
  await session.send("Input.dispatchTouchEvent", {
    type: "touchMove",
    touchPoints: [{ x: 165, y: 505 }],
  });
}
const endDrag = (session) =>
  session.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [],
  });

async function box({ page, session, rosterColors }, mobile) {
  if (mobile) {
    await touchDrag(session);
  } else {
    await page.mouse.move(90, 260);
    await page.mouse.down();
    await page.mouse.move(460, 440);
  }
  await rosterColors(ids, true);
  await glow(page, mobile, true);
  if (mobile) await endDrag(session);
  else await page.mouse.up();
  await rosterColors(ids);
  await glow(page, mobile, false);
}

const trials = [
  [
    "displayedBox",
    "Selection",
    "Match rendered highlights to selected IDs at pixel ratios 1 and 2",
    async (desk, mobile) => {
      await box(desk, false);
      await box(await mobile(), true);
      return "60 preview and selection markers at each size, with visible gold and mint highlights";
    },
  ],
  [
    "doubleClick",
    "Selection",
    "Test same-type double clicks around 310 ms through the browser",
    async ({ page, session, rosterColors, key }) => {
      // Browser privacy rounding can turn a 310 ms CDP interval into 309.9.
      // Score every native pair against the actual releases, then exercise
      // the exact boundary with a controlled clock on the same input path.
      async function pair(delay, controlled) {
        await key("Shift+r");
        const releases = await page.evaluateHandle((exact) => {
          const times = [];
          function record(event) {
            if (exact)
              Object.defineProperty(event, "timeStamp", {
                value: times.length ? 1000 + exact : 1000,
              });
            times.push(event.timeStamp);
            if (times.length === 2)
              window.removeEventListener("pointerup", record, true);
          }
          window.addEventListener("pointerup", record, true);
          return times;
        }, controlled ? delay : null);
        // Rounding the epoch down to a whole second can put the releases
        // before navigation. Chromium clamps such timestamps to zero.
        const start = Date.now();
        for (const ms of [start, start + delay])
          for (const type of ["mousePressed", "mouseReleased"])
            await session.send("Input.dispatchMouseEvent", {
              type,
              x: 128,
              y: 367,
              button: "left",
              clickCount: 1,
              timestamp: ms / 1000,
            });
        const times = await releases.jsonValue();
        await releases.dispose();
        assert.equal(times.length, 2);
        const elapsed = times[1] - times[0];
        if (controlled) assert.equal(elapsed, delay);
        else assert(times[0] > 0 && elapsed > 0, "Clamped pointer timestamp");
        await rosterColors(elapsed < 310 ? ids.slice(30) : [51]);
      }
      for (const delay of [309, 310, 311]) {
        await pair(delay, false);
        await pair(delay, true);
      }
      return "309 ms selected 30 riders. 310 and 311 ms selected only unit 51.";
    },
  ],
  [
    "recall",
    "Hotkeys",
    "Save, extend and recall a group before issuing a move",
    async ({ page, key, text, rosterColors }) => {
      await page.mouse.click(173, 300);
      await key("Control+1");
      await page.mouse.click(128, 367);
      await key("Shift+1");
      await key("Escape");
      await text("count", "0");
      await key("1");
      await rosterColors([1, 51]);
      await key("Alt+p");
      await key("F3");
      await text("activity", "60 idle · Paused");
      await page.mouse.click(846, 445, { button: "right" });
      await text("activity", "58 idle · Paused");
      await key("g");
      await text("activity", "60 idle · Paused");
      await key("Alt+p");
    },
  ],
  [
    "focus",
    "Hotkeys",
    "Keep repeated shortcuts and typing from changing selection",
    async ({ page, key, rosterColors }) => {
      await key("F9");
      await page.locator("#keySearch").click();
      await page.keyboard.type("aaa");
      assert.equal(await page.locator("#keySearch").inputValue(), "aaa");
      await page.locator("#close").click();
      await rosterColors([]);
      await page.keyboard.down("Comma");
      await page.keyboard.down("Comma");
      await page.keyboard.up("Comma");
      await rosterColors([1]);
      await key("Comma");
      await rosterColors([2]);
    },
  ],
  [
    "drag",
    "Orders",
    "Distinguish right clicks and pans at 4, 5 and 6 pixels",
    async ({ page, map, key, text }) => {
      await key("Control+Comma");
      await key("Alt+p");
      await key("F3");
      await text("activity", "60 idle · Paused");
      const initial = await map();
      for (const offset of [4, 5, 6]) {
        await page.mouse.move(846, 445);
        await page.mouse.down({ button: "right" });
        await page.mouse.move(846 + offset, 445);
        await page.mouse.up({ button: "right" });
        assert.equal(
          (await map()) !== initial,
          offset > 5,
          "Unexpected camera movement at " + offset + " px",
        );
        await text("activity", (offset > 5 ? "60" : "0") + " idle · Paused");
        await key("g");
        await text("activity", "60 idle · Paused");
      }
      await key("Alt+p");
    },
  ],
  [
    "edgeScroll",
    "Camera",
    "Stop edge scrolling on pointer exit, blur and room restart",
    async ({ page, map, key }) => {
      const home = await map();
      const focused = () =>
        page.evaluate(
          () => document.activeElement === document.getElementById("stage"),
        );
      for (const action of ["leave", "blur", "restart"]) {
        assert(await focused(), "Stage should have focus before " + action);
        await page.mouse.move(1110, 400);
        // map() waits two real frame callbacks. Check the first response
        // before the pointer can leave the camera parked at the map limit.
        assert((await map()) !== home, "No edge movement before " + action);
        if (action === "leave") await page.mouse.move(-20, 400);
        if (action === "blur") {
          await key("Tab");
          assert(!(await focused()), "Tab did not blur the stage");
        }
        if (action === "restart") await key("Shift+r");
        const after = await map();
        assert.equal(
          (await map()) === after,
          true,
          "Camera drift after " + action,
        );
        if (action === "restart") assert(after === home);
        await page.mouse.click(560, 403);
        await key("f");
        assert((await map()) === home);
      }
    },
  ],
  [
    "wheelModes",
    "Camera",
    "Compare wheel pixel, line and page deltas after a resize",
    async ({ page, map, key }) => {
      await page.setViewportSize({ width: 1000, height: 700 });
      const home = await map();
      await page.mouse.move(460, 360);
      const stage = page.locator("#stage");
      for (const [deltaMode, deltaY, pixels] of [
        [1, -10, -160],
        [2, -1, -634],
      ]) {
        await page.mouse.wheel(0, pixels);
        const zoomed = await map();
        assert(zoomed !== home, "No wheel response");
        await key("f");
        assert((await map()) === home);
        // Playwright's mouse wheel emits pixels only. Send equivalent line
        // and page WheelEvents to the same mounted adapter.
        await stage.dispatchEvent("wheel", {
          clientX: 460,
          clientY: 360,
          deltaMode,
          deltaY,
        });
        assert(
          (await map()) === zoomed,
          "Wheel mode " + deltaMode + " changed the viewport",
        );
        await key("f");
        await map();
      }
      return "Native pixel wheel vs equivalent line and page WheelEvents";
    },
  ],
  [
    "touchMove",
    "Orders",
    "Recall a group by touch and move it to the goal",
    async (_, mobile) => {
      const { page, text, session } = await mobile({ stepped: true });
      await page.locator("#reset").tap();
      await text("count", "0");
      await touchDrag(session);
      await endDrag(session);
      await text("count", "60");
      const group = page.locator("#groups button").first();
      await group.tap();
      // A tap can finish before Chromium dispatches the button click. Require
      // the visible saved count before replacing the current selection.
      await page.waitForFunction(
        () => document.querySelector("#groups button small")?.textContent === "60",
      );
      await page.touchscreen.tap(60, 438);
      await text("count", "1");
      await group.tap();
      await text("count", "60");
      await text("countLabel", "selected");
      await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1000);
      await page.touchscreen.tap(295, 486);
      // The game caps each RAF at 120 ms. Slow software rendering can
      // otherwise exhaust a wall-clock timeout before the squad arrives.
      // Allow six game seconds for the 278-tick crossing, including stops.
      const room = page.locator("#room");
      for (let i = 0; i < 50; i++) {
        await page.clock.fastForward(120);
        if ((await room.textContent()) === "COMPLETE") break;
      }
      assert.equal(await page.locator("#score").textContent(), "60 / 60");
      assert.equal(await room.textContent(), "COMPLETE");
      return "Chromium touch emulation at 390 × 844. All 60 units stopped in the goal within six simulated seconds.";
    },
  ],
  [
    "crossingLockstep",
    "Routing",
    "Compare positions, headings and pending orders with Bun on every tick",
    async ({ page }) => {
      const ticks = await compareCrossings(
        page.context().browser(),
        [50168, 54504, 57673, 58102, 58308],
      );
      return `${ticks} ticks matched through both squads' last arrivals.`;
    },
  ],
  [
    "crossingReplay",
    "Routing",
    "Follow a trapped rider, rewind to the same pose and watch both squads finish",
    async ({ page }) => {
      // The first four crossings stranded soldiers outside their slots.
      // At four of the gates approaching files also kept turning back.
      // Compare the actual bundle with the checked-in movement implementation.
      const viewer = await page
        .context()
        .browser()
        .newPage({ viewport: desktop });
      viewer.setDefaultTimeout(15000);
      try {
        const examples = [
          [40051, 37, 944],
          [40002, 42, 899],
          [40008, 33, 805],
          [40006, 22, 770],
          [40011, 44, 1248],
          [40068, 26, 1355],
          [40032, 30, 1402],
          [40015, 31, 539],
          [40063, 15, 1036],
          [40050, 33, 1855],
          [40035, 25, 498],
          [30053, 38, 1100],
          [40010, 46, 805],
          [40013, 33, 1185],
          [40024, 27, 1557],
          [30095, 5, 900],
          [30125, 22, 530],
          [303, 31, 185],
          [1255, 3, 149],
          [40033, 3, 146],
          [50001, 1, 120],
          [50168, 3, 824],
          [54504, 17, 675],
          [57673, 2, 330],
          [58102, 18, 496],
          [58308, 19, 1252],
        ];
        for (const [id, unit, tick] of examples) {
          const sweep =
            id < 30000
              ? gateSweep
              : id < 40000
                ? gateStress
                : id < 50000
                  ? gateTurns
                  : gateColumns;
          const { replay, facing } = sweep({ case: id, facing: true });
          if ([40024, 30095, 30125, 303, 1255, 40033].includes(id))
            assert.equal(facing.windows, 0, "Repeated turns during a detour " + id);
          assert.equal(replay.missing, 0, "Unfinished crossing " + id);
          if ([40002, 40010, 40011, 40013, 40032, 40068].includes(id))
            assert.equal(replay.reversals, 0, "Reversals at a covered slot " + id);
          const url = new URL("Play.html", import.meta.url);
          url.search = new URLSearchParams({ gate: id, unit, tick }).toString();
          await viewer.goto(url.href);
          await viewer.locator("#film:enabled").waitFor();
          const scrub = viewer.locator("#scrub");
          const count = replay.n + (replay.otherN ?? replay.n);
          assert.equal(await scrub.inputValue(), String(tick));
          assert.equal(Number(await scrub.getAttribute("max")), replay.tick);
          const image = () =>
            viewer.screenshot({
              clip: { x: 435, y: 245, width: 250, height: 215 },
            });
          const frozen = await image();
          await viewer.locator("#runFilm").click();
          await viewer.waitForFunction(
            (start) => document.getElementById("scrub").valueAsNumber > start,
            tick,
          );
          await viewer.locator("#jump").click();
          await viewer.locator("#previousTick").click();
          assert.equal(await scrub.inputValue(), String(tick - 1));
          await scrub.press("End");
          assert.equal(
            await viewer.locator("#arrivals").innerText(),
            count + " / " + count + " arrived",
          );
          assert(
            !frozen.equals(await image()),
            "The marked pose did not advance",
          );
          await viewer.locator("#jump").click();
          assert(
            frozen.equals(await image()),
            "Seeking back changed the displayed pose",
          );
        }
        return `All ${examples.length} crossings matched the CLI arrival ticks. Seeking back reproduced each marked frame pixel for pixel.`;
      } finally {
        await viewer.close();
      }
    },
  ],
];

export async function browserChecks(check) {
  // On a Mac, headless shell defaults to software even with Metal present.
  // Let it use the available GPU and retain CI's fallback on other hosts.
  const bundled = () =>
    chromium.launch({
      args: [
        ...(process.platform === "darwin" ? ["--enable-gpu"] : []),
        "--enable-unsafe-swiftshader",
      ],
    });
  let browser;
  try {
    browser = await (process.platform === "darwin" && !process.env.CI
      ? chromium.launch({ channel: "chrome" }).catch(bundled)
      : bundled());
  } catch (error) {
    console.error(error);
    for (const [id, system, name] of trials)
      await check(id, system, name, null);
    return;
  }
  try {
    let desktopYard;
    for (const [id, system, name, run] of trials) {
      await check(id, system, name, async () => {
        const desk = await (desktopYard ??= yard(browser, false));
        await desk.key("Shift+r");
        // Don't leave an extra WebGL context and RAF loop active for later
        // desktop trials. browser.newPage owns a fresh context.
        let phone;
        const mobile = async (options) => {
          phone = await yard(browser, true, options);
          return phone;
        };
        try {
          return await run(desk, mobile);
        } finally {
          if (phone) await phone.page.close();
        }
      });
    }
  } finally {
    await browser.close();
  }
}

// Run the same movement source in an isolated blank page. Compare serialized
// units directly in short batches so the first divergent tick stays visible
// without storing a full trace or exposing a debug API on the game page.
export async function compareCrossings(browser, cases) {
  const entry = new URL("./research/gate-course.mjs", import.meta.url);
  const bundle = await build({
    entryPoints: [fileURLToPath(entry)],
    bundle: true,
    write: false,
    format: "iife",
    globalName: "course",
    target: "es2022",
  });
  let ticks = 0;
  const page = await browser.newPage();
  try {
    await page.addScriptTag({ content: bundle.outputFiles[0].text });
    for (const id of cases) {
      const { replay } = gateColumns({ case: id });
      const { units, field } = prepareCrossing(replay);
      await page.evaluate((layout) => {
        globalThis.crossing = course.prepareCrossing(layout);
      }, replay);
      for (let start = 0; start <= replay.tick; start += 32) {
        const count = Math.min(32, replay.tick + 1 - start);
        const actual = await page.evaluate(
          ({ start, count }) => {
            const { units, field } = crossing;
            return Array.from({ length: count }, (_, offset) => {
              if (start + offset) field.step(units, 1 / 60, true);
              return JSON.stringify(units);
            });
          },
          { start, count },
        );
        for (const [offset, state] of actual.entries()) {
          const tick = start + offset;
          if (tick) field.step(units, 1 / 60, true);
          if (state !== JSON.stringify(units)) {
            const observed = JSON.parse(state);
            const index = units.findIndex(
              (u, i) => JSON.stringify(u) !== JSON.stringify(observed[i]),
            );
            throw Error(
              `Crossing ${id} diverged at tick ${tick} for unit ${units[index].id}`,
            );
          }
        }
      }
      assert(
        units.every((u) => !u.path.length),
        "Unfinished crossing " + id,
      );
      ticks += replay.tick;
    }
    return ticks;
  } finally {
    await page.close();
  }
}
