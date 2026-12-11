import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { CaptionCapture } from "../../src/extension/content/captions";
import type { FinalizedLine } from "../../src/extension/shared/protocol";

const STARTED_AT = Date.UTC(2026, 0, 1, 15, 0, 0);

/** Meet's caption panel as it renders today: classed rows in a labelled region. */
function meetPanel(label = "Captions"): HTMLElement {
  const region = document.createElement("div");
  region.setAttribute("role", "region");
  region.setAttribute("aria-label", label);
  const jump = document.createElement("button");
  jump.textContent = "Jump to bottom";
  region.append(jump);
  document.body.append(region);
  return region;
}

function addRow(region: Element, speaker: string, text: string): HTMLElement {
  const row = document.createElement("div");
  row.className = "nMcdL";
  row.innerHTML = `<img src="a.png"><span class="NWpY1d"></span><div class="ygicle"></div>`;
  setRow(row, speaker, text);
  region.append(row);
  return row;
}

function setRow(row: Element, speaker: string, text: string): void {
  row.querySelector(".NWpY1d")!.textContent = speaker;
  row.querySelector(".ygicle")!.textContent = text;
}

/**
 * Runs the capture against fake time. `at(ms)` moves the clock to `ms` after the
 * lesson start, running Meet-independent polls on the way, then applies a DOM
 * change and lets the mutation observer react.
 */
function lesson() {
  const lines: FinalizedLine[] = [];
  const capture = new CaptionCapture({ onLine: (line) => lines.push(line) });
  let elapsed = 0;
  return {
    lines,
    capture,
    start: () => capture.start(STARTED_AT),
    async at(ms: number, change: () => void = () => {}) {
      await vi.advanceTimersByTimeAsync(ms - elapsed);
      elapsed = ms;
      change();
      await vi.advanceTimersByTimeAsync(0);
    },
  };
}

const line = (
  speakerLabel: string,
  text: string,
  startMs: number,
  endMs: number,
  order: number,
): FinalizedLine => ({ speakerLabel, text, startMs, endMs, order });

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(STARTED_AT);
  document.body.innerHTML = "";
});

afterEach(() => {
  vi.useRealTimers();
});

describe("caption rows become transcript lines", () => {
  test("a row is emitted once its text has been still for 1.5 seconds", async () => {
    const l = lesson();
    const region = meetPanel();
    const row = addRow(region, "Ana", "Hello");
    l.start();
    await l.at(600, () => setRow(row, "Ana", "Hello there"));
    await l.at(2000);
    expect(l.lines).toEqual([]);

    await l.at(3000);
    expect(l.lines).toEqual([line("Ana", "Hello there", 0, 600, 0)]);
    await l.at(6000);
    expect(l.lines).toHaveLength(1);
  });

  test("text appended to an emitted row becomes a line of only the new words", async () => {
    const l = lesson();
    const row = addRow(meetPanel(), "Ana", "Hello there");
    l.start();
    await l.at(2000);
    await l.at(2500, () => setRow(row, "Ana", "Hello there how are you"));
    await l.at(4000);

    expect(l.lines).toEqual([line("Ana", "Hello there", 0, 0, 0), line("Ana", "how are you", 0, 2500, 1)]);
  });

  test("a row reused for another speaker closes the first speaker's line at once", async () => {
    const l = lesson();
    const row = addRow(meetPanel(), "Ana", "Hi");
    l.start();
    await l.at(500, () => setRow(row, "Ben", "Morning"));
    expect(l.lines).toEqual([line("Ana", "Hi", 0, 0, 0)]);

    await l.at(2000);
    expect(l.lines).toEqual([line("Ana", "Hi", 0, 0, 0), line("Ben", "Morning", 500, 500, 1)]);
  });

  test("a row Meet removes is emitted at once", async () => {
    const l = lesson();
    const row = addRow(meetPanel(), "Ana", "Bye");
    l.start();
    await l.at(400, () => row.remove());

    expect(l.lines).toEqual([line("Ana", "Bye", 0, 0, 0)]);
  });

  test("stopping the lesson emits every open row", async () => {
    const l = lesson();
    const region = meetPanel();
    addRow(region, "Ana", "Wait");
    addRow(region, "Ben", "One second");
    l.start();
    await l.at(800, () => l.capture.stop());

    expect(l.lines).toEqual([line("Ana", "Wait", 0, 0, 0), line("Ben", "One second", 0, 0, 1)]);
  });

  test("a redrawn row is dropped within 10 seconds and kept after", async () => {
    const l = lesson();
    const region = meetPanel();
    const first = addRow(region, "Ana", "Okay");
    l.start();
    await l.at(2000);
    await l.at(2100, () => first.remove());
    await l.at(2200, () => addRow(region, "Ana", "Okay"));
    await l.at(5000);
    expect(l.lines).toEqual([line("Ana", "Okay", 0, 0, 0)]);

    await l.at(12_500, () => addRow(region, "Ana", "Okay"));
    await l.at(14_000);
    expect(l.lines).toEqual([line("Ana", "Okay", 0, 0, 0), line("Ana", "Okay", 12_500, 12_500, 1)]);
  });
});

test("a localized panel without Meet's class names is read by its avatars", async () => {
  const l = lesson();
  const region = meetPanel("Subtítulos");
  region.insertAdjacentHTML(
    "beforeend",
    `<div><img src="a.png"><div>Lucía</div><div>Hola a todos</div></div>
		<div role="button"><img src="x.png"><span>Ir al final</span></div>`,
  );
  l.start();
  await l.at(2000);

  expect(l.capture.captionsFound).toBe(true);
  expect(l.lines).toEqual([line("Lucía", "Hola a todos", 0, 0, 0)]);
});
