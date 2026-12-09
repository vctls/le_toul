import { boxUnion, defineEffect, Layout, number, Scene } from "@/lib/effects";
import brushShader from "./brush.frag?raw";

// The rows' height when no row draws anything, as a share of the canvas's height.
const DEFAULT_HEIGHT = 0.12;

// The width of a bristle at a Bristle Width of 1, as a share of the rows' height.
const BRISTLE = 0.02;

/**
 * Get the median of some numbers, or 0 when there are none.
 */
function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length === 0 ? 0 : sorted[Math.floor(sorted.length / 2)];
}

/**
 * Get the median height of the rows' ink, in script units.
 */
export function letterHeight(scene: Scene, layout: Layout): number {
  const heights = scene.lines
    .flatMap((line) => line.rows)
    .map((row) => row.syllables.flatMap((syllable) => layout.boxes[syllable] ?? []))
    .filter((boxes) => boxes.length > 0)
    .map((boxes) => {
      const { y0, y1 } = boxUnion(boxes);
      return y1 - y0;
    });
  return heights.length === 0 ? DEFAULT_HEIGHT * scene.canvas.height : median(heights);
}

export default defineEffect({
  id: "dry-brush",
  version: "1.0.0",
  name: "Dry Brush",
  description:
    "The lyrics look painted with a dry brush: ragged edges, bristles past the ends of the strokes, and gaps where the paint ran out.",
  options: {
    raggedness: number({
      label: "Raggedness",
      help: "How far the bristles fray at the edges and run past the ends of the strokes.",
      min: 0,
      max: 1,
      step: 0.05,
      default: 0.25,
    }),
    dryness: number({
      label: "Dryness",
      help: "How many gaps the brush leaves along the strokes as it runs dry.",
      min: 0,
      max: 1,
      step: 0.05,
      default: 0.65,
    }),
    bristleWidth: number({
      label: "Bristle Width",
      help: "The width of the streaks. It is relative to the size of the letters.",
      min: 0.5,
      max: 3,
      step: 0.1,
      default: 2,
    }),
  },
  shaders: { text: brushShader },
  prepare: ({ scene, layout, options }) => {
    const height = letterHeight(scene, layout);
    return {
      uniforms: {
        height,
        raggedness: options.raggedness,
        dryness: options.dryness,
        bristle: BRISTLE * height * options.bristleWidth,
        // The shader takes a single outline and shadow, so every line gets the median of the lines.
        outline: median(scene.lines.map(({ outline }) => outline)),
        shadow: [
          median(scene.lines.map(({ shadow }) => shadow.x)),
          median(scene.lines.map(({ shadow }) => shadow.y)),
        ],
      },
    };
  },
  frame: (_, { uniforms }) => ({ uniforms }),
});
