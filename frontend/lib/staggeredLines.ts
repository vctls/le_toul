// Showing the next page's first lines early, in the slots the lines of the page being sung leave,
// or below the line being sung.

import { minBy, range, sortBy } from "lodash-es";
import {
  countInEarliestStart,
  hasStoredStart,
  mayGetOverlappingCountIn,
  overlappingCountInStart,
} from "./adjustments";
import { sameHeight } from "./screenSlots";
import { linesFit, wrapAround } from "./wrapAround";
import {
  staysInLyricsArea,
  type KaraokeOptions,
  type LyricsLine,
  type LyricsScreen,
  type Timestamp,
} from "./timing";

const SCREEN_QUICK_START_THRESHOLD: Timestamp = 2.0;

/**
 * Show the first lines of a screen early when it starts singing right after the previous screen.
 * An early line appears once the previous screen's first line that stays is three quarters sung,
 * or earlier to appear `minLead` before its own first sung syllable, once its slots are empty.
 * A screen whose first line has to be shown before the screen starts, without a free slot above the
 * previous screen's last line, is shown below that line instead.
 * When it doesn't fit there, or when `refusedBelow` holds the singing start of its first line, its
 * first line is shown early in its own slot, over any line there.
 * After a longer pause in the singing, only a stored display start shows a line early.
 * On a page that several voices share, these rules apply to the line sung first
 * and to every line sung together with it, in place of the page's first line.
 */
export function displayQuickLinesEarly(
  screens: LyricsScreen[],
  displayOptions: KaraokeOptions,
  minLead: Timestamp,
  refusedBelow: Set<Timestamp> = new Set(),
): LyricsScreen[] {
  for (let i = 0; i < screens.length - 1; i++) {
    const screen = screens[i];
    const nextScreen = screens[i + 1];
    if (screen.kind === "title") {
      continue;
    }
    const late = openingLines(nextScreen).flatMap((line): LateLine[] => {
      const wanted = earlyStartWanted(screen, nextScreen, line, displayOptions, minLead);
      return wanted === undefined ? [] : [{ line, wanted }];
    });
    const quick = nextScreen.singStart - screen.singEnd <= SCREEN_QUICK_START_THRESHOLD;
    if (quick && staggerNextScreen(screens, i, displayOptions, minLead, late)) {
      continue;
    }
    const stored = late.some(({ line }) => hasStoredStart(line, displayOptions));
    if (late.length === 0 || !(quick || stored)) {
      continue;
    }
    // The next screen waits until the screen has started, so the lines of the screen before are gone.
    const startOf = ({ line, wanted }: LateLine) =>
      Math.max(screen.startTimestamp ?? 0, Math.min(line.timestamp, wanted));
    if (
      refusedBelow.has(nextScreen.singStart) ||
      !showBelow(screens, i, Math.min(...late.map(startOf)), late, minLead, displayOptions)
    ) {
      late.forEach((entry) => (entry.line.customDisplayStartTime = startOf(entry)));
    }
  }
  return screens;
}

// A line that has to be shown before its screen starts, and the time by which it has to be shown.
interface LateLine {
  line: LyricsLine;
  wanted: Timestamp;
}

/**
 * Get the lines that the screen has to show in time for its start: the first line,
 * or on a page that several voices share,
 * the line sung first and every line that starts before that line has been sung.
 */
function openingLines({ lines, shared }: LyricsScreen): LyricsLine[] {
  if (!shared) {
    return [lines[0]];
  }
  const first = minBy(lines, ({ singTimestamp }) => singTimestamp)!;
  return lines.filter((line) => line === first || line.singTimestamp < first.endTimestamp);
}

/**
 * Show the lines of `screens[i + 1]` whose rows all lie above the line of `screens[i]` that stays,
 * in the slots the leaving lines free and in the slots spacers hold.
 * The lines that start in the first two slots leave early, or fewer, so that a line stays below them.
 * On a page that wraps around, the lines in the first slots when the page ends leave early.
 * Those are the lines that wrapped around last.
 * `late` holds the lines of the next screen that have to be shown before that screen starts.
 * The lines that stay move down to make room for them.
 * The lines of the next screen that wrap around are never shown early.
 * On a page that several voices share, a leaving line can be sung after the line that stays below it.
 * No line is shown early there when the late lines would then lack the time they want.
 * Return whether every late line is shown early, or any line when none is late.
 */
