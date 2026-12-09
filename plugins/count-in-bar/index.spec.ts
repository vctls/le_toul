import { describe, expect, it } from "vitest";
import { Box, Layout, resolveOptions, Scene, SceneLine, SceneSyllable } from "@/lib/effects";
import effect, { BarSettings, bars } from "./index";

// 25% of the canvas's width in a second.
const SPEED = 128;
const SETTINGS: BarSettings = { speed: SPEED, countInGap: 0, height: 1, offset: 0 };

const box = (x0: number, y0 = 100, y1 = 120): Box => ({ x0, y0, x1: x0 + 30, y1 });

/**
 * Create a scene whose lines each have one row, with its top at 95.
 */
function scene(
  lines: Partial<SceneLine>[],
  syllables: [Partial<SceneSyllable>, Box | null][],
): [Scene, Layout] {
  return [
    {
      canvas: { width: 512, height: 288 },
      lines: lines.map((line) => ({
        voice: 0,
        shownFrom: 0,
        shownUntil: 30,
        rows: [{ top: 95, syllables: [] }],
        colors: { primary: "#ff0080", secondary: "#ffffff" },
        ...line,
      })),
      syllables: syllables.map(([syllable]) => ({
        kind: "sung",
        voice: 0,
        line: 0,
        row: 0,
        start: 5,
        end: 6,
        ...syllable,
      })),
    } as unknown as Scene,
    { boxes: syllables.map(([, ink]) => ink) },
  ];
}

describe("bars", () => {
  it("cross from the left edge at the speed and reach the first sung syllable as it starts", () => {
    const [s, layout] = scene(
      [{}],
      [
        [{ kind: "countIn", start: 4 }, box(100)],
        [{}, box(200)],
      ],
    );

    expect(bars(s, layout, SETTINGS)).toEqual([
      {
        fromX: 3,
        toX: 197,
        appears: 5 - 194 / SPEED,
        arrives: 5,
        y: 110,
        width: 3,
        height: 20,
        color: "#ff0080",
      },
    ]);
  });

  it("appear further along when the voice is still singing or the line isn't shown yet", () => {
    const singing = scene(
      [{}, { voice: 1 }, {}],
      [
        [{ start: 3.5, end: 4.2 }, box(200)],
        [{ voice: 1, line: 1, start: 4.5, end: 4.9 }, box(200)],
        [{ line: 2, start: 5 }, box(200)],
      ],
    );
    const hidden = scene([{ shownFrom: 4.2 }], [[{}, box(200)]]);

    for (const [s, layout] of [singing, hidden]) {
      expect(bars(s, layout, SETTINGS).at(-1)).toMatchObject({
        fromX: expect.closeTo(197 - SPEED * 0.8),
        appears: 4.2,
        arrives: 5,
      });
    }
  });

  it("wait for their line to be shown only until half a second before the line's first sung syllable", () => {
    expect(bars(...scene([{ shownFrom: 4.6 }], [[{}, box(200)]]), SETTINGS)).toMatchObject([
      { fromX: expect.closeTo(197 - SPEED * 0.5), appears: 4.5, arrives: 5 },
    ]);
  });

  it("are left out when they would be shown for less than half a second", () => {
    const singing = scene(
      [{}, {}],
      [
        [{ start: 4, end: 4.6 }, box(200)],
        [{ line: 1 }, box(200)],
      ],
    );

    expect(bars(...singing, SETTINGS).map(({ arrives }) => arrives)).toEqual([4]);
    expect(bars(...scene([{}], [[{}, box(40)]]), SETTINGS)).toEqual([]);
  });

  it("are left out when the line starts no more than the count-in gap after the voice last sang or the video started", () => {
    const [s, layout] = scene(
      [{}, {}, {}],
      [
        [{ start: 1, end: 2 }, box(200)],
        [{ line: 1, start: 5, end: 6 }, box(200)],
        [{ line: 2, start: 9.5 }, box(200)],
      ],
    );

    expect(bars(s, layout, { ...SETTINGS, countInGap: 3 }).map(({ arrives }) => arrives)).toEqual([
      9.5,
    ]);
  });

  it("have the height of the voice's usual row", () => {
    const [s, layout] = scene(
      [{}, {}, {}],
      [
        [{ start: 2, end: 2.5 }, box(200, 100, 120)],
        [{ line: 1, start: 5, end: 5.5 }, box(200, 98, 126)],
        [{ line: 2, start: 8 }, box(200, 102, 118)],
      ],
    );

    expect(bars(s, layout, SETTINGS).map(({ y, height }) => [y, height])).toEqual([
      [110, 20],
      [110, 20],
      [110, 20],
    ]);
  });

  it("get their height and vertical offset as shares of the height of the voice's usual row", () => {
    const [s, layout] = scene([{}], [[{}, box(200)]]);

    expect(bars(s, layout, { ...SETTINGS, height: 0.5, offset: -0.25 })).toMatchObject([
      { toX: 197, y: 105, width: 3, height: 10 },
    ]);
  });
});

describe("the effect", () => {
  it("passes the bars to its shader as instances in their line's primary color, and the trail as a uniform", () => {
    const [s, layout] = scene([{}], [[{}, box(200)]]);
    const options = { ...resolveOptions(effect.options), speed: 25, trail: 10 };
    const prepared = effect.prepare({ scene: s, layout, options, features: {} });

    expect(effect.instances!(prepared)).toMatchObject({
      count: 1,
      attributes: {
        a_path: { size: 4 },
        a_bar: { size: 3 },
        a_color: { size: 3, data: [1, 0, 128 / 255] },
      },
    });
    // The bar covers 10% of the width in 0.4 s, at 25% of the width per second.
    expect(effect.frame(5, prepared).uniforms).toEqual({ trail: 0.4 });
  });
});
