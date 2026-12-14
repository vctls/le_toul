import {
  adjustScreenTimestamps,
  LyricSegment,
  LyricsScreen,
  LyricsLine,
  Timestamp,
  denormalizeTimestamps,
  KaraokeOptions,
} from "./timing";
import {
  TITLE_SCREEN_DURATION as TITLE_SCREEN_DURATION,
  SUBTITLE_CANVAS,
  GLYPH_BLOCK_RATIO,
} from "../constants";
import { concat, range, sortBy } from "lodash-es";
import { sameHeight } from "./screenSlots";

const FIRST_SCREEN_QUICK_START_THRESHOLD: Timestamp = 1.0;
const SCREEN_QUICK_START_THRESHOLD: Timestamp = 2.0;

// One entry per mark, fading in towards the beat the singing starts on.
const COUNT_IN_MARK_ALPHAS = [0x80, 0x40, 0x00];
const COUNT_IN_MARKS_MAX = COUNT_IN_MARK_ALPHAS.length;
const COUNT_IN_MARK_SIZE_RATIO = 0.4;
// Script units, so the marks stay the same distance apart in any font at any size.
const COUNT_IN_MARK_GAP = 5;

function countInMark(fontSize: number, last: boolean): string {
  // A drawing rather than a glyph.
  // Inline with the lyrics there is a text baseline, so \pbo sits the mark on it.
  // Each mark starts its own path at 0: libass takes a run's advance from its bounding box,
  // so an offset path would overlap the text after it.
  // The gap is a bare move widening that box, so it stays in script units
  // rather than taking the width of a space in the current font.
  // A zero-length line would do the same, but libass draws the outline around it as a dot.
  const size = Math.round(fontSize * COUNT_IN_MARK_SIZE_RATIO);
  const square = `m 0 0 l ${size} 0 ${size} -${size} 0 -${size}`;
  const pad = size + COUNT_IN_MARK_GAP;
  // The last mark is followed by the lyrics, so an ordinary word space separates them.
  const gap = last ? "" : ` m ${pad} 0`;
  return `{\\p1\\pbo${size}}${square}${gap}{\\p0}${last ? " " : ""}`;
}

/**
 * Split count-in text into at most three marks that join back into it,
 * by word when it has spaces and by character otherwise.
 * Leftover words or characters go to the first marks.
 */
function countInTextMarks(text: string): string[] {
  const body = text.trim();
  if (!body) {
    return [];
  }
  const units = /\s/.test(body)
    ? body.split(/(?<=\s)(?=\S)/)
    : Array.from(new Intl.Segmenter().segment(body), ({ segment }) => segment);
  const markCount = Math.min(COUNT_IN_MARKS_MAX, units.length);
  const marks: string[] = [];
  for (let i = 0, start = 0; i < markCount; i++) {
    const size = Math.floor(units.length / markCount) + (i < units.length % markCount ? 1 : 0);
    marks.push(units.slice(start, start + size).join(""));
    start += size;
  }
  // The text's own leading and trailing spaces stay.
  // Without trailing ones, the last mark takes a half-width space,
  // so it doesn't run into the lyrics.
  marks[0] = text.slice(0, text.indexOf(body)) + marks[0];
  marks[markCount - 1] += text.slice(text.indexOf(body) + body.length) || "{\\fscx50} {\\fscx}";
  return marks;
}

function countInMarkTexts(options: KaraokeOptions): string[] {
  const marks = countInTextMarks(options.countInText);
  if (marks.length > 0) {
    return marks;
  }
  return Array.from({ length: COUNT_IN_MARKS_MAX }, (_, i) =>
    countInMark(options.font.size, i === COUNT_IN_MARKS_MAX - 1),
  );
}

/**
 * The last markCount marks, ending as the singing starts, faintest first.
 * A full count-in lasts countInThreshold, whatever the number of marks.
 * They are sliced from the front,
 * because slice(-markCount) returns every mark when markCount is 0.
 */
function countInMarks(
  options: KaraokeOptions,
  marks: string[],
  markCount: number,
  endTimestamp: Timestamp,
): LyricSegment[] {
  const step = options.countInThreshold / marks.length;
  const timestamp = endTimestamp - markCount * step;
  const alphas = COUNT_IN_MARK_ALPHAS.slice(COUNT_IN_MARKS_MAX - markCount);
  return marks.slice(marks.length - markCount).map((mark, i) => {
    const hex = alphas[i].toString(16).padStart(2, "0").toUpperCase();
    return new LyricSegment(
      `{\\alpha&H${hex}&}${mark}`,
      timestamp + i * step,
      timestamp + (i + 1) * step,
      true,
    );
  });
}

/**
 * A count-in showing the whole text. Its alpha tag changes nothing on screen,
 * but marks the syllable as a count-in for an ASS import, as the dynamic marks' own alpha tags do.
 */