function staggerNextScreen(
  screens: LyricsScreen[],
  i: number,
  displayOptions: KaraokeOptions,
  minLead: Timestamp,
  late: LateLine[],
): boolean {
  const screen = screens[i];
  const nextScreen = screens[i + 1];
  const last = screen.lines.length - 1;
  const shownAtEnd = sortBy(
    range(screen.lines.length).filter((j) => !screen.replacedOnPage(j, displayOptions)),
    (j) => screen.slotOf(j),
  );
  const leaving = shownAtEnd.filter(
    (j) => j !== last && screen.slotOf(j) < Math.min(2, screen.slotOf(last)),
  );
  const lineAfterEarlyRemovals = screen.lines[shownAtEnd[leaving.length]];
  const singStart = lineAfterEarlyRemovals.singTimestamp;
  // An early line waits until the leaving lines have been sung, even above them, since the two
  // screens' slots don't always line up. Slots that only spacers hold are empty once the screen
  // has started.
  const slotsEmpty =
    leaving.length > 0
      ? Math.max(...leaving.map((j) => screen.lines[j].endTimestamp))
      : (screen.startTimestamp ?? 0);
  if (screen.shared && late.some(({ wanted }) => slotsEmpty > Math.max(wanted, singStart))) {
    return false;
  }
  if (leaving.length > 0 && late.length > 0) {
    lowerStayingLines(screens, i, leaving.length, late, displayOptions);
  }
  const leavingSlots = screen.slotOf(shownAtEnd[leaving.length]);
  const earlyDisplayLines = nextScreen.lines.filter(
    (_, j) =>
      !nextScreen.wrapsAround(j) && nextScreen.lettersOf(j, displayOptions).end <= leavingSlots,
  );
  if (
    earlyDisplayLines.length === 0 ||
    late.some(({ line }) => !earlyDisplayLines.includes(line))
  ) {
    return false;
  }
  const singDuration = lineAfterEarlyRemovals.endTimestamp - singStart;
  const earlyDisplayTime = Math.max(slotsEmpty, singStart + singDuration * 0.75);
  // With several voices, a line can wait for its slots to empty past the start of its count-in.
  // The count-in then loses its first marks.
  const displayStarts = earlyDisplayLines.map((line) =>
    Math.min(
      earlyDisplayTime,
      Math.max(slotsEmpty, Math.min(line.timestamp, line.singTimestamp - minLead)),
    ),
  );
  // Remove the leaving lines when the line after them is halfway done singing,
  // or earlier for an early line to appear in their place.
  const earlyRemovalTime = Math.min(singStart + singDuration * 0.5, ...displayStarts);
  leaving.forEach((j) => {
    const line = screen.lines[j];
    line.customDisplayEndTime = Math.max(line.endTimestamp, earlyRemovalTime);
  });

  // TODO what if nextScreen.length == 2 and screen.length == 3?
  nextScreen.earlySlots = leavingSlots;
  placeStaggeredScreen(screens, i + 1, displayOptions);

  earlyDisplayLines.forEach((line, j) => {
    line.customDisplayStartTime = displayStarts[j];
  });
  return true;
}

/**
 * Get the time by which `line`, a line of `next`, has to be shown,
 * when that is before `next` starts.
 * A stored display start sets that time.
 * Otherwise the line needs `minLead`, and time for an overlapping count-in mark
 * that starts once the last line of its voice on `screen` is being sung.
 * Return undefined when `next` starts in time.
 */
function earlyStartWanted(
  screen: LyricsScreen,
  next: LyricsScreen,
  line: LyricsLine,
  options: KaraokeOptions,
  minLead: Timestamp,
): Timestamp | undefined {
  let wanted = line.singTimestamp - minLead;
  if (hasStoredStart(line, options)) {
    wanted = line.storedDisplayStart!;
  } else if (mayGetOverlappingCountIn(line, next.indexInVoice(next.lines.indexOf(line)), options)) {
    const markStart = overlappingCountInStart(line, options);
    const before = screen.lines.findLast(({ voice }) => voice === line.voice);
    if (markStart >= (before?.singTimestamp ?? -Infinity)) {
      wanted = Math.min(wanted, markStart);
    }
  }
  return wanted < (next.startTimestamp ?? 0) ? wanted : undefined;
}

