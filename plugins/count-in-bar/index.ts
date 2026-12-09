import { defineEffect, Instances, Layout, number, rowKey, Scene } from "@/lib/effects";
import barFragment from "./bar.frag?raw";
import barVertex from "./bar.vert?raw";

// A line gets no bar when the bar would be shown for less than this, in seconds.
const MIN_SHOWN = 0.5;

// The bar's width, and its distance from the line when it arrives,
// as shares of the height of the voice's usual ink.
const WIDTH = 0.15;
const GAP = 0.15;

// Lengths are in script units, and times in seconds.
export interface Bar {
  // The x of the bar's right edge when it appears and when it reaches the line.
  fromX: number;
  toX: number;
  appears: number;
  arrives: number;
  // The y of the bar's middle.
  y: number;
  width: number;
  height: number;
  // The primary color of the line, in "#rrggbb" form.
  color: string;
}

export interface BarSettings {
  // The speed is in script units per second.
  speed: number;
  // The count-in gap is in seconds.
  countInGap: number;
  // The bar's height, and the distance from the middle of the ink down to the bar's middle,
  // as shares of the height of the voice's usual ink. A negative offset moves the bar up.
  height: number;
  offset: number;
}

/**
 * Get the middle value of a list of numbers.
 */
function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

/**
 * Get the usual top and bottom of each voice's ink, measured from the top of its row.
 * Unlike the ink of a single row, the usual ink doesn't depend on the row's letters.
 */
function voiceInks(scene: Scene, layout: Layout): Map<number, { top: number; bottom: number }> {
  const rows = new Map<string, { voice: number; top: number; bottom: number }>();
  scene.syllables.forEach((syllable, index) => {
    const box = layout.boxes[index];
    if (!box || syllable.kind !== "sung") {
      return;
    }
    const rowTop = scene.lines[syllable.line].rows[syllable.row].top;
    const key = rowKey(syllable);
    const ink = rows.get(key);
    rows.set(key, {
      voice: syllable.voice,
      top: Math.min(ink?.top ?? Infinity, box.y0 - rowTop),
      bottom: Math.max(ink?.bottom ?? -Infinity, box.y1 - rowTop),
    });
  });
  const voices = new Map<number, { top: number[]; bottom: number[] }>();
  for (const { voice, top, bottom } of rows.values()) {
    const inks = voices.get(voice) ?? { top: [], bottom: [] };
    inks.top.push(top);
    inks.bottom.push(bottom);
    voices.set(voice, inks);
  }
  return new Map(
    [...voices].map(([voice, { top, bottom }]) => [
      voice,
      { top: median(top), bottom: median(bottom) },
    ]),
  );
}

/**
 * Get the bars of the lines. Each bar reaches its line's first sung syllable as the syllable starts.
 * A line gets a bar only when the syllable starts more than `countInGap` after the voice last sang,
 * or after the video starts.
 * A bar appears at the left edge of the canvas and moves at `speed`.
 * A bar appears later, and further right, when the voice is still singing.
 * A bar also waits for its line to be shown, but only until `MIN_SHOWN` before the syllable starts.
 */
export function bars(
  scene: Scene,
  layout: Layout,
  { speed, countInGap, height, offset }: BarSettings,
): Bar[] {
  const inks = voiceInks(scene, layout);
  const firstSung = new Map<number, number>();
  scene.syllables.forEach(({ kind, line }, index) => {
    if (layout.boxes[index] && kind === "sung" && !firstSung.has(line)) {
      firstSung.set(line, index);
    }
  });
  return [...firstSung.values()].flatMap((index) => {
    const { voice, line, row, start: arrives } = scene.syllables[index];
    const { shownFrom, shownUntil, rows, colors } = scene.lines[line];
    if (arrives < shownFrom || arrives >= shownUntil) {
      return [];
    }
    const voiceEnd = Math.max(
      0,
      ...scene.syllables
        .filter((other) => other.kind === "sung" && other.voice === voice && other.start < arrives)
        .map(({ end }) => end),
    );
    if (arrives - voiceEnd <= countInGap) {
      return [];
    }
    const ink = inks.get(voice)!;
    const inkHeight = ink.bottom - ink.top;
    const width = WIDTH * inkHeight;
    const toX = layout.boxes[index]!.x0 - GAP * inkHeight;
    const shownFor = Math.min(
      arrives - voiceEnd,
      Math.max(arrives - shownFrom, MIN_SHOWN),
      (toX - width) / speed,
    );
    if (shownFor < MIN_SHOWN) {
      return [];
    }
    const appears = arrives - shownFor;
    const fromX = toX - speed * shownFor;
    const y = rows[row].top + (ink.top + ink.bottom) / 2 + offset * inkHeight;
    return [
      {
        fromX,
        toX,
        appears,
        arrives,
        y,
        width,
        height: height * inkHeight,
        color: colors.primary,
      },
    ];
  });
}

/**
 * Get the overlay shader's instances, one for each bar.
 */
function barInstances(list: Bar[]): Instances {
  return {
    count: list.length,
    attributes: {
      a_path: {
        size: 4,
        data: list.flatMap((bar) => [bar.fromX, bar.toX, bar.appears, bar.arrives]),
      },
      a_bar: { size: 3, data: list.flatMap((bar) => [bar.y, bar.width, bar.height]) },
      a_color: { size: 3, data: list.flatMap((bar) => rgb(bar.color)) },
    },
  };
}

/**
 * Convert a "#rrggbb" color to its red, green and blue, from 0 to 1.
 */
function rgb(hex: string): number[] {
  return [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255);
}

export default defineEffect({
  id: "count-in-bar",
  version: "1.0.0",
  name: "Count-In Bar",
  description:
    "After a gap in the singing, a bar slides in from the left edge of the screen and reaches the next line as the line's first syllable is sung. It has the line's primary color.",
  options: {
    countInGap: number({
      label: "Count-In Gap",
      help: "Add a bar when a line starts more than this many seconds after the line's voice last sang. The count-in marks use a separate Count-In Gap setting.",
      min: 0.5,
      max: 10,
      step: 0.1,
      default: 3,
    }),
    speed: number({
      label: "Speed",
      help: "The share of the screen's width that the bar crosses in a second, in percent.",
      min: 5,
      max: 100,
      step: 5,
      default: 25,
    }),
    trail: number({
      label: "Trail",
      help: "The share of the screen's width that the trail behind the bar covers, in percent. At 0, the bar has no trail.",
      min: 0,
      max: 50,
      step: 5,
      default: 10,
    }),
    height: number({
      label: "Height",
      help: "The bar's height, as a share of the usual height of the letters, in percent.",
      min: 10,
      max: 200,
      step: 5,
      default: 100,
    }),
    offset: number({
      label: "Vertical Offset",
      help: "How far the bar's middle is below the middle of the letters, as a share of the letters' usual height, in percent. A negative offset moves the bar up.",
      min: -100,
      max: 100,
      step: 5,
      default: 0,
    }),
  },
  shaders: { overlay: { vertex: barVertex, fragment: barFragment } },
  prepare: ({ scene, layout, options }) => {
    const speed = (options.speed / 100) * scene.canvas.width;
    return {
      bars: barInstances(
        bars(scene, layout, {
          speed,
          countInGap: options.countInGap,
          height: options.height / 100,
          offset: options.offset / 100,
        }),
      ),
      trail: ((options.trail / 100) * scene.canvas.width) / speed,
    };
  },
  instances: ({ bars }) => bars,
  frame: (_, { trail }) => ({ uniforms: { trail } }),
});
