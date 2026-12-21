import { TimedSegment } from "./timedSegments";
import { addGapCountIns, addOverlappingCountIns } from "./adjustments";
import { displayQuickLinesEarly, placeStaggeredScreens } from "./staggeredLines";
import {
  compileLyricTimings,
  CountInMode,
  denormalizeTimestamps,
  KaraokeOptions,
  LyricSegment,
  LyricsLine,
  LyricsScreen,
  VerticalAlignment,
} from "./timing";
import { createScreens } from "./subtitleLayout";
import { wrapScreens } from "./lineRows";
import { HALF_FONTS } from "./testFonts";
import { DEFAULT_COUNT_IN_THRESHOLD, DEFAULT_COUNT_IN_DURATION } from "@/constants";
import { default as BuefyColor } from "buefy/src/utils/color";

// Pinned rather than taken from the default, which is now empty and draws marks instead.
const TEST_COUNT_IN_TEXT = "••• ";

const DEFAULT_OPTIONS: KaraokeOptions = {
  addTitleScreen: true,
  countInMode: "screen",
  countInText: TEST_COUNT_IN_TEXT,
  dynamicCountIns: false,
  countInThreshold: DEFAULT_COUNT_IN_THRESHOLD,
  countInDuration: DEFAULT_COUNT_IN_DURATION,
  instrumentalThreshold: 8,
  addStaggeredLines: true,
  useStoredDisplayPeriods: true,
  useBackground: false,
  backgroundFit: "fill",
  outputFormat: "mp4",
  resolution: "1080p",
  frameRate: 30,
  quality: "standard",
  verticalAlignment: VerticalAlignment.Middle,
  lineSpacing: 1.5,
  topMargin: "auto",
  bottomMargin: "auto",
  outlineWidth: 1,
  shadowX: 0,
  shadowY: 0,
  font: {
    size: 22,
    name: "Arial Narrow",
  },
  color: {
    background: BuefyColor.parse("black"),
    primary: BuefyColor.parse("#FF00FF"),
    secondary: BuefyColor.parse("#00FFFF"),
    outline: BuefyColor.parse("black"),
    shadow: BuefyColor.parse("black"),
  },
};

/**
 * Get a title screen without lines, to put before the screens of a test.
 */
function emptyTitleScreen(): LyricsScreen {
  const screen = new LyricsScreen();
  screen.kind = "title";
  return screen;
}

test("fast lines display early", () => {
  const screens = [
    emptyTitleScreen(),
    new LyricsScreen([
      new LyricsLine([new LyricSegment("one", 1.0)]),
      new LyricsLine([new LyricSegment("two", 2.0)]),
    ]),
    new LyricsScreen([
      new LyricsLine([new LyricSegment("three", 3.0)]),
      new LyricsLine([new LyricSegment("four", 4.0)]),
    ]),
  ];
  screens[1].startTimestamp = 0;
  const denormalizedScreens = denormalizeTimestamps(screens, 4);
  const adjustedScreens = displayQuickLinesEarly(denormalizedScreens, DEFAULT_OPTIONS, 0);
  expect(adjustedScreens[1].lines[0].customDisplayEndTime).toBe(2.5);
  expect(adjustedScreens[2].lines[0].customDisplayStartTime).toBe(2.75);
});

test("shows the second screen's first line early in a song without a title screen", () => {
  const screens = [
    new LyricsScreen([
      new LyricsLine([new LyricSegment("one", 1.0)]),
      new LyricsLine([new LyricSegment("two", 2.0)]),
    ]),
    new LyricsScreen([
      new LyricsLine([new LyricSegment("three", 3.0)]),
      new LyricsLine([new LyricSegment("four", 4.0)]),
    ]),
  ];
  screens[0].startTimestamp = 0;
  const [first, second] = displayQuickLinesEarly(
    denormalizeTimestamps(screens, 4),
    DEFAULT_OPTIONS,
    0,
  );
  expect(first.lines[0].customDisplayEndTime).toBe(2.5);
  expect(second.lines[0].customDisplayStartTime).toBe(2.75);
});