/**
 * Show every line of `screens[i + 1]` from `start`, below the last line of `screens[i]`.
 * The next screen's lines move down past that line, and the next screen is laid out on the
 * screen's slots.
 * A screen that lacks slots for the next screen's lines gets them, which lays it out on its own
 * slots and moves its block. The spacers after the next screen's last line take no slot of the
 * screen.
 * A screen whose early lines would then meet a line the previous screen still shows keeps its
 * slots, and the next screen's last lines lie past its last slot.
 * A screen that lacks slots keeps its block when the next screen's own layout already puts the
 * next screen's first line below the screen's last line. The next screen then keeps its own layout.
 * A page laid out on the slots that fit on the canvas has no slots to gain,
 * so the next screen wraps around below it (see `wrapBelow`).
 * Return false, with nothing changed, when a line would leave the canvas,
 * or when only the next screen wraps around,
 * since the lines of the next screen that wrap around take the next screen's first slots.
 */
function showBelow(
  screens: LyricsScreen[],
  i: number,
  start: Timestamp,
  late: LateLine[],
  minLead: Timestamp,
  options: KaraokeOptions,
): boolean {
  const [screen, next] = screens.slice(i, i + 2);
  if (screen.ownLayout !== undefined) {
    return wrapBelow(screens, i, start, late, minLead, options);
  }
  if (next.wrapsAroundFrom !== undefined) {
    return false;
  }
  const previous = i > 0 ? screens[i - 1] : undefined;
  const last = screen.lines.length - 1;
  const shift = Math.max(0, screen.endSlotOf(last) - next.slotOf(0));
  const linesEnd = next.endSlotOf(next.lines.length - 1) + shift;
  const grows = linesEnd > (screen.positionAsSlotCount ?? screen.slots);
  if (
    grows &&
    next.getLineY(next.slotOf(0), options) >= screen.getLineY(screen.endSlotOf(last), options)
  ) {
    next.earlyBelow = true;
    next.belowInOwnLayout = true;
    next.lines.forEach((line) => (line.customDisplayStartTime = start));
    return true;
  }
  const restoreScreen = saveSlots(screen);
  const restoreNext = saveSlots(next);
  const lineSlots = next.lines.map((_, j) => next.slotOf(j) + shift);
  if (grows) {
    growScreen(previous, screen, linesEnd, options);
  }
  next.lines.forEach((line, j) => (line.slot = lineSlots[j]));
  next.slotCount = next.slots + shift;
  next.earlyBelow = true;
  placeScreenBelow(screens, i + 1);
  if (!linesOnCanvas(next, options)) {
    restoreScreen();
    restoreNext();
    return false;
  }
  next.lines.forEach((line) => (line.customDisplayStartTime = start));
  return true;
}

/**
 * Show the lines of `screens[i + 1]` below the last line of `screens[i]`,
 * a page laid out on the slots that fit on the canvas,
 * and wrap the lines past the page's last slot around to the top.
 * The next screen's late lines are shown from `start`.
 * Each other line of the next screen that doesn't wrap around is shown from `start` too,
 * or later once the lines of the page at its height have been sung,
 * but `minLead` before its first sung syllable at the latest.
 * The lines of the page at the height of a line of the next screen leave as that line appears,
 * or once they have been sung.
 * Return false, with nothing changed, when a late line doesn't fit below the last line,
 * or when one of the next screen's lines is taller than the page's slots.
 */
