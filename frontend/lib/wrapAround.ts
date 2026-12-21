// Wrapping the lines of a page taller than the canvas around to the top of the page.

import { range, sortedUniq } from "lodash-es";
import { SUBTITLE_CANVAS } from "@/constants";
import { BASELINE, CAPITALS_TOP, LyricsScreen, type KaraokeOptions, type Timestamp } from "./timing";

/**
 * Wrap the lines of each lyrics page that would draw a line off the canvas around to its top.
 * A line fits when the tops of the capitals and the baselines of its rows lie on the canvas.
 * Accents and descenders may lie outside.
 * The page keeps the slots that fit on the canvas, and its block is laid out on them.
 * A page with a line taller than the slots that fit keeps its layout.
 */
export function wrapLongPagesAround(
  screens: LyricsScreen[],
  options: KaraokeOptions,
  minLead: Timestamp,
): void {
  for (const screen of screens.filter(({ kind }) => kind === "lyrics")) {
    const fits = screen.lines.every(({ rowSlots }, i) =>
      rowsFit(screen, screen.rowSlotsOf(i), rowSlots, options),
    );
    if (fits) {
      continue;
    }
    const kept = keptSlots(screen, options);
    if (screen.lines.every(({ slots }) => slots <= kept)) {
      wrapAround(screen, kept, options, minLead);
    }
  }
}

/**
 * Check whether rows drawn in the given slots of `screen` keep the tops of their capitals and their
 * baselines on the canvas. Each row takes `rowSlots` slots.
 */
function rowsFit(
  screen: LyricsScreen,
  slots: number[],
  rowSlots: number,
  options: KaraokeOptions,
): boolean {
  const size = screen.slotSize(options) * rowSlots;
  return slots.every((slot) => {
    const top = screen.getLineY(slot, options);
    return top + size * CAPITALS_TOP >= 0 && top + size * BASELINE <= SUBTITLE_CANVAS.height;
  });
}

/**
 * Get the largest number of slots, fewer than the screen has,
 * whose rows all fit when the block is laid out on those slots alone.
 * A line that wraps around may take any slot,
 * so the first and the last slot are checked with the rows of the smallest font on the screen,
 * whose letters come closest to the edges of the block.
 */
function keptSlots(screen: LyricsScreen, options: KaraokeOptions): number {
  const lowest = Math.min(...screen.lines.map(({ rowSlots }) => rowSlots));
  const fits = (slots: number) => {
    const block = new LyricsScreen();
    block.slotCount = slots;
    block.shared = screen.shared;
    return rowsFit(block, [0, slots - lowest], lowest, options);
  };
  return rowEnds(screen).findLast((end) => end < screen.slots && fits(end)) ?? 0;
}

/**
 * Get the slot after each row and each spacer of the screen, from top to bottom.
 * A spacer is as tall as a row of the line below it, or of the last line when no line is below it.
 */
function rowEnds(screen: LyricsScreen): number[] {
  const { lines, slots } = screen;
  const ends: number[] = [];
  lines.forEach(({ rowSlots }, i) => {
    const previousEnd = i > 0 ? screen.endSlotOf(i - 1) : 0;
    const spacers = range(screen.slotOf(i), previousEnd, -rowSlots).reverse();
    ends.push(...spacers, ...screen.rowSlotsOf(i).map((slot) => slot + rowSlots));
  });
  const last = lines.length - 1;
  const { rowSlots } = lines[last];
  ends.push(...range(screen.endSlotOf(last) + rowSlots, slots + rowSlots, rowSlots));
  return sortedUniq(ends);
}

/**
 * Lay the page out on `kept` slots, from `offset` slots down,
 * and wrap the lines past the last slot around to the top.
 * Each line that wraps around goes below the line that wrapped around before it,
 * with the spacers between them, or back to the first slot when it doesn't fit there.
 * A page laid out this way before is laid out again from its own slots.
 * A line that wraps around appears once the line before it is three quarters sung
 * and the lines in its slots, or in the spacers above it, have been sung.
 * Those lines leave as the line appears.
 * At the latest, the line appears `minLead` before its first sung syllable.
 * When the lines in its place are still being sung by then, the line appears over them,
 * and those lines leave once they have been sung.
 */
export function wrapAround(
  screen: LyricsScreen,
  kept: number,
  options: KaraokeOptions,
  minLead: Timestamp,
  offset = 0,
): void {
  layOutOwnSlots(screen, options);
  const { lines } = screen;
  screen.ownLayout = { slotCount: screen.slotCount, slots: lines.map((_, i) => screen.slotOf(i)) };
  screen.slotCount = kept;
  let first: number | undefined;
  // The slot after the line that wrapped around before,
  // and the slot after the previous line's own slots.
  let wrappedEnd = 0;
  let previousEnd = 0;
  for (const [i, line] of lines.entries()) {
    const own = screen.slotOf(i);
    const spacers = own - previousEnd;
    previousEnd = own + line.slots;
    if (first === undefined && own + offset + line.slots <= kept) {
      line.slot = own + offset;
      continue;
    }
    let slot = first === undefined ? 0 : wrappedEnd + spacers;
    first ??= i;
    if (slot + line.slots > kept) {
      slot = 0;
    }
    line.slot = slot;
    wrappedEnd = slot + line.slots;
  }
  screen.wrapsAroundFrom = first;
  if (first === undefined) {
    return;
  }

  const replaced = new Set<number>();
  for (let i = Math.max(first, 1); i < lines.length; i++) {
    const line = lines[i];
    const inItsPlace = range(i).filter(
      (j) => !replaced.has(j) && screen.takesPlaceOf(i, j, options),
    );
    const before = lines[i - 1];
    const threeQuarters =
      before.singTimestamp + (before.endTimestamp - before.singTimestamp) * 0.75;
    const latest = Math.min(line.timestamp, line.singTimestamp - minLead);
    const slotsEmpty = Math.max(-Infinity, ...inItsPlace.map((j) => lines[j].endTimestamp));
    const shown = Math.min(latest, Math.max(slotsEmpty, threeQuarters));
    line.customDisplayStartTime = shown;
    for (const j of inItsPlace) {
      lines[j].customDisplayEndTime = Math.max(shown, lines[j].endTimestamp);
      replaced.add(j);
    }
  }
}

/**
 * Put a page that wrapped around back on its own slots,
 * and show its lines for as long as the page is shown.
 */
function layOutOwnSlots(screen: LyricsScreen, options: KaraokeOptions): void {
  const { ownLayout } = screen;
  if (ownLayout === undefined) {
    return;
  }
  screen.lines.forEach((line, i) => {
    if (screen.wrapsAround(i)) {
      line.customDisplayStartTime = undefined;
    }
    if (screen.replacedOnPage(i, options)) {
      line.customDisplayEndTime = undefined;
    }
  });
  screen.lines.forEach((line, i) => (line.slot = ownLayout.slots[i]));
  screen.slotCount = ownLayout.slotCount;
  screen.wrapsAroundFrom = undefined;
  screen.ownLayout = undefined;
}