function fixedCountIn(
  options: KaraokeOptions,
  timestamp: Timestamp,
  endTimestamp: Timestamp,
): LyricSegment {
  return new LyricSegment(`{\\alpha&H00&}${options.countInText}`, timestamp, endTimestamp, true);
}

// Dynamic count-ins spend a fixed time per mark,
// so they tick at the same rate whatever the gap and fit inside it.
// A gap too short for one mark gets one later, from addOverlappingCountIns.
// Fixed ones are all or nothing: the text can't be shortened without misleading the singer,
// so a gap too short for it gets none.
function countInSegments(
  options: KaraokeOptions,
  endTimestamp: Timestamp,
  gap: Timestamp,
): LyricSegment[] {
  if (!options.dynamicCountIns) {
    if (gap <= options.countInThreshold) {
      return [];
    }
    const timestamp = endTimestamp - options.countInDuration;
    return [fixedCountIn(options, timestamp, endTimestamp)];
  }
  const marks = countInMarkTexts(options);
  const step = options.countInThreshold / marks.length;
  const markCount = Math.min(marks.length, Math.floor(gap / step));
  return countInMarks(options, marks, markCount, endTimestamp);
}

function countInLength(options: KaraokeOptions): Timestamp {
  return options.dynamicCountIns ? options.countInThreshold : options.countInDuration;
}

/**
 * Move every timing later by `delay`, and record it on the first screen as audio delay.
 */
export function delaySong(screens: LyricsScreen[], delay: Timestamp): LyricsScreen[] {
  if (delay === 0 || screens.length === 0) {
    return screens;
  }
  const delayed = adjustScreenTimestamps(screens, delay);
  delayed[0].audioDelay += delay;
  return delayed;
}

/**
 * How far a quick-start count-in delays the song, given when each voice starts.
 * The earliest voice decides, since all of them play over the same audio.
 */
export function quickStartDelay(firstStarts: Timestamp[], options: KaraokeOptions): Timestamp {
  const first = Math.min(...firstStarts);
  if (options.countInMode === "none" || !(first <= FIRST_SCREEN_QUICK_START_THRESHOLD)) {
    return 0;
  }
  return countInLength(options) - first;
}

/**
 * Delay the song to make room for a count-in when the lyrics start right away.
 * Another voice may have set `addedTime`, in which case these lyrics move by it
 * and only get the count-in if they start right away too.
 */
export function addQuickStartCountIn(
  screens: LyricsScreen[],
  options: KaraokeOptions,
  addedTime?: Timestamp,
): LyricsScreen[] {
  const firstSegment = screens[0].lines[0].segments[0];
  addedTime ??= quickStartDelay([firstSegment.timestamp], options);
  const adjustedScreens = delaySong(screens, addedTime);
  // The first screen still displays from the start, which leaves the count-in its room.
  adjustedScreens[0].startTimestamp = screens[0].startTimestamp;
  if (firstSegment.timestamp > FIRST_SCREEN_QUICK_START_THRESHOLD) {
    return adjustedScreens;
  }
  // The song was moved to make room for a whole count-in, so this one is never cut short.
  const newFirstSegment = adjustedScreens[0].lines[0].segments[0];
  const marks = countInMarkTexts(options);
  adjustedScreens[0].lines[0].addSegmentsToFront(
    options.dynamicCountIns
      ? countInMarks(options, marks, marks.length, newFirstSegment.timestamp)
      : [fixedCountIn(options, 0.0, newFirstSegment.timestamp)],
  );

  return adjustedScreens;
}

export function addGapCountIns(screens: LyricsScreen[], options: KaraokeOptions): LyricsScreen[] {
  // Add a count-in to the start of a line if there's awhile before the singing starts.
  // Gaps are measured across screen boundaries too, so the previous end carries over.

  const everyLine = options.countInMode === "line";
  let prevEnd: Timestamp = 0.0;
  for (const screen of screens) {
    for (const [index, line] of screen.lines.entries()) {
      if (line.segments.length === 0) {
        continue;
      }
      if (everyLine || index === 0) {
        line.addSegmentsToFront(countInSegments(options, line.timestamp, line.timestamp - prevEnd));
      }
      prevEnd = line.endTimestamp;
    }
  }
  return screens;
}

/**
 * Whether addOverlappingCountIns may give the line, at this index on its lyrics screen, a mark.
 */
export function mayGetOverlappingCountIn(
  line: LyricsLine,
  index: number,
  options: KaraokeOptions,
): boolean {
  return (
    options.countInMode !== "none" &&
    options.dynamicCountIns &&
    (options.countInMode === "line" || index === 0) &&
    line.segments.length > 0 &&
    !line.segments[0].countIn
  );
}