function wrapBelow(
  screens: LyricsScreen[],
  i: number,
  start: Timestamp,
  late: LateLine[],
  minLead: Timestamp,
  options: KaraokeOptions,
): boolean {
  const [screen, next] = screens.slice(i, i + 2);
  const kept = screen.slots;
  const isLate = (line: LyricsLine) => late.some((entry) => entry.line === line);
  const ownSlots = next.ownLayout?.slots ?? next.lines.map((_, j) => next.slotOf(j));
  const shift = Math.max(0, screen.endSlotOf(screen.lines.length - 1) - ownSlots[0]);
  const fits = (line: LyricsLine, j: number) =>
    line.slots <= kept && (!isLate(line) || ownSlots[j] + shift + line.slots <= kept);
  if (!next.lines.every(fits)) {
    return false;
  }
  wrapAround(next, kept, options, minLead, shift);
  next.earlyBelow = true;
  placeScreenBelow(screens, i + 1);
  const shown = placedLines(screen, options, (j) => !screen.replacedOnPage(j, options));
  for (const placed of placedLines(next, options, (j) => !next.wrapsAround(j))) {
    const { line } = placed;
    const beneath = shown.filter((other) => sameHeight(placed, other)).map(({ line }) => line);
    const latest = Math.min(line.timestamp, line.singTimestamp - minLead);
    const sung = Math.max(start, ...beneath.map(({ endTimestamp }) => endTimestamp));
    const appears = isLate(line) ? start : Math.max(start, Math.min(latest, sung));
    line.customDisplayStartTime = appears;
    for (const other of beneath) {
      other.customDisplayEndTime = Math.min(
        other.customDisplayEndTime ?? Infinity,
        Math.max(appears, other.endTimestamp),
      );
    }
  }
  return true;
}

/**
 * Give `screen` `slots` slots, laid out on its own slots,
 * unless its lines would then leave the canvas or its early lines would meet a line `previous`
 * still shows.
 */
function growScreen(
  previous: LyricsScreen | undefined,
  screen: LyricsScreen,
  slots: number,
  options: KaraokeOptions,
): void {
  const restore = saveSlots(screen);
  screen.slotCount = slots;
  // A screen laid out as the previous screen now has more slots than that layout,
  // so it takes its own.
  screen.positionAsSlotCount = undefined;
  if (!fitsAfter(previous, screen, options)) {
    restore();
  }
}

/**
 * Lay a screen shown below the previous screen out on the previous screen's slots.
 */
function placeScreenBelow(screens: LyricsScreen[], i: number): void {
  const screen = screens[i];
  const slots = screens[i - 1].positionAsSlotCount ?? screens[i - 1].slots;
  screen.positionAsSlotCount = slots !== screen.slots ? slots : undefined;
}

/**
 * Move the lines of `screens[i]` from `firstStaying` on down,
 * so that the next screen's late lines fit in the slots above them.
 * The lines move into free slots below the last line,
 * as a screen laid out as a taller screen has, or a screen ended by spacers.
 * A screen laid out on its own slots gets the slots it lacks, which moves its block.
 * That screen gets none when its block would then leave the canvas,
 * or when its early lines would meet a line the previous screen still shows.
 * A screen laid out as a taller screen gets none, since its block keeps the taller screen's slots.
 * Nothing moves when one of the moved lines is shown early,
 * since the early line could then meet a line of the screen before.
 * Nothing moves when spacers come before the next screen's first line,
 * since those spacers are there to show that line lower.
 * Nothing moves on a page that wraps around,
 * since the slots below its last line hold lines sung before it.
 */
function lowerStayingLines(
  screens: LyricsScreen[],
  i: number,
  firstStaying: number,
  late: LateLine[],
  options: KaraokeOptions,
): void {
  const [screen, next] = screens.slice(i, i + 2);
  const previous = i > 0 ? screens[i - 1] : undefined;
  const last = screen.lines.length - 1;
  const lowestLate = next.lines.findLastIndex((line) => late.some((entry) => entry.line === line));
  const missing = next.endSlotOf(lowestLate) - screen.slotOf(firstStaying);
  const free = (screen.positionAsSlotCount ?? screen.slots) - screen.endSlotOf(last);
  const grows = missing > free;
  const staying = range(firstStaying, screen.lines.length);
  if (
    screen.wrapsAroundFrom !== undefined ||
    next.slotOf(0) > 0 ||
    next.lettersOf(lowestLate, options).end <= screen.slotOf(firstStaying) ||
    (grows && screen.positionAsSlotCount !== undefined) ||
    staying.some((j) => screen.showsEarly(j, options))
  ) {
    return;
  }
  const restore = saveSlots(screen);
  for (const j of staying) {
    screen.lines[j].slot = screen.slotOf(j) + missing;
  }
  screen.slotCount = Math.max(screen.slots, screen.endSlotOf(last));
  if (grows && !fitsAfter(previous, screen, options)) {
    restore();
  }
}