describe("fast lines display early by slot", () => {
  const stagger = (segments: TimedSegment[]) => {
    const screens = denormalizeTimestamps(
      [emptyTitleScreen(), ...compileLyricTimings(segments)],
      6,
    );
    return displayQuickLinesEarly(screens, DEFAULT_OPTIONS, 0);
  };

  it("counts a spacer among the slots that leave early", () => {
    const [, first, second] = stagger([
      { text: "one\n", start: 1, spacersBefore: 1 },
      { text: "two\n\n", start: 2 },
      { text: "three\n", start: 3, spacersBefore: 1 },
      { text: "four", start: 4 },
    ]);
    expect(first.lines.map((line) => line.customDisplayEndTime)).toEqual([2.5, undefined]);
    expect(second.lines.map((line) => line.customDisplayStartTime)).toEqual([2.75, undefined]);
  });

  it("measures the gap between screens from the singing, not the count-in", () => {
    const options: KaraokeOptions = {
      ...DEFAULT_OPTIONS,
      countInMode: "line",
      dynamicCountIns: true,
      countInThreshold: 1,
    };
    const screens = addGapCountIns(
      denormalizeTimestamps(
        compileLyricTimings([
          { text: "one\n", start: 1, end: 2 },
          { text: "two\n\n", start: 2, end: 3 },
          { text: "three", start: 5.5, end: 6 },
        ]),
        7,
      ),
      options,
    );
    const [, first, second] = displayQuickLinesEarly([emptyTitleScreen(), ...screens], options, 0);
    expect(second.lines[0].timestamp).toBe(4.5);
    expect(first.lines[0].customDisplayEndTime).toBeUndefined();
    expect(second.staggered).toBe(false);
  });

  it("times the early lines from the singing, not the count-in", () => {
    const options: KaraokeOptions = {
      ...DEFAULT_OPTIONS,
      countInMode: "line",
      dynamicCountIns: true,
      countInThreshold: 1,
    };
    const screens = addGapCountIns(
      denormalizeTimestamps(
        compileLyricTimings([
          { text: "one\n", start: 1, end: 2 },
          { text: "two\n\n", start: 3, end: 4 },
          { text: "three", start: 5, end: 6 },
        ]),
        7,
      ),
      options,
    );
    const [, first, second] = displayQuickLinesEarly([emptyTitleScreen(), ...screens], options, 0);
    expect(first.lines[1].timestamp).toBe(2);
    expect(first.lines[0].customDisplayEndTime).toBe(3.5);
    expect(second.lines[0].customDisplayStartTime).toBe(3.75);
  });

  describe("after a taller screen", () => {
    const options = { ...DEFAULT_OPTIONS, verticalAlignment: VerticalAlignment.Middle };
    const tops = (screen: LyricsScreen) =>
      screen.lines.map((_, i) => screen.getLineY(screen.slotOf(i), options));
    const [, taller, settling, next] = displayQuickLinesEarly(
      denormalizeTimestamps(
        [
          emptyTitleScreen(),
          ...compileLyricTimings([
            { text: "one\n", start: 1 },
            { text: "two\n", start: 2 },
            { text: "three\n\n", start: 3 },
            { text: "four\n", start: 4 },
            { text: "five\n\n", start: 5 },
            { text: "six\n", start: 6 },
            { text: "seven", start: 7 },
          ]),
        ],
        8,
      ),
      options,
      0,
    );

    it("returns the screen after next to its own layout", () => {
      const own = new LyricsScreen(next.lines);
      expect(next.positionAsSlotCount).toBeUndefined();
      expect(tops(next)).toEqual(tops(own));
    });

    it("keeps the next screen's first line in the taller screen's first slot", () => {
      expect(tops(settling)[0]).toBe(tops(taller)[0]);
      expect(settling.lines[0].customDisplayStartTime).toBe(3.75);
    });

    it("lowers the next screen's second line and shows it once the taller screen ends", () => {
      expect(tops(settling)[1]).toBe(tops(next)[1]);
      expect(settling.lines[1].customDisplayStartTime).toBeUndefined();
      expect(taller.lines.map((line) => line.customDisplayEndTime)).toEqual([
        3.5,
        undefined,
        undefined,
      ]);
    });
  });

  it("lets the next screen's lines take the slots that only spacers hold", () => {
    const options = DEFAULT_OPTIONS;
    const top = (screen: LyricsScreen, slot: number) => screen.getLineY(slot, options);
    const [, first, second] = stagger([
      { text: "one\n", start: 1, spacersBefore: 2 },
      { text: "two\n\n", start: 2 },
      { text: "three\n", start: 3 },
      { text: "four", start: 4 },
    ]);
    expect(first.lines.map((line) => line.customDisplayEndTime)).toEqual([undefined, undefined]);
    expect(second.lines.map((line) => line.customDisplayStartTime)).toEqual([1.75, 1.75]);
    expect([0, 1].map((slot) => top(second, slot))).toEqual([top(first, 0), top(first, 1)]);
  });

  it("keeps the next screen's own layout when its early lines clear the line that stays", () => {
    const options = DEFAULT_OPTIONS;
    const bounds = (screen: LyricsScreen, i: number) => screen.getLineBounds(i, options);
    const [, first, second] = stagger([
      { text: "one\n\n", start: 1, spacersBefore: 3 },
      { text: "two\n", start: 2 },
      { text: "three", start: 3 },
    ]);
    expect(second.staggered).toBe(true);
    expect(second.positionAsSlotCount).toBeUndefined();
    expect(bounds(second, 1).bottom).toBeLessThanOrEqual(bounds(first, 0).top);
  });

  describe("with a minimum lead", () => {
    const staggerWithLead = (segments: TimedSegment[], minLead: number) =>
      displayQuickLinesEarly(
        denormalizeTimestamps([emptyTitleScreen(), ...compileLyricTimings(segments)], 10),
        DEFAULT_OPTIONS,
        minLead,
      );
    // "two" stays and is three quarters sung at 5, so "three" appears at 5 at the latest.
    const leavingLine: TimedSegment[] = [
      { text: "one\n", start: 1, end: 2 },
      { text: "two\n\n", start: 2, end: 6 },
      { text: "three\n", start: 6.5, end: 7 },
      { text: "four", start: 7, end: 8 },
    ];

    it("shows an early line the minimum lead before its singing, and removes the leaving line then", () => {
      const [, first, second] = staggerWithLead(leavingLine, 3);
      expect(second.lines[0].customDisplayStartTime).toBe(3.5);
      expect(first.lines[0].customDisplayEndTime).toBe(3.5);
    });

    it("shows an early line at three quarters of the line that stays when that is earlier", () => {
      const [, first, second] = staggerWithLead(leavingLine, 1);
      expect(second.lines[0].customDisplayStartTime).toBe(5);
      expect(first.lines[0].customDisplayEndTime).toBe(4);
    });

    it("never shows an early line before the leaving lines have been sung", () => {
      const [, first, second] = staggerWithLead(leavingLine, 6);
      expect(second.lines[0].customDisplayStartTime).toBe(2);
      expect(first.lines[0].customDisplayEndTime).toBe(2);
    });

    it("never shows an early line in slots that only spacers hold before the previous screen starts", () => {
      const [, , first, second] = staggerWithLead(
        [
          { text: "zero\n\n", start: 0.5, end: 1 },
          { text: "one\n\n", start: 1, end: 5, spacersBefore: 1 },
          { text: "two\n", start: 5.5, end: 6 },
          { text: "three", start: 6, end: 7 },
        ],
        6,
      );
      expect(first.startTimestamp).toBe(1);
      expect(second.lines.map((line) => line.customDisplayStartTime)).toEqual([1, undefined]);
    });

    it("uses six typical syllables of the song as the minimum lead in a full layout", () => {
      // Every syllable lasts a quarter second, so the minimum lead is 1.5 s.
      const sung = (start: number, count: number, after: string): TimedSegment[] =>
        Array.from({ length: count }, (_, i) => ({
          text: i < count - 1 ? "la_" : `la${after}`,
          start: start + i * 0.25,
          end: start + (i + 1) * 0.25,
        }));
      const options: KaraokeOptions = {
        ...DEFAULT_OPTIONS,
        countInMode: "none",
        instrumentalThreshold: 0,
      };
      const screens = createScreens(
        [
          ...sung(10, 4, "\n"),
          ...sung(11, 16, "\n\n"),
          ...sung(15.25, 4, "\n"),
          ...sung(16.25, 4, ""),
        ],
        30,
        "",
        "",
        options,
      );
      const lines = screens.filter(({ kind }) => kind === "lyrics").flatMap(({ lines }) => lines);
      expect(lines[2].customDisplayStartTime).toBe(13.75);
    });
  });

  describe("with lines of several rows", () => {
    // At size 20, every character is 10 wide, so twelve of these words take two rows.
    const fonts = HALF_FONTS;
    const options: KaraokeOptions = { ...DEFAULT_OPTIONS, font: { name: "Half", size: 20 } };
    const words = (count: number) => Array(count).fill("word").join(" ");
    const staggerRows = (segments: TimedSegment[]) => {
      const screens = denormalizeTimestamps(
        [emptyTitleScreen(), ...compileLyricTimings(segments)],
        6,
      );
      wrapScreens(screens, options, [], fonts);
      return displayQuickLinesEarly(screens, options, 0);
    };

    it("lets a line leave with all its rows, and fills them with the next screen's lines", () => {
      const [, first, second] = staggerRows([
        { text: words(12) + "\n", start: 1 },
        { text: "two\n", start: 2 },
        { text: "three\n\n", start: 3 },
        { text: "four\n", start: 3.5 },
        { text: "five", start: 4 },
      ]);
      expect(first.lines.map((line) => line.customDisplayEndTime)).toEqual([
        2.5,
        undefined,
        undefined,
      ]);
      expect(second.lines.map((line) => line.customDisplayStartTime)).toEqual([2.75, 2.75]);
      expect(second.earlySlots).toBe(2);
    });

    it("counts a spacer below the leaving lines among the slots the next screen's lines take", () => {
      const [, first, second] = staggerRows([
        { text: "one\n", start: 1 },
        { text: "two\n\n", start: 2, spacersBefore: 1 },
        { text: words(12) + "\n", start: 3 },
        { text: "four", start: 4 },
      ]);
      expect(first.lines.map((line) => line.customDisplayEndTime)).toEqual([2.5, undefined]);
      expect(second.lines.map((line) => line.customDisplayStartTime)).toEqual([2.75, undefined]);
      expect(second.earlySlots).toBe(2);
    });

    describe("when the next screen's first line takes more slots than leave", () => {
      const slots = (screen: LyricsScreen) => screen.lines.map((line) => line.slot);
      const bounds = (screen: LyricsScreen, i: number, rowOptions: KaraokeOptions = options) =>
        screen.getLineBounds(i, rowOptions);
      const layOutRows = (
        segments: TimedSegment[],
        minLead: number,
        rowOptions: KaraokeOptions = options,
      ) => {
        const screens = addGapCountIns(
          denormalizeTimestamps([emptyTitleScreen(), ...compileLyricTimings(segments)], 10),
          rowOptions,
        );
        wrapScreens(screens, rowOptions, [], fonts);
        return addOverlappingCountIns(
          displayQuickLinesEarly(screens, rowOptions, minLead),
          rowOptions,
        );
      };
      // A screen of two lines, then a screen whose first line takes two rows.
      const twoRowsNext = (nextStart: number, nextDisplayStart?: number): TimedSegment[] => [
        { text: "three\n", start: 3, end: 4 },
        { text: "four\n\n", start: 4, end: 6 },
        {
          text: words(12) + "\n",
          start: nextStart,
          end: nextStart + 1,
          displayStart: nextDisplayStart,
        },
        { text: "six", start: nextStart + 1, end: nextStart + 2 },
      ];

      describe("after a taller screen", () => {
        const [, taller, screen, next] = layOutRows(
          [
            { text: "one\n", start: 1, end: 2 },
            { text: words(12) + "\n\n", start: 2, end: 3 },
            ...twoRowsNext(6),
          ],
          1,
        );

        it("lowers the line that stays into the free slot the taller screen's layout leaves", () => {
          expect(slots(screen)).toEqual([0, 2]);
          expect(bounds(screen, 0).top).toBe(bounds(taller, 0).top);
          expect(bounds(screen, 1).top).toBe(bounds(next, 1).top);
        });

        it("shows the next screen's first line the minimum lead before its singing", () => {
          expect(next.lines[0].customDisplayStartTime).toBe(5);
          expect(screen.lines[0].customDisplayEndTime).toBe(5);
        });
      });

      describe("laid out on its own slots", () => {
        const [, first, screen, next] = layOutRows(
          [
            { text: "one\n", start: 1, end: 2 },
            { text: "two\n\n", start: 2, end: 3 },
            ...twoRowsNext(6),
          ],
          1,
        );

        it("gets the slot it lacks, below the line that leaves", () => {
          expect(slots(screen)).toEqual([0, 2]);
          expect(screen.slots).toBe(3);
          expect(bounds(screen, 1).top).toBe(bounds(next, 1).top);
          expect(next.lines[0].customDisplayStartTime).toBe(5);
        });

        it("still shows its early line before the previous screen ends, clear of the line that stays", () => {
          expect(screen.lines[0].customDisplayStartTime).toBe(2);
          expect(bounds(screen, 0).bottom).toBeLessThanOrEqual(bounds(first, 1).top);
        });
      });

      it("keeps a screen's slots when one more would take it off the canvas", () => {
        // Rows 120 apart leave room for three slots, but not four.
        const tall: KaraokeOptions = { ...options, lineSpacing: 6 };
        const [, screen, next] = layOutRows(
          [
            { text: "one\n", start: 1, end: 2 },
            { text: "two\n", start: 2, end: 3 },
            { text: "three\n\n", start: 3, end: 4 },
            { text: words(24) + "\n", start: 4, end: 5 },
            { text: "five", start: 5, end: 6 },
          ],
          1,
          tall,
        );
        expect(next.lines[0].rowCount).toBe(3);
        expect(slots(screen)).toEqual([0, 1, 2]);
        expect(next.staggered).toBe(false);
      });

      it("leaves a screen alone when the next screen's first line already gets the minimum lead", () => {
        const [, , screen, next] = layOutRows(
          [
            { text: "one\n", start: 1, end: 2 },
            { text: "two\n\n", start: 2, end: 3 },
            ...twoRowsNext(7.5),
          ],
          1,
        );
        expect(slots(screen)).toEqual([0, 1]);
        expect(next.staggered).toBe(false);
      });

      it("lowers the line that stays when the next screen's first line has a stored display start before the screen starts", () => {
        const [, , screen, next] = layOutRows(
          [
            { text: "one\n", start: 1, end: 2 },
            { text: "two\n\n", start: 2, end: 3 },
            ...twoRowsNext(7.5, 5.8),
          ],
          1,
        );
        expect(slots(screen)).toEqual([0, 2]);
        expect(next.staggered).toBe(true);
      });

      it("leaves the lines that stay in place when spacers show the next screen's first line below them", () => {
        const [, , screen, next] = layOutRows(
          [
            { text: "one\n", start: 1, end: 2 },
            { text: "two\n\n", start: 2, end: 3 },
            { text: "three\n", start: 3, end: 4 },
            { text: "four\n\n", start: 4, end: 6 },
            { text: "five", start: 6, end: 7, spacersBefore: 3 },
          ],
          1,
        );
        expect(slots(screen)).toEqual([0, 1]);
        expect(bounds(next, 0).top).toBeGreaterThanOrEqual(bounds(screen, 1).bottom);
      });

      it("leaves the lines that stay in place when spacers come before the next screen's first line of two rows", () => {
        const [, , screen, next] = layOutRows(
          [
            { text: "one\n", start: 1, end: 2 },
            { text: "two\n\n", start: 2, end: 3 },
            { text: "three\n", start: 3, end: 4 },
            { text: "four\n\n", start: 4, end: 6 },
            { text: words(12) + "\n", start: 7.5, end: 8.5, displayStart: 5.8, spacersBefore: 1 },
            { text: "six", start: 8.5, end: 9.5 },
          ],
          1,
        );
        expect(next.lines[0].rowCount).toBe(2);
        expect(slots(screen)).toEqual([0, 1]);
        expect(slots(next)).toEqual([2, 4]);
        expect(next.earlyBelow).toBe(true);
      });

      it("leaves a screen alone when the next screen's first line has a stored display start once the screen starts", () => {
        const [, , screen, next] = layOutRows(
          [
            { text: "one\n", start: 1, end: 2 },
            { text: "two\n\n", start: 2, end: 3 },
            ...twoRowsNext(6, 6),
          ],
          1,
        );
        expect(slots(screen)).toEqual([0, 1]);
        expect(next.staggered).toBe(false);
      });

      describe("when the next screen's first line gets the minimum lead but not its count-in mark", () => {
        // One mark takes a second, more than the 0.6 s between the two screens.
        const layOutMarks = (countInMode: CountInMode) =>
          layOutRows(
            [
              { text: "one\n", start: 1, end: 2 },
              { text: "two\n\n", start: 2, end: 3 },
              ...twoRowsNext(6.6),
            ],
            0.5,
            { ...options, countInMode, dynamicCountIns: true, countInThreshold: 3 },
          );

        it("lowers the line that stays, so that the next screen's first line gets its mark", () => {
          const [, , screen, next] = layOutMarks("line");
          expect(slots(screen)).toEqual([0, 2]);
          expect(next.lines[0].segments[0].countIn).toBe(true);
        });

        it("leaves the screen alone when count-ins are off", () => {
          const [, , screen, next] = layOutMarks("none");
          expect(slots(screen)).toEqual([0, 1]);
          expect(next.staggered).toBe(false);
        });
      });
    });
  });

  describe("when the next screen's first line needs lead and no slot above it is free", () => {
    const options: KaraokeOptions = { ...DEFAULT_OPTIONS, font: { name: "Half", size: 20 } };
    const lineHeight = options.font.size * options.lineSpacing;
    const bounds = (screen: LyricsScreen, i: number, boundsOptions: KaraokeOptions = options) =>
      screen.getLineBounds(i, boundsOptions);
    const layOut = (
      segments: TimedSegment[],
      minLead: number,
      layoutOptions: KaraokeOptions = options,
    ) => {
      const screens = denormalizeTimestamps(
        [emptyTitleScreen(), ...compileLyricTimings(segments)],
        20,
      );
      wrapScreens(screens, layoutOptions, [], HALF_FONTS);
      return displayQuickLinesEarly(screens, layoutOptions, minLead);
    };

    describe("after a screen of one line", () => {
      const [, first, second, third] = layOut(
        [
          { text: "one\n\n", start: 1, end: 4 },
          { text: "two\n\n", start: 4.5, end: 6 },
          { text: "three", start: 6.5, end: 8 },
        ],
        2,
      );

      it("shows the next screen below the line being sung, the minimum lead before its singing", () => {
        expect(second.slotOf(0)).toBe(1);
        expect(second.lines[0].customDisplayStartTime).toBe(2.5);
        expect(bounds(second, 0).top).toBeGreaterThanOrEqual(bounds(first, 0).bottom);
      });

      it("gives the screen being sung a slot below its line, and keeps its line until it ends", () => {
        expect(first.slots).toBe(2);
        expect(bounds(second, 0).top).toBe(first.getLineY(1, options));
        expect(first.lines[0].customDisplayEndTime).toBeUndefined();
      });

      it("shows the screen after that in the slot above, once the line there has left", () => {
        expect(third.lines[0].customDisplayStartTime).toBe(4.5);
        expect(bounds(third, 0).top).toBe(bounds(first, 0).top);
      });
    });

    describe("after a staggered screen of one line", () => {
      const [, first, second, third] = layOut(
        [
          { text: "zero\n", start: 1, end: 2 },
          { text: "one\n\n", start: 2, end: 4 },
          { text: "two\n\n", start: 4.5, end: 6 },
          { text: "three\n", start: 6.5, end: 7 },
          { text: "four", start: 7, end: 8 },
        ],
        2,
      );

      it("lays the staggered screen out on its own slots, clear of the line that stays", () => {
        expect(second.staggered).toBe(true);
        expect(second.slots).toBe(3);
        expect(second.positionAsSlotCount).toBeUndefined();
        expect(bounds(second, 0).bottom).toBeLessThanOrEqual(bounds(first, 1).top);
      });

      it("shows every line of the next screen below the line being sung at once", () => {
        expect([third.slotOf(0), third.slotOf(1)]).toEqual([1, 2]);
        expect(third.lines.map((line) => line.customDisplayStartTime)).toEqual([4.5, 4.5]);
        expect(bounds(third, 0).top).toBe(second.getLineY(1, options));
      });
    });

    describe("after a screen ended by spacers", () => {
      const [, first, second, third] = layOut(
        [
          { text: "one\n\n", start: 1, end: 4, spacersAfter: 2 },
          { text: "two\n\n", start: 4.5, end: 6 },
          { text: "three", start: 6.5, end: 8 },
        ],
        2,
      );

      it("shows the next screen in a slot the spacers leave free, on the screen's layout", () => {
        expect(first.slots).toBe(3);
        expect([second.slotOf(0), second.positionAsSlotCount]).toEqual([1, 3]);
      });

      it("shows the screen after that in the slot above, once the line there has left", () => {
        expect(third.lines[0].customDisplayStartTime).toBe(4.5);
        expect(bounds(third, 0).top).toBe(bounds(first, 0).top);
      });
    });

    it("lays the next screen out past the last slot when one more slot would move a line shown early onto the line above", () => {
      const [, , second, third] = layOut(
        [
          { text: "one\n\n", start: 1, end: 4 },
          { text: "two\n\n", start: 4.5, end: 6 },
          { text: "three", start: 6.5, end: 8, spacersBefore: 1 },
        ],
        2,
      );
      expect(second.slots).toBe(2);
      expect(third.slotOf(0)).toBe(2);
      expect(bounds(third, 0).top).toBe(bounds(second, 0).top + lineHeight);
      expect(third.lines[0].customDisplayStartTime).toBe(4.5);
    });

    it("keeps both screens' own layouts when spacers show the next screen's first line below the line being sung", () => {
      const screens = layOut(
        [
          { text: "one\n\n", start: 1, end: 4 },
          { text: "two", start: 4.5, end: 6, spacersBefore: 3 },
        ],
        2,
      );
      placeStaggeredScreens(screens, options);
      const [, first, second] = screens;
      expect(first.slots).toBe(1);
      expect([second.slotOf(0), second.positionAsSlotCount]).toEqual([3, undefined]);
      expect(second.lines[0].customDisplayStartTime).toBe(2.5);
      expect(bounds(second, 0).top).toBeGreaterThanOrEqual(first.getLineY(1, options));
    });

    it("gives the screen being sung no slot for the spacers after the next screen's last line", () => {
      const [, first, second] = layOut(
        [
          { text: "one\n\n", start: 1, end: 4 },
          { text: "two\n\n", start: 4.5, end: 6, spacersAfter: 2 },
          { text: "three", start: 6.5, end: 8 },
        ],
        2,
      );
      expect(first.slots).toBe(2);
      expect(second.slotOf(0)).toBe(1);
      expect(second.slotCount).toBe(4);
    });

    it("shows the next screen's first line early in its own slot when the screen doesn't fit below", () => {
      // Rows 120 apart leave room for three slots, but not four.
      const tall: KaraokeOptions = { ...options, lineSpacing: 6 };
      const words = Array(24).fill("word").join(" ");
      const [, first, second] = layOut(
        [
          { text: words + "\n\n", start: 1, end: 4 },
          { text: "two", start: 4.5, end: 6 },
        ],
        2,
        tall,
      );
      expect(first.lines[0].rowCount).toBe(3);
      expect(first.slots).toBe(3);
      expect(second.slotOf(0)).toBe(0);
      expect(second.earlyBelow).toBe(false);
      expect(second.lines[0].customDisplayStartTime).toBe(2.5);
    });

    describe("after a pause of more than two seconds", () => {
      const pause = (displayStart?: number) =>
        layOut(
          [
            { text: "one\n\n", start: 1, end: 4 },
            { text: "two", start: 6.5, end: 7, displayStart },
          ],
          3,
        );

      it("shows the next screen when it starts, whatever the minimum lead", () => {
        const [, , second] = pause();
        expect(second.slotOf(0)).toBe(0);
        expect(second.lines[0].customDisplayStartTime).toBeUndefined();
      });

      it("shows the next screen below the line being sung from a stored display start before the screen starts", () => {
        const [, , second] = pause(3);
        expect(second.slotOf(0)).toBe(1);
        expect(second.lines[0].customDisplayStartTime).toBe(3);
      });
    });
  });
});
