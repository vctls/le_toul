// A short song of two screens, for tests.

import { LYRIC_MARKERS } from "@/constants";
import type { LyricEvent } from "./timing";

export const testLyrics = "Be bop_a lu bop\nShe's my ba/by\n\nAnd_here's_screen_two";
export const testEvents: LyricEvent[] = [
  [1.0, LYRIC_MARKERS.SEGMENT_START],
  [2.0, LYRIC_MARKERS.SEGMENT_END],
  [3.0, LYRIC_MARKERS.SEGMENT_START],
  [4.0, LYRIC_MARKERS.SEGMENT_START],
  [5.0, LYRIC_MARKERS.SEGMENT_START],
  [6.0, LYRIC_MARKERS.SEGMENT_START],
  [7.0, LYRIC_MARKERS.SEGMENT_START],
  [8.0, LYRIC_MARKERS.SEGMENT_START],
  [9.0, LYRIC_MARKERS.SEGMENT_START],
];

export const shortIntroTestEvents = testEvents;
