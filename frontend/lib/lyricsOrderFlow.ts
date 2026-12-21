// Showing the lines of every voice together, in the order of the lyrics.

import { sumBy } from "lodash-es";
import { splitLines } from "./timedSegments";
import type { LineOrder } from "./timingsLyrics";
import {
  LyricsScreen,
  setScreenStartTimes,
  type LineVoice,
  type LyricsLine,
  type Timestamp,
  type VoiceTrack,
} from "./timing";

// A line of the lyrics on a shared page, with the slots that its spacers take above and below it.
interface FlowLine {
  // Unset when no syllable of the line is timed. Its spacers still take their slots.
  line?: LyricsLine;
  before: number;
  after: number;
}

interface FlowPage {
  lines: FlowLine[];
  start: Timestamp;
  end: Timestamp;
}

// The rows of a larger or smaller font take a multiple of 1/1024 of a slot,
// so that sums of slots are exact in floating point.
const SLOT_STEPS = 1024;

/**
 * Get the `LineVoice` of each track.
 */
export function lineVoices(tracks: VoiceTrack[]): LineVoice[] {
  return tracks.map(({ options }, index) => ({ index, options }));
}

/**
 * Create the pages that the voices share, with the lines in the given order.
 * `screensByVoice` holds each voice's own screens, whose lines move to the shared pages.
 * A blank row of the lyrics ends a page for every voice, and pages sung at the same time are merged.
 * A slot is as tall as a row of the first voice,
 * and a row of another voice takes slots in proportion to that voice's font size.
 */
export function createSharedPages(
  screensByVoice: LyricsScreen[][],
  tracks: VoiceTrack[],
  voices: LineVoice[],
  order: LineOrder,
): LyricsScreen[] {
  const slotSize = voices[0].options.font.size;
  const linesByVoice = new Map(
    tracks.map((track, i) => [
      track.voice,
      flowLines(track, screensByVoice[i], voices[i], slotSize),
    ]),
  );
  const pages = mergeSungTogether(
    orderLines(linesByVoice, order).flatMap((lines, lyricsPage) => {
      const timed = lines.flatMap(({ line }) => line ?? []);
      timed.forEach((line) => (line.lyricsPage = lyricsPage));
      return timed.length === 0
        ? []
        : {
            lines,
            start: Math.min(...timed.map(({ singTimestamp }) => singTimestamp)),
            end: Math.max(...timed.map(({ endTimestamp }) => endTimestamp)),
          };
    }),
  );
  const screens = setScreenStartTimes(pages.map((page) => layOutPage(page, slotSize)));
  if (screens.length > 0) {
    screens[0].audioDelay = Math.max(...screensByVoice.map(audioDelayOf));
  }
  return screens;
}

/**
 * Get the voice's lines in the order of its segments, with the slots of their spacers.
 * The spacers after a line only count at the end of a page of its voice.
 */
function flowLines(
  { segments }: VoiceTrack,
  screens: LyricsScreen[],
  voice: LineVoice,
  slotSize: number,
): FlowLine[] {
  // The slots of a row are rounded up, so that a row never takes less room than its font needs.
  const rowSlots = Math.ceil((voice.options.font.size / slotSize) * SLOT_STEPS) / SLOT_STEPS;
  const timed = new Map(
    screens.flatMap(({ lines }) => lines.map((line) => [line.headIndex, line] as const)),
  );
  let headIndex = 0;
  const lines = splitLines(segments);
  return lines.map((lineSegments, i) => {
    const line = timed.get(headIndex);
    headIndex += lineSegments.length;
    if (line) {
      line.voice = voice;
      line.rowSlots = rowSlots;
    }
    const [head] = lineSegments;
    const endsPage = i === lines.length - 1 || lineSegments.at(-1)!.text.endsWith("\n\n");
    return {
      line,
      before: (head.spacersBefore ?? 0) * rowSlots,
      after: endsPage ? (head.spacersAfter ?? 0) * rowSlots : 0,
    };
  });
}

/**
 * Put the lines of every voice in the given order, cut into pages at the blank rows of the lyrics.
 * A line that the order doesn't name goes right after the line before it in its voice.
 */
function orderLines(linesByVoice: Map<string, FlowLine[]>, order: LineOrder): FlowLine[][] {
  const named = new Map<string, number>();
  for (const item of order) {
    if (item !== "page") {
      named.set(item.voice, item.line + 1);
    }
  }
  const pages: FlowLine[][] = [[]];
  for (const item of order) {
    if (item === "page") {
      pages.push([]);
      continue;
    }
    const lines = linesByVoice.get(item.voice) ?? [];
    const isLastNamed = item.line + 1 === named.get(item.voice);
    pages.at(-1)!.push(...lines.slice(item.line, isLastNamed ? undefined : item.line + 1));
  }
  for (const [voice, lines] of linesByVoice) {
    if (!named.has(voice)) {
      pages.push(lines);
    }
  }
  return pages;
}

/**
 * Merge each page into the previous page
 * when the page starts before the previous page has been sung.
 * A merged page can in turn start before its previous page has been sung.
 */
function mergeSungTogether(pages: FlowPage[]): FlowPage[] {
  const merged: FlowPage[] = [];
  for (let page of pages) {
    while (merged.length > 0 && page.start < merged.at(-1)!.end) {
      const before = merged.pop()!;
      page = {
        lines: [...before.lines, ...page.lines],
        start: Math.min(before.start, page.start),
        end: Math.max(before.end, page.end),
      };
    }
    merged.push(page);
  }
  return merged;
}

/**
 * Create the page's screen, with each line in its slot.
 */
function layOutPage({ lines, end }: FlowPage, slotSize: number): LyricsScreen {
  const screen = new LyricsScreen();
  let slot = 0;
  for (const { line, before, after } of lines) {
    slot += before;
    if (line) {
      line.slot = slot;
      slot += line.rowSlots;
      screen.lines.push(line);
    }
    slot += after;
  }
  screen.slotCount = slot;
  screen.shared = { end, slotSize };
  return screen;
}

/**
 * Split the pages that the voices share into the screens of each voice, in the order of `voices`.
 * A voice gets a screen for each page with a line of its own,
 * with the times and the slots of the page.
 * The screens hold the same lines as the pages, so a change to a line shows in both.
 * The title and instrumental screens go to the first voice.
 * The first screen of each voice holds the whole delay of the song.
 */
export function splitByVoice(pages: LyricsScreen[], voices: LineVoice[]): LyricsScreen[][] {
  const audioDelay = audioDelayOf(pages);
  return voices.map((voice) => {
    const screens = pages.flatMap((page) => {
      const isLyrics = page.kind === "lyrics";
      const lines = isLyrics ? page.lines.filter((line) => line.voice === voice) : page.lines;
      if (isLyrics ? lines.length === 0 : voice.index > 0) {
        return [];
      }
      const screen = Object.assign(new LyricsScreen(), page, { lines, audioDelay: 0 });
      // `wrapsAroundFrom` and `ownLayout` index the lines of the whole page, not the voice's lines.
      screen.wrapsAroundFrom = undefined;
      screen.ownLayout = undefined;
      return [screen];
    });
    if (screens.length > 0) {
      screens[0].audioDelay = audioDelay;
    }
    return screens;
  });
}

function audioDelayOf(screens: LyricsScreen[]): Timestamp {
  return sumBy(screens, ({ audioDelay }) => audioDelay);
}