/**
 * The text of the mark addOverlappingCountIns gives a line.
 */
export function overlappingCountInText(options: KaraokeOptions): string {
  const marks = countInMarkTexts(options);
  return countInMarks(options, marks, 1, 0)[0].text;
}

/**
 * Give each line that addGapCountIns left without a count-in its last mark anyway,
 * sweeping while the previous line is still being sung, but not before that line's singing starts.
 * A mark is only added when the line is already shown by the time it starts,
 * so this runs once the staggered-lines pass has set the display starts.
 * A stored display start counts too, though it is only applied later.
 * A line shown early automatically may move back by COUNT_IN_SLACK to fit its mark.
 */
export function addOverlappingCountIns(
  screens: LyricsScreen[],
  options: KaraokeOptions,
): LyricsScreen[] {
  if (options.countInMode === "none" || !options.dynamicCountIns) {
    return screens;
  }
  const marks = countInMarkTexts(options);
  let prevSingStart: Timestamp = 0.0;
  for (const screen of screens.filter(({ kind }) => kind === "lyrics")) {
    for (const [index, line] of screen.lines.entries()) {
      if (line.segments.length === 0) {
        continue;
      }
      if (mayGetOverlappingCountIn(line, index, options)) {
        const mark = countInMarks(options, marks, 1, line.timestamp);
        const start = mark[0].timestamp;
        const earliest = countInEarliestStart(line, screen, options);
        const slack = isShownEarlyAutomatically(line, options) ? COUNT_IN_SLACK : 0;
        if (start >= prevSingStart && start >= earliest - slack) {
          line.addSegmentsToFront(mark);
          if (start < earliest) {
            line.customDisplayStartTime = start;
          }
        }
      }
      prevSingStart = line.singTimestamp;
    }
  }
  return screens;
}

/**
 * Whether the staggered-lines pass set the line's display start, and no stored one replaces it.
 */
function isShownEarlyAutomatically(line: LyricsLine, options: KaraokeOptions): boolean {
  return line.customDisplayStartTime !== undefined && !hasStoredStart(line, options);
}

// An early line's display start follows from the length of the line before it,
// so a mark can miss it by a few milliseconds.
const COUNT_IN_SLACK: Timestamp = 0.02;

const MAX_EARLY_DISPLAY: Timestamp = 5.0;
const DEFERRED_LEAD_IN: Timestamp = 1.0;

export function deferScreenStarts(
  screens: LyricsScreen[],
  maxEarly: number = MAX_EARLY_DISPLAY,
  leadIn: number = DEFERRED_LEAD_IN,
): LyricsScreen[] {
  // Cap how early a screen is displayed. A screen normally displays from the previous
  // screen's end (which can be the very start of the song), so a voice whose first line
  // is deep into the song would otherwise show its text from 0:00. When a screen would
  // appear more than `maxEarly` seconds before its first line animates, pull its display
  // start to `leadIn` seconds before that line. Used for gaps in a voice that no instrumental
  // screen fills, since another voice sings during them. The (per-voice) count-in still applies.
  for (const screen of screens) {
    if (screen.kind !== "lyrics" || screen.lines.length === 0) {
      continue;
    }
    const firstAnimation = screen.lines[0].timestamp;
    const start = screen.startTimestamp ?? 0;
    if (start < firstAnimation - maxEarly) {
      screen.startTimestamp = Math.max(start, firstAnimation - leadIn);
    }
  }
  return screens;
}

function getIntroLength(screens: LyricsScreen[]): number {
  // Get the length of the song intro
  return screens[0].lines[0].timestamp;
}

export function trimStart(screens: LyricsScreen[], adjustment: number): LyricsScreen[] {
  // Trim [adjustment] seconds from the start of the first screen, keeping other timestamps the same.
  let otherScreens = screens.slice(1);
  const trimmedScreen = screens[0].trimDisplayStart(adjustment);
  return concat([trimmedScreen], otherScreens);
}

const INSTRUMENTAL_BAR_WIDTH_FRACTION = 0.6;
const INSTRUMENTAL_BAR_HEIGHT_RATIO = 0.7;

function instrumentalBar(fontSize: number): string {
  // A drawing, not text: the sweep fills it smoothly and its width doesn't depend on the font.
  // Drawing coordinates are script units and ignore Fontsize, so we size it ourselves.
  // Alone on its line, libass places the bar from its top edge,
  // so the offset drops it into the block a line of text would cover.
  // Leaving \p1 unclosed swallows the rest of the line.
  const width = Math.round(SUBTITLE_CANVAS.width * INSTRUMENTAL_BAR_WIDTH_FRACTION);
  const height = Math.round(fontSize * INSTRUMENTAL_BAR_HEIGHT_RATIO);
  const top = Math.round((fontSize * GLYPH_BLOCK_RATIO - height) / 2);
  const bottom = top + height;
  return `{\\p1}m 0 ${top} l ${width} ${top} ${width} ${bottom} 0 ${bottom}{\\p0}`;
}

