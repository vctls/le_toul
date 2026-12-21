import { range } from "lodash-es";
import { SUBTITLE_CANVAS } from "@/constants";
import { displayEndOf, displayStartOf } from "./adjustments";
import { displayQuickLinesEarly } from "./staggeredLines";
import { layOutVoices } from "./subtitleLayout";
import type { TimedSegment } from "./timedSegments";
import {
  CAPITALS_TOP,
  compileLyricTimings,
  DEFAULT_KARAOKE_OPTIONS,
  denormalizeTimestamps,
  type KaraokeOptions,
  type LyricsScreen,
  lyricsArea,
  VerticalAlignment,
} from "./timing";
import { wrapLongPagesAround } from "./wrapAround";

/**
 * Get options that draw the lyrics in the given font size, in the middle of the canvas.
 * Rows of size 48 are 72 units apart, so 4 of them fit on the canvas.
 */
function sized(size: number): KaraokeOptions {
  return {
    ...DEFAULT_KARAOKE_OPTIONS,
    countInMode: "none",
    lineSpacing: 1.5,
    verticalAlignment: VerticalAlignment.Middle,
    font: { name: "Arial Narrow", size },
  };
}

/**
 * Get `count` lines sung one after the other, for one second each, from `start`.
 */
function sungLines(count: number, start = 1): TimedSegment[] {
  return range(count).map((i) => ({
    text: i === count - 1 ? "la\n\n" : "la\n",
    start: start + i,
    end: start + i + 1,
  }));
}

/**
 * Get the pages of the segments, with the pages taller than the canvas wrapped around.
 */
function wrapPages(segments: TimedSegment[], options: KaraokeOptions, minLead: number) {
  const screens = denormalizeTimestamps(compileLyricTimings(segments), 60);
  wrapLongPagesAround(screens, options, minLead);
  return screens;
}

const slotsOf = (screen: LyricsScreen) => screen.lines.map((_, i) => screen.slotOf(i));
const startsOf = (screen: LyricsScreen) => screen.lines.map((line) => displayStartOf(line, screen));
const endsOf = (screen: LyricsScreen) => screen.lines.map((line) => displayEndOf(line, screen));

describe("pages that keep their layout", () => {
  it("leaves a page that fits on the canvas as it is", () => {
    const [page] = wrapPages(sungLines(4), sized(48), 1);

    expect(page.wrapsAroundFrom).toBeUndefined();
    expect(slotsOf(page)).toEqual([0, 1, 2, 3]);
    expect(startsOf(page)).toEqual([0, 0, 0, 0]);
    expect(endsOf(page)).toEqual([5, 5, 5, 5]);
  });

  it("lets accents and descenders leave the canvas", () => {
    const options = sized(52);
    const [page] = wrapPages(sungLines(4), options, 1);

    expect(page.getLineBounds(0, options).top).toBeLessThan(0);
    expect(page.getLineBounds(3, options).bottom).toBeGreaterThan(SUBTITLE_CANVAS.height);
    expect(page.wrapsAroundFrom).toBeUndefined();
    expect(slotsOf(page)).toEqual([0, 1, 2, 3]);
  });

  it("keeps a page with a line taller than the canvas", () => {
    const rows: TimedSegment[] = range(5).map((i) => ({
      text: i === 4 ? "la\n" : "la|",
      start: 1 + i,
      end: 2 + i,
    }));
    const [page] = wrapPages([...rows, ...sungLines(1, 6)], sized(48), 1);

    expect(page.lines[0].rowCount).toBe(5);
    expect(page.wrapsAroundFrom).toBeUndefined();
    expect(slotsOf(page)).toEqual([0, 1]);
  });

  it("never wraps a page that only leaves its lane", () => {
    const options = { ...sized(48), addTitleScreen: false };
    const renders = layOutVoices(
      [
        { voice: "a", segments: sungLines(4), options },
        { voice: "b", segments: sungLines(4), options },
      ],
      60,
      "",
      "",
    );

    const pages = renders.map(({ screens }) => screens.find(({ kind }) => kind === "lyrics")!);
    const [top, bottom] = [0, 3].map((i) => pages[1].getLineBounds(i, options));
    expect(bottom.bottom - top.top).toBeGreaterThan(pages[1].lane!.height);
    for (const page of pages) {
      expect(page.wrapsAroundFrom).toBeUndefined();
      expect(slotsOf(page)).toEqual([0, 1, 2, 3]);
    }
  });
});

describe("a page shown early after a page that starts with spacers", () => {
  const segments: TimedSegment[] = [
    { text: "la\n\n", start: 10, end: 11, spacersBefore: 3 },
    { text: "la|", start: 11.2, end: 11.7 },
    { text: "la\n", start: 11.7, end: 12.2 },
    { text: "la", start: 12.2, end: 13.2 },
  ];
  const { Middle, Bottom } = VerticalAlignment;

  it.each([
    ["the canvas", { verticalAlignment: Bottom }],
    ["the margins", { verticalAlignment: Middle, topMargin: 2 }],
  ])("stays inside %s", (_, layout) => {
    const options = { ...sized(47), ...layout, addTitleScreen: false, instrumentalThreshold: 0 };
    const [{ screens: pages }] = layOutVoices([{ voice: "a", segments, options }], 60, "", "");
    const { top } = lyricsArea(options);

    expect(pages[1].staggered).toBe(true);
    for (const page of pages) {
      for (const i of page.lines.keys()) {
        const capitals = page.getLineBounds(i, options).top + CAPITALS_TOP * 47;
        expect(capitals).toBeGreaterThanOrEqual(top);
      }
    }
  });
});