/**
 * Save where the screen and its lines are laid out, and return a function that puts them back.
 */
function saveSlots(screen: LyricsScreen): () => void {
  const { slotCount, positionAsSlotCount, settledFromSlot, earlyBelow } = screen;
  const slots = screen.lines.map((line) => line.slot);
  return () => {
    Object.assign(screen, { slotCount, positionAsSlotCount, settledFromSlot, earlyBelow });
    screen.lines.forEach((line, j) => (line.slot = slots[j]));
  };
}

/**
 * Check whether the lines of `screen` lie on the canvas,
 * and whether its early lines stay clear of the lines `previous` shows until it ends.
 * Pass `previous` as undefined when `screen` is the first screen.
 */
function fitsAfter(
  previous: LyricsScreen | undefined,
  screen: LyricsScreen,
  options: KaraokeOptions,
): boolean {
  return (
    linesOnCanvas(screen, options) &&
    (previous === undefined || !earlyLinesMeetKept(previous, screen, options))
  );
}

/**
 * Check whether an early line of `screen` meets a line `previous` shows until it ends.
 */
function earlyLinesMeetKept(
  previous: LyricsScreen,
  screen: LyricsScreen,
  options: KaraokeOptions,
): boolean {
  const kept = placedLines(previous, options, (j) => keptUntilEnd(previous, j, screen, options));
  return placedLines(screen, options, (j) => screen.showsEarly(j, options)).some((line) =>
    kept.some((other) => sameHeight(line, other)),
  );
}

/**
 * Check whether the line `lineInScreen` of `screen` is shown until `screen` ends,
 * neither leaving early for the early lines of `next` nor replaced by a line that wraps around.
 */
function keptUntilEnd(
  screen: LyricsScreen,
  lineInScreen: number,
  next: LyricsScreen,
  options: KaraokeOptions,
): boolean {
  return (
    !screen.leavesEarlyFor(lineInScreen, next, options) &&
    !screen.replacedOnPage(lineInScreen, options)
  );
}

/**
 * Check whether the lines of `screen` lie on the canvas and between the margins.
 */
function linesOnCanvas(screen: LyricsScreen, options: KaraokeOptions): boolean {
  return placedLines(screen, options).every(({ top, bottom }) =>
    staysInLyricsArea(top, bottom, options),
  );
}

/**
 * Get each line of `screen` that `chosen` accepts, with its index and where it is drawn.
 */
function placedLines(
  screen: LyricsScreen,
  options: KaraokeOptions,
  chosen: (lineInScreen: number) => boolean = () => true,
): { line: LyricsLine; i: number; top: number; bottom: number }[] {
  return screen.lines.flatMap((line, i) =>
    chosen(i) ? [{ line, i, ...screen.getLineBounds(i, options) }] : [],
  );
}

/**
 * Lay a staggered screen out as if it had the previous screen's slot count
 * when its own would put its first slot below the previous screen's first slot.
 * That puts its early lines in the slots the previous screen's first lines leave.
 * If the previous screen is laid out that way too, its lines that stay until it ends may return to
 * its own layout, so that this screen keeps its own.
 * Otherwise every screen after a taller one would keep the taller one's layout.
 * The lines of a previous screen shown below the screen before it never return, since every one of
 * those lines is shown early.
 * A screen whose early lines clear every line the previous screen keeps also keeps its own layout,
 * since the previous screen's first slots may hold only spacers.
 */
function placeStaggeredScreen(screens: LyricsScreen[], i: number, options: KaraokeOptions): void {
  const previous = screens[i - 1];
  const screen = screens[i];
  screen.positionAsSlotCount = undefined;
  if (previous.getLineY(0, options) >= screen.getLineY(0, options)) {
    return;
  }
  if (
    previous.positionAsSlotCount !== undefined &&
    !previous.earlyBelow &&
    settleStayingLines(screens[i - 2], previous, screen, options)
  ) {
    return;
  }
  if (fitsAfter(previous, screen, options)) {
    return;
  }
  screen.positionAsSlotCount = previous.positionAsSlotCount ?? previous.slots;
}