function createInstrumentalScreen(
  startTime: Timestamp,
  duration: number,
  fontSize: number,
): LyricsScreen {
  // Create an INSTRUMENTAL screen lasting [duration] seconds
  const line = new LyricsLine([
    new LyricSegment(instrumentalBar(fontSize), startTime, startTime + duration),
  ]);
  const screen = new LyricsScreen([line]);
  screen.kind = "instrumental";
  screen.startTimestamp = startTime;
  return screen;
}

/**
 * Add an instrumental screen from `start` until the first lyrics, when they start at least the
 * threshold later.
 */
export function addIntroInstrumentalScreen(
  screens: LyricsScreen[],
  options: KaraokeOptions,
  start: Timestamp,
): LyricsScreen[] {
  const [first] = screens;
  if (first?.kind !== "lyrics") {
    return screens;
  }
  const end = first.segments[0].timestamp;
  if (end - start < options.instrumentalThreshold) {
    return screens;
  }
  return [
    createInstrumentalScreen(start, end - start, options.font.size),
    ...trimStart(screens, end - (first.startTimestamp ?? 0)),
  ];
}

export function addInstrumentalScreens(
  screens: LyricsScreen[],
  options: KaraokeOptions,
): LyricsScreen[] {
  // Add instrumental countdown screens between screens with a long gap
  if (screens.length < 2) {
    return screens;
  }
  // We need to use actual segment times, not calculated screen start/end times
  const currentScreen = screens[1];
  const prevScreenEnd = screens[0].endTimestamp;
  const screenStart = currentScreen.segments[0].timestamp;
  const screenGap = screenStart - prevScreenEnd;
  if (screenGap < options.instrumentalThreshold) {
    return [screens[0]].concat(addInstrumentalScreens(screens.slice(1), options));
  } else {
    const instrumentalScreen = createInstrumentalScreen(
      screens[0].endTimestamp,
      screenGap,
      options.font.size,
    );
    const adjustedScreens = trimStart(screens.slice(1), screenGap);
    return [screens[0], instrumentalScreen].concat(
      addInstrumentalScreens(adjustedScreens, options),
    );
  }
}

/**
 * Add an instrumental screen to the first voice for each stretch at least the threshold long,
 * from `start` to the last line, when no voice sings. The next screen of every voice waits for it.
 */
export function addSharedInstrumentalScreens(
  screensByVoice: LyricsScreen[][],
  options: KaraokeOptions,
  start: Timestamp,
): LyricsScreen[][] {
  if (options.instrumentalThreshold <= 0) {
    return screensByVoice;
  }
  const lyrics = screensByVoice.flat().filter(({ kind, lines }) => kind === "lyrics" && lines[0]);
  const firstSung = (screen: LyricsScreen) => screen.segments[0].timestamp;
  const breaks: { start: Timestamp; end: Timestamp }[] = [];
  let silentFrom = start;
  for (const screen of sortBy(lyrics, firstSung)) {
    if (firstSung(screen) - silentFrom >= options.instrumentalThreshold) {
      breaks.push({ start: silentFrom, end: firstSung(screen) });
    }
    silentFrom = Math.max(silentFrom, screen.endTimestamp);
  }

  const [first, ...others] = screensByVoice;
  const withBreaks = [...first];
  for (const { start: from, end } of breaks) {
    for (const screen of lyrics) {
      if (firstSung(screen) >= end && (screen.startTimestamp ?? 0) < end) {
        screen.startTimestamp = end;
      }
    }
    const next = withBreaks.findIndex(
      (screen) => screen.kind === "lyrics" && screen.lines[0] && firstSung(screen) >= end,
    );
    withBreaks.splice(
      next < 0 ? withBreaks.length : next,
      0,
      createInstrumentalScreen(from, end - from, options.font.size),
    );
  }
  return [withBreaks, ...others];
}

/**
 * How far the title screen delays the song: not at all when the intro is long enough to show it,
 * and its whole length otherwise.
 */
export function titleScreenDelay(
  introLength: Timestamp,
  duration: Timestamp = TITLE_SCREEN_DURATION,
): Timestamp {
  return introLength > duration ? 0 : duration;
}

/**
 * Keep the lyrics off the title screen, by starting them after it or by delaying the song.
 */
export function makeRoomForTitleScreen(
  screens: LyricsScreen[],
  introLength: Timestamp = getIntroLength(screens),
  duration: Timestamp = TITLE_SCREEN_DURATION,
): LyricsScreen[] {
  const audioDelay = titleScreenDelay(introLength, duration);
  return audioDelay === 0 ? trimStart(screens, duration) : delaySong(screens, audioDelay);
}