describe("the slots of the lines that wrap around", () => {
  it("keeps the lines between the margins", () => {
    const options: KaraokeOptions = { ...sized(48), topMargin: 1 };
    const [page] = wrapPages(sungLines(4), options, 1);

    expect(slotsOf(page)).toEqual([0, 1, 2, 0]);
    expect(page.getLineBounds(0, options).top).toBeGreaterThanOrEqual(48);
  });

  it("moves the lines past the canvas back to the top, in order", () => {
    const [page] = wrapPages(sungLines(6), sized(48), 1);

    expect(page.wrapsAroundFrom).toBe(4);
    expect(page.slots).toBe(4);
    expect(slotsOf(page)).toEqual([0, 1, 2, 3, 0, 1]);
  });

  it("keeps the spacers between two lines that wrap around", () => {
    const lines = sungLines(7);
    lines[4].spacersBefore = 1;
    lines[5].spacersBefore = 1;
    const [page] = wrapPages(lines, sized(48), 1);

    expect(slotsOf(page)).toEqual([0, 1, 2, 3, 0, 2, 3]);
  });

  it("goes back to the first slot again below the last slot", () => {
    const [page] = wrapPages(sungLines(9), sized(48), 1);

    expect(slotsOf(page)).toEqual([0, 1, 2, 3, 0, 1, 2, 3, 0]);
  });

  it("only centers the page again when nothing but spacers lies off the canvas", () => {
    const lines = sungLines(4);
    lines[3].spacersAfter = 2;
    const [page] = wrapPages(lines, sized(48), 1);

    expect(page.slots).toBe(4);
    expect(page.wrapsAroundFrom).toBeUndefined();
    expect(slotsOf(page)).toEqual([0, 1, 2, 3]);
    expect(startsOf(page)).toEqual([0, 0, 0, 0]);
  });
});

describe("the times of the lines that wrap around", () => {
  it("shows a line once the line before it is three quarters sung", () => {
    const [page] = wrapPages(sungLines(6), sized(48), 0.1);

    expect(startsOf(page)).toEqual([0, 0, 0, 0, 4.75, 5.75]);
    expect(endsOf(page)).toEqual([4.75, 5.75, 7, 7, 7, 7]);
  });

  it("shows a line earlier to give it its minimum lead", () => {
    const [page] = wrapPages(sungLines(6), sized(48), 2);

    expect(startsOf(page)).toEqual([0, 0, 0, 0, 3, 4]);
    expect(endsOf(page)).toEqual([3, 4, 7, 7, 7, 7]);
  });

  it("waits until the line in its slots has been sung", () => {
    const [page] = wrapPages(
      [
        { text: "la\n", start: 1, end: 2 },
        { text: "la\n", start: 4, end: 5 },
      ],
      sized(150),
      1,
    );

    expect(slotsOf(page)).toEqual([0, 0]);
    expect(startsOf(page)).toEqual([0, 2]);
    expect(endsOf(page)).toEqual([2, 5]);
  });

  it("overlaps the line still sung in its slots when it needs its lead", () => {
    const [page] = wrapPages(sungLines(2), sized(150), 0.5);

    expect(slotsOf(page)).toEqual([0, 0]);
    expect(startsOf(page)).toEqual([0, 1.5]);
    expect(endsOf(page)).toEqual([2, 3]);
  });
});

describe("the page after a page that wraps around", () => {
  const laidOut = (pages: TimedSegment[][], minLead: number) => {
    const options = sized(48);
    const screens = wrapPages(pages.flat(), options, minLead);
    return displayQuickLinesEarly(screens, options, minLead);
  };

  it("shows its first line early in the place of the line that moved up into the first slot", () => {
    const [page, next] = laidOut([sungLines(6), sungLines(2, 7)], 0.1);

    expect(slotsOf(page)).toEqual([0, 1, 2, 3, 0, 1]);
    expect(next.earlySlots).toBe(1);
    expect(startsOf(next)).toEqual([6.75, 7]);
    expect(endsOf(page)).toEqual([4.75, 5.75, 7, 7, 6.5, 7]);
    expect(next.getLineY(0, sized(48))).toBe(page.getLineY(0, sized(48)));
  });

  it("makes the line that moved up leave when the early line needs its lead", () => {
    const [page, next] = laidOut([sungLines(6), sungLines(2, 7)], 0.9);

    expect(startsOf(next)[0]).toBeCloseTo(6.1);
    expect(endsOf(page)[4]).toBeCloseTo(6.1);
  });

  it("is shown lower, below the last line that moved up, and wraps around in turn", () => {
    const options = sized(48);
    const [page, next] = laidOut([sungLines(5), sungLines(4, 6)], 1);

    expect(slotsOf(page)).toEqual([0, 1, 2, 3, 0]);
    expect(slotsOf(next)).toEqual([1, 2, 3, 0]);
    expect(next.getLineY(1, options)).toBe(page.getLineY(1, options));
    expect(startsOf(next)).toEqual([5, 5, 5, 8]);
    expect(endsOf(page)).toEqual([4, 5, 5, 5, 6]);
  });
});