/**
 * Settle the lines of `screen` that stay until it ends, unless they would meet the next screen's
 * early lines in the next screen's own layout.
 * A settled line that would meet a line the screen before keeps until it ends is no longer shown
 * early, and the line it replaces in that screen stays until then too.
 */
function settleStayingLines(
  before: LyricsScreen,
  screen: LyricsScreen,
  next: LyricsScreen,
  options: KaraokeOptions,
): boolean {
  const restore = saveSlots(screen);
  screen.settledFromSlot = next.earlySlots;
  if (earlyLinesMeetKept(screen, next, options)) {
    restore();
    return false;
  }
  const kept = placedLines(before, options, (i) => keptUntilEnd(before, i, screen, options));
  const leaving = placedLines(before, options, (i) => before.leavesEarlyFor(i, screen, options));
  const settledEarly = placedLines(
    screen,
    options,
    (i) => keptUntilEnd(screen, i, next, options) && screen.showsEarly(i, options),
  );
  for (const settled of settledEarly) {
    if (kept.some((other) => sameHeight(settled, other))) {
      showAtScreenStart(settled.line, screen, options);
      leaving
        .filter((line) => sameHeight(line, settled))
        .forEach(({ line }) => (line.customDisplayEndTime = undefined));
    }
  }
  return true;
}

/**
 * Show a staggered screen's early line when the screen starts.
 */
function showAtScreenStart(line: LyricsLine, screen: LyricsScreen, options: KaraokeOptions): void {
  line.customDisplayStartTime = undefined;
  // An overlapping count-in may only have fit because the line was shown early.
  if (line.timestamp < countInEarliestStart(line, screen, options)) {
    line.segments = line.segments.filter((segment) => !segment.countIn);
  }
}

/**
 * Show a staggered screen's early lines at the usual time again,
 * and keep the previous screen's lines in those slots until then.
 */
export function unstagger(
  previous: LyricsScreen,
  screen: LyricsScreen,
  options: KaraokeOptions,
): void {
  previous.lines
    .filter((_, i) => previous.leavesEarlyFor(i, screen, options))
    .forEach((line) => (line.customDisplayEndTime = undefined));
  screen.lines
    .filter((_, i) => screen.showsEarly(i, options))
    .forEach((line) => showAtScreenStart(line, screen, options));
  previous.settledFromSlot = undefined;
  screen.earlySlots = 0;
  screen.positionAsSlotCount = undefined;
}

/**
 * Place every staggered screen and every screen shown below the previous one again, once voice lanes
 * have moved the blocks.
 * A screen in a lane is centred in it whatever the alignment, so the first placement no longer holds.
 * A screen settled by the first placement stays settled, which fits any placement of the next one.
 */
export function placeStaggeredScreens(screens: LyricsScreen[], options: KaraokeOptions): void {
  for (const [i, screen] of screens.entries()) {
    if (i > 0 && screen.staggered) {
      placeStaggeredScreen(screens, i, options);
    } else if (i > 0 && screen.earlyBelow && !screen.belowInOwnLayout) {
      placeScreenBelow(screens, i);
    }
    keepBetweenMargins(screen, options);
  }
}

/**
 * Move a screen laid out on the previous screen's slots
 * when that puts one of its lines past a margin or off the canvas,
 * which the previous screen's spacers can do.
 * The screen is laid out on the closest slot count that keeps its lines inside,
 * between the previous screen's slot count and its own.
 * When no slot count does, the screen stays where it is.
 */
function keepBetweenMargins(screen: LyricsScreen, options: KaraokeOptions): void {
  const placed = screen.positionAsSlotCount;
  if (placed === undefined) {
    return;
  }
  const own = screen.slots;
  const counts = [...range(placed, own, Math.sign(own - placed)), own];
  const closest = counts.find((count) => {
    screen.positionAsSlotCount = count;
    return linesFit(screen, options);
  });
  screen.positionAsSlotCount = closest ?? placed;
}