/**
 * Show the title and artist before the lyrics.
 * With several voices, `introLength` is the time before any of them starts.
 */
export function addTitleScreen(
  screens: LyricsScreen[],
  title: string,
  artist: string,
  introLength: Timestamp = getIntroLength(screens),
  duration: Timestamp = TITLE_SCREEN_DURATION,
): LyricsScreen[] {
  const audioDelay = titleScreenDelay(introLength, duration);
  const adjustedLyricScreens =
    audioDelay === 0 ? trimStart(screens, duration) : adjustScreenTimestamps(screens, audioDelay);
  // libass draws a non-breaking space at the end of a line, which would move the text off center.
  const titleScreen = new LyricsScreen(
    [
      new LyricsLine([new LyricSegment(title.trim(), 0.0, duration / 2)]),
      new LyricsLine([new LyricSegment(artist.trim(), duration / 2, duration)]),
    ],
    audioDelay,
  );
  const denormalizedScreen = denormalizeTimestamps([titleScreen], duration)[0];
  denormalizedScreen.kind = "title";
  const screensWithTitle = adjustedLyricScreens.slice();
  screensWithTitle.unshift(denormalizedScreen);
  return screensWithTitle;
}

/**
 * Show the first lines of a screen early when it starts singing right after the previous screen.
 * An early line appears once the previous screen's first line that stays is three quarters sung,
 * or earlier to appear `minLead` before its own first sung syllable, once its slots are empty.
 * A screen whose first line has to be shown before the screen starts, without a free slot above the
 * previous screen's last line, is shown below that line instead.
 * When it doesn't fit there, or when `refusedBelow` holds the singing start of its first line, its
 * first line is shown early in its own slot, over any line there.
 * After a longer pause in the singing, only a stored display start shows a line early.
 */
export function displayQuickLinesEarly(
  screens: LyricsScreen[],
  displayOptions: KaraokeOptions,
  minLead: Timestamp,
  refusedBelow: Set<Timestamp> = new Set(),
): LyricsScreen[] {
  // Skip the title screen and the last screen.
  for (let i = 1; i < screens.length - 1; i++) {
    const screen = screens[i];
    const nextScreen = screens[i + 1];
    const wanted = earlyStartWanted(screen, nextScreen, displayOptions, minLead);
    const quick = nextScreen.singStart - screen.singEnd <= SCREEN_QUICK_START_THRESHOLD;
    if (quick && staggerNextScreen(screens, i, displayOptions, minLead, wanted !== undefined)) {
      continue;
    }
    if (wanted === undefined || !(quick || hasStoredStart(nextScreen.lines[0], displayOptions))) {
      continue;
    }
    // The next screen waits until the screen has started, so the lines of the screen before are gone.
    const start = Math.min(
      nextScreen.lines[0].timestamp,
      Math.max(screen.startTimestamp ?? 0, wanted),
    );
    if (refusedBelow.has(nextScreen.singStart) || !showBelow(screens, i, start, displayOptions)) {
      nextScreen.lines[0].customDisplayStartTime = start;
    }
  }
  return screens;
}

/**
 * Show the lines of `screens[i + 1]` whose rows all lie above the line of `screens[i]` that stays,
 * in the slots the leaving lines free and in the slots spacers hold.
 * The lines that start in the first two slots leave early, or fewer, so that a line stays below them.
 * Pass `makeRoom` as true when the next screen's first line has to be shown before that screen
 * starts, so that the lines that stay move down for it. Pass false when that screen starts in time.
 * Return whether the next screen's first line is shown early.
 */
function staggerNextScreen(
  screens: LyricsScreen[],
  i: number,
  displayOptions: KaraokeOptions,
  minLead: Timestamp,
  makeRoom: boolean,
): boolean {
  const screen = screens[i];
  const nextScreen = screens[i + 1];
  const leaving = range(screen.lines.length - 1).filter(
    (j) => screen.slotOf(j) < Math.min(2, screen.slotOf(screen.lines.length - 1)),
  );
  if (leaving.length > 0 && makeRoom) {
    lowerStayingLines(screens, i, leaving.length, displayOptions);
  }
  const lineAfterEarlyRemovals = screen.lines[leaving.length];
  const leavingSlots = screen.slotOf(leaving.length);
  const earlyDisplayLines = nextScreen.lines.filter(
    (_, j) => nextScreen.endSlotOf(j) <= leavingSlots,
  );
  if (earlyDisplayLines.length === 0) {
    return false;
  }
  const singStart = lineAfterEarlyRemovals.singTimestamp;
  const singDuration = lineAfterEarlyRemovals.endTimestamp - singStart;
  const earlyDisplayTime = singStart + singDuration * 0.75;
  // An early line waits until the leaving lines have been sung, even above them, since the two
  // screens' slots don't always line up. Slots that only spacers hold are empty once the screen
  // has started.
  const slotsEmpty =
    leaving.length > 0
      ? screen.lines[leaving.length - 1].endTimestamp
      : (screen.startTimestamp ?? 0);
  // An early line is shown by its start at the latest.
  const displayStarts = earlyDisplayLines.map((line) =>
    Math.min(earlyDisplayTime, line.timestamp, Math.max(slotsEmpty, line.singTimestamp - minLead)),
  );
  // Remove the leaving lines when the line after them is halfway done singing,
  // or earlier for an early line to appear in their place.
  const earlyRemovalTime = Math.min(singStart + singDuration * 0.5, ...displayStarts);
  leaving.forEach((j) => {
    screen.lines[j].customDisplayEndTime = earlyRemovalTime;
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
 * Get the time by which the first line of `next` has to be shown, when that is before `next` starts.
 * A stored display start sets that time.
 * Otherwise the line needs `minLead`, and time for an overlapping count-in mark that starts once the
 * last line of `screen` is being sung.
 * Return undefined when `next` starts in time.
 */
function earlyStartWanted(
  screen: LyricsScreen,
  next: LyricsScreen,
  options: KaraokeOptions,
  minLead: Timestamp,
): Timestamp | undefined {
  const line = next.lines[0];
  let wanted = line.singTimestamp - minLead;
  if (hasStoredStart(line, options)) {
    wanted = line.storedDisplayStart!;
  } else if (mayGetOverlappingCountIn(line, 0, options)) {
    const [mark] = countInMarks(options, countInMarkTexts(options), 1, line.timestamp);
    if (mark.timestamp >= screen.lines[screen.lines.length - 1].singTimestamp) {
      wanted = Math.min(wanted, mark.timestamp);
    }
  }
  return wanted < (next.startTimestamp ?? 0) ? wanted : undefined;
}

/**
 * Check whether the line's stored display start replaces its automatic one.
 */
function hasStoredStart(line: LyricsLine, options: KaraokeOptions): boolean {
  return options.useStoredDisplayPeriods && line.storedDisplayStart !== undefined;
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
 * Return false, with nothing changed, when a line would leave the canvas.
 */
function showBelow(
  screens: LyricsScreen[],
  i: number,
  start: Timestamp,
  options: KaraokeOptions,
): boolean {
  const [previous, screen, next] = screens.slice(i - 1, i + 2);
  const { size } = options.font;
  const alignment = options.verticalAlignment;
  const last = screen.lines.length - 1;
  const shift = Math.max(0, screen.endSlotOf(last) - next.slotOf(0));
  const linesEnd = next.endSlotOf(next.lines.length - 1) + shift;
  const grows = linesEnd > (screen.positionAsSlotCount ?? screen.slots);
  if (
    grows &&
    next.getLineY(next.slotOf(0), size, alignment, options) >=
      screen.getLineY(screen.endSlotOf(last), size, alignment, options)
  ) {
    next.earlyBelow = true;
    next.belowInOwnLayout = true;
    next.lines.forEach((line) => (line.customDisplayStartTime = start));
    return true;
  }
  const before = {
    screenSlotCount: screen.slotCount,
    screenPositionAsSlotCount: screen.positionAsSlotCount,
    slotCount: next.slotCount,
    positionAsSlotCount: next.positionAsSlotCount,
    lineSlots: next.lines.map((line) => line.slot),
  };
  const lineSlots = next.lines.map((_, j) => next.slotOf(j) + shift);
  if (grows) {
    growScreen(previous, screen, linesEnd, options);
  }
  next.lines.forEach((line, j) => (line.slot = lineSlots[j]));
  next.slotCount = next.slots + shift;
  next.earlyBelow = true;
  placeScreenBelow(screens, i + 1);
  if (!linesOnCanvas(next, options)) {
    screen.slotCount = before.screenSlotCount;
    screen.positionAsSlotCount = before.screenPositionAsSlotCount;
    next.slotCount = before.slotCount;
    next.positionAsSlotCount = before.positionAsSlotCount;
    next.lines.forEach((line, j) => (line.slot = before.lineSlots[j]));
    next.earlyBelow = false;
    return false;
  }
  next.lines.forEach((line) => (line.customDisplayStartTime = start));
  return true;
}

/**
 * Give `screen` `slots` slots, laid out on its own slots,
 * unless its lines would then leave the canvas or its early lines would meet a line `previous`
 * still shows.
 */
function growScreen(
  previous: LyricsScreen,
  screen: LyricsScreen,
  slots: number,
  options: KaraokeOptions,
): void {
  const { slotCount, positionAsSlotCount } = screen;
  screen.slotCount = slots;
  // A screen laid out as the previous screen now has more slots than that layout,
  // so it takes its own.
  screen.positionAsSlotCount = undefined;
  if (!fitsAfter(previous, screen, options)) {
    screen.slotCount = slotCount;
    screen.positionAsSlotCount = positionAsSlotCount;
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
 * so that the next screen's first line fits in the slots above them.
 * The lines move into free slots below the last line,
 * as a screen laid out as a taller screen has, or a screen ended by spacers.
 * A screen laid out on its own slots gets the slots it lacks, which moves its block.
 * That screen gets none when its block would then leave the canvas,
 * or when its early lines would meet a line the previous screen still shows.
 * A screen laid out as a taller screen gets none, since its block keeps the taller screen's slots.
 * Nothing moves when one of the moved lines is shown early,
 * since the early line could then meet a line of the screen before.
 */
function lowerStayingLines(
  screens: LyricsScreen[],
  i: number,
  firstStaying: number,
  options: KaraokeOptions,
): void {
  const [previous, screen, next] = screens.slice(i - 1, i + 2);
  const last = screen.lines.length - 1;
  // The spacers before the next screen's first line are there to show that line lower,
  // so they take no room above the lines that stay.
  const missing = next.lines[0].rowCount - screen.slotOf(firstStaying);
  const free = (screen.positionAsSlotCount ?? screen.slots) - screen.endSlotOf(last);
  const grows = missing > free;
  const staying = range(firstStaying, screen.lines.length);
  if (
    missing <= 0 ||
    (grows && screen.positionAsSlotCount !== undefined) ||
    staying.some((j) => screen.showsEarly(j))
  ) {
    return;
  }
  const slotsBefore = staying.map((j) => screen.lines[j].slot);
  const slotCountBefore = screen.slotCount;
  for (const j of staying) {
    screen.lines[j].slot = screen.slotOf(j) + missing;
  }
  screen.slotCount = Math.max(screen.slots, screen.endSlotOf(last));
  if (grows && !fitsAfter(previous, screen, options)) {
    staying.forEach((j, k) => (screen.lines[j].slot = slotsBefore[k]));
    screen.slotCount = slotCountBefore;
  }
}

/**
 * Check whether the lines of `screen` lie on the canvas,
 * and whether its early lines stay clear of the lines `previous` shows until it ends.
 */
function fitsAfter(previous: LyricsScreen, screen: LyricsScreen, options: KaraokeOptions): boolean {
  if (!linesOnCanvas(screen, options)) {
    return false;
  }
  const bounds = (s: LyricsScreen, j: number) =>
    s.getLineBounds(j, options.font.size, options.verticalAlignment, options);
  const early = range(screen.lines.length)
    .filter((j) => screen.showsEarly(j))
    .map((j) => bounds(screen, j));
  const kept = range(previous.lines.length)
    .filter((j) => !previous.leavesEarlyFor(j, screen))
    .map((j) => bounds(previous, j));
  return !early.some((line) => kept.some((other) => sameHeight(line, other)));
}

/**
 * Check whether the lines of `screen` lie on the canvas.
 */
function linesOnCanvas(screen: LyricsScreen, options: KaraokeOptions): boolean {
  return range(screen.lines.length)
    .map((j) => screen.getLineBounds(j, options.font.size, options.verticalAlignment, options))
    .every(({ top, bottom }) => top >= 0 && bottom <= SUBTITLE_CANVAS.height);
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
  const { size } = options.font;
  const alignment = options.verticalAlignment;
  screen.positionAsSlotCount = undefined;
  if (
    previous.getLineY(0, size, alignment, options) >= screen.getLineY(0, size, alignment, options)
  ) {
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
  const { size } = options.font;
  const alignment = options.verticalAlignment;
  const placed = (s: LyricsScreen, chosen: (i: number) => boolean) =>
    s.lines
      .map((line, i) => ({ line, i, ...s.getLineBounds(i, size, alignment, options) }))
      .filter(({ i }) => chosen(i));
  const settledBefore = screen.settledFromSlot;
  screen.settledFromSlot = next.earlySlots;
  const staying = placed(screen, (i) => screen.slotOf(i) >= next.earlySlots);
  const early = placed(next, (i) => next.showsEarly(i));
  if (early.some((line) => staying.some((other) => sameHeight(line, other)))) {
    screen.settledFromSlot = settledBefore;
    return false;
  }
  const keptByBefore = placed(before, (i) => !before.leavesEarlyFor(i, screen));
  for (const settled of staying) {
    if (screen.showsEarly(settled.i) && keptByBefore.some((other) => sameHeight(settled, other))) {
      showAtScreenStart(settled.line, screen, options);
      placed(before, (i) => before.leavesEarlyFor(i, screen))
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
    .filter((_, i) => previous.leavesEarlyFor(i, screen))
    .forEach((line) => (line.customDisplayEndTime = undefined));
  screen.lines
    .filter((_, i) => screen.showsEarly(i))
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
  }
}

/**
 * A line's stored display period replaces the automatic one, widened to contain what the line draws,
 * count-in included.
 * This runs last, so it sees every count-in and replaces what the staggered-lines pass set.
 */
export function applyStoredDisplayPeriods(screens: LyricsScreen[]): LyricsScreen[] {
  for (const line of screens.flatMap((screen) => screen.lines)) {
    if (line.storedDisplayStart !== undefined) {
      line.customDisplayStartTime = Math.min(line.storedDisplayStart, line.timestamp);
    }
    if (line.storedDisplayEnd !== undefined) {
      line.customDisplayEndTime = Math.max(line.storedDisplayEnd, line.endTimestamp);
    }
  }
  return screens;
}

export function displayStartOf(line: LyricsLine, screen: LyricsScreen): Timestamp {
  return line.customDisplayStartTime ?? screen.startTimestamp ?? 0;
}

/**
 * Show each lyrics line no later than its first segment, which can be its count-in.
 * Times that go backwards can leave a screen starting after some of its lines.
 */
export function showLinesByTheirStart(screens: LyricsScreen[]): LyricsScreen[] {
  for (const screen of screens.filter(({ kind }) => kind === "lyrics")) {
    for (const line of screen.lines) {
      if (line.segments.length > 0 && displayStartOf(line, screen) > line.timestamp) {
        line.customDisplayStartTime = line.timestamp;
      }
    }
  }
  return screens;
}

/**
 * The earliest time a count-in can start without showing its line earlier.
 * A stored display start replaces the automatic one, so it is used strictly:
 * a count-in before it would pull it earlier.
 */
function countInEarliestStart(
  line: LyricsLine,
  screen: LyricsScreen,
  options: KaraokeOptions,
): Timestamp {
  return hasStoredStart(line, options) ? line.storedDisplayStart! : displayStartOf(line, screen);
}

export function displayEndOf(line: LyricsLine, screen: LyricsScreen): Timestamp {
  return line.customDisplayEndTime ?? screen.endTimestamp;
}

/**
 * The earliest time a stored display period shows a line, which the title screen gives way to.
 */
export function earliestStoredStart(screens: LyricsScreen[]): Timestamp | undefined {
  const starts = screens.flatMap((screen) =>
    screen.lines
      .filter((line) => line.storedDisplayStart !== undefined)
      .map((line) => displayStartOf(line, screen)),
  );
  return starts.length > 0 ? Math.min(...starts) : undefined;
}

/**
 * The title screen ends when a stored display period first shows a line.
 * The user asked for the line to be there, and the title is filler.
 */
export function endTitleScreenBy(screens: LyricsScreen[], time: Timestamp | undefined): void {
  const title = screens.find((screen) => screen.kind === "title");
  if (!title || time === undefined) {
    return;
  }
  const start = title.startTimestamp ?? 0;
  // The screen stays even when it loses every line, since it can carry the audio delay.
  title.lines = title.lines.filter((line) => {
    line.customDisplayEndTime = Math.min(displayEndOf(line, title), time);
    return line.customDisplayEndTime > start;
  });
}

/**
 * An instrumental screen only covers the time when no line of any voice is displayed,
 * so stored display periods that reach into the break shorten it, or remove it.
 * `otherVoices` holds the screens of the voices other than the one that draws the break.
 */
export function fitInstrumentalScreens(
  screens: LyricsScreen[],
  otherVoices: LyricsScreen[] = [],
): LyricsScreen[] {
  const lyrics = (range: LyricsScreen[]) =>
    range.filter((s) => s.kind === "lyrics" && s.lines.length > 0);
  const others = lyrics(otherVoices);
  return screens.filter((screen, i) => {
    if (screen.kind !== "instrumental") {
      return true;
    }
    const isBefore = (s: LyricsScreen) => s.singStart < screen.endTimestamp;
    const endsBefore = lyrics([...screens.slice(0, i), ...others.filter(isBefore)]).flatMap((s) =>
      s.lines.map((line) => displayEndOf(line, s)),
    );
    const startsAfter = lyrics([
      ...screens.slice(i + 1),
      ...others.filter((s) => !isBefore(s)),
    ]).flatMap((s) => s.lines.map((line) => displayStartOf(line, s)));
    const start = Math.max(screen.startTimestamp ?? 0, ...endsBefore);
    const end = Math.min(screen.endTimestamp, ...startsAfter);
    if (end <= start) {
      return false;
    }
    const [bar] = screen.lines[0].segments;
    bar.timestamp = start;
    bar.endTimestamp = end;
    screen.startTimestamp = start;
    return true;
  });
}
