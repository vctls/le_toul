// Giving each voice a lane of the canvas while it is shown with another voice.

import { isEqual, sortBy, sum } from "lodash-es";
import { displayEndOf, displayStartOf } from "./adjustments";
import { sameHeight } from "./screenSlots";
import { unstagger } from "./staggeredLines";
import {
  lyricsArea,
  slotsHeight,
  type KaraokeOptions,
  type Lane,
  type LyricsScreen,
  type Timestamp,
  type VoiceTrackRender,
} from "./timing";

/**
 * Check whether two screens are shown at the same time.
 */
function screensOverlapInTime(a: LyricsScreen, b: LyricsScreen): boolean {
  if (a.startTimestamp == null || b.startTimestamp == null) {
    return false;
  }
  return shownFrom(a) < b.endTimestamp && shownFrom(b) < a.endTimestamp;
}

/**
 * When the screen's first line appears, which a line shown early puts before the screen's start.
 */
function shownFrom(screen: LyricsScreen): Timestamp {
  return Math.min(
    screen.startTimestamp ?? 0,
    ...screen.lines.flatMap((line) => line.customDisplayStartTime ?? []),
  );
}

// Screens of one voice that share a lane.
export interface LaneUnit {
  voice: number;
  screens: LyricsScreen[];
  // The height of the unit's tallest block.
  need: number;
  lane: Lane | null;
}

/**
 * Get the height of a screen's block, from the top of its first slot to the bottom of the glyphs in
 * its last slot.
 * The slots of a screen shown below the previous one that lie past the previous screen's slots count
 * twice, since its block is centred on the previous screen's slots.
 */
function blockHeight(screen: LyricsScreen, options: KaraokeOptions): number {
  const past = Math.max(0, screen.slots - (screen.positionAsSlotCount ?? screen.slots));
  return slotsHeight(screen.slots + past, options.font.size, options.lineSpacing);
}

/**
 * Group each voice's screens into units that share a lane: a screen, then the staggered screens and
 * the screens shown below the previous one after it, for as long as the unit and the screen both
 * overlap another voice.
 * A staggered screen's early lines only fill the slots left by the previous screen's lines
 * when both screens are in the same lane.
 * Following a staggered screen that overlaps no other voice into a lane would put every screen
 * staggered after it in that lane too, possibly down to the end of the song.
 */
function laneUnits(renders: VoiceTrackRender[]): LaneUnit[] {
  const units: LaneUnit[] = [];
  renders.forEach(({ screens, options }, voice) => {
    const others = renders.flatMap((render, other) => (other === voice ? [] : render.screens));
    let unit: LaneUnit | undefined;
    let unitOverlaps = false;
    for (const screen of screens) {
      const overlaps = others.some((other) => screensOverlapInTime(screen, other));
      if (unit && (screen.staggered || screen.earlyBelow) && overlaps && unitOverlaps) {
        unit.screens.push(screen);
        unit.need = Math.max(unit.need, blockHeight(screen, options));
      } else {
        unit = { voice, screens: [screen], need: blockHeight(screen, options), lane: null };
        units.push(unit);
        unitOverlaps = overlaps;
      }
    }
  });
  return units;
}

/**
 * Check whether a screen of `a` and a screen of `b` are shown at the same time.
 */
function unitsOverlap(a: LaneUnit, b: LaneUnit): boolean {
  return a.screens.some((screen) => b.screens.some((other) => screensOverlapInTime(screen, other)));
}

/**
 * Get the lane of `unit`, between the lanes of the voices above and below it and inside `area`.
 * Each voice that overlaps the unit gets the height its tallest overlapping block needs, plus an
 * equal share of the height left over. When the voices need more than the area, every share
 * shrinks in proportion.
 * A lane in `placed` stays where it is, so the unit's lane only takes the height those lanes leave.
 */
function laneFor(
  unit: LaneUnit,
  overlapping: LaneUnit[],
  placed: Set<LaneUnit>,
  area: { top: number; bottom: number },
): Lane {
  const height = area.bottom - area.top;
  const needs = new Map<number, number>([[unit.voice, unit.need]]);
  for (const { voice, need } of overlapping) {
    needs.set(voice, Math.max(needs.get(voice) ?? 0, need));
  }
  const voices = sortBy([...needs.keys()]);
  const total = sum([...needs.values()]);
  const share = (voice: number) =>
    total <= height
      ? needs.get(voice)! + (height - total) / voices.length
      : (needs.get(voice)! * height) / total;
  let top = area.top + sum(voices.filter((voice) => voice < unit.voice).map(share));
  let bottom = top + share(unit.voice);

  const fixed = overlapping.flatMap((other) =>
    other.lane && placed.has(other) ? [{ voice: other.voice, lane: other.lane }] : [],
  );
  const upper = Math.max(
    area.top,
    ...fixed.filter(({ voice }) => voice < unit.voice).map(({ lane }) => lane.top + lane.height),
  );
  const lower = Math.min(
    area.bottom,
    ...fixed.filter(({ voice }) => voice > unit.voice).map(({ lane }) => lane.top),
  );
  top = Math.max(top, upper);
  bottom = Math.min(bottom, lower);
  if (bottom - top < unit.need) {
    // The lane grows around its middle, as far as the placed lanes allow.
    const grown = Math.max(0, Math.min(unit.need, lower - upper));
    top = Math.min(Math.max((top + bottom) / 2 - grown / 2, upper), lower - grown);
    bottom = top + grown;
  }
  return { top: Math.round(top), height: Math.round(bottom) - Math.round(top) };
}

/**
 * Give a lane to each unit of screens that overlaps another voice, so that simultaneous voices
 * stack as separate blocks, the first voice on top, instead of libass's collision avoidance
 * interleaving them.
 * The lanes lie between the first voice's margins.
 * The lanes are placed in the order their units appear, and a lane never moves for a later one.
 * Any other screen keeps its full-height layout.
 * This runs on the automatic periods, before stored periods apply.
 * Return the units whose lane is lower than their block.
 */
export function assignVoiceLanes(renders: VoiceTrackRender[]): LaneUnit[] {
  const units = laneUnits(renders);
  const placed = new Set<LaneUnit>();
  const appears = (unit: LaneUnit) => shownFrom(unit.screens[0]);
  for (const unit of sortBy(units, [appears, ({ voice }) => voice])) {
    const overlapping = units.filter(
      (other) => other.voice !== unit.voice && unitsOverlap(unit, other),
    );
    if (overlapping.length > 0) {
      unit.lane = laneFor(unit, overlapping, placed, lyricsArea(renders[0].options));
    }
    placed.add(unit);
  }
  for (const { screens, lane } of units) {
    screens.forEach((screen) => (screen.lane = lane && { ...lane }));
  }
  // A staggered screen's early lines need the lane of the screen before it.
  for (const render of renders) {
    for (const [i, screen] of render.screens.entries()) {
      const previous = render.screens[i - 1];
      if (i > 0 && screen.staggered && !isEqual(previous.lane, screen.lane)) {
        unstagger(previous, screen, render.options);
      }
    }
  }
  // Lane heights are rounded.
  return units.filter(({ lane, need }) => lane && lane.height < need - 1);
}

/**
 * Get the screens shown below the previous screen that lack room once the voices have lanes.
 * Such a screen lacks room in another lane than the previous screen's, when its lane is lower than
 * its block or the previous screen's block, when a lane of another voice shown at the same time is
 * lower than that voice's block, or when one of its lines meets a line of another voice.
 */
export function screensBelowWithoutRoom(
  renders: VoiceTrackRender[],
  cramped: LaneUnit[],
): { voice: number; singStart: Timestamp }[] {
  const placed = renders.map(({ screens, options }) =>
    screens
      .filter(({ kind }) => kind === "lyrics")
      .flatMap((screen) =>
        screen.lines.map((line, i) => ({
          screen,
          start: displayStartOf(line, screen),
          end: displayEndOf(line, screen),
          ...screen.getLineBounds(i, options),
        })),
      ),
  );
  const found: { voice: number; singStart: Timestamp }[] = [];
  renders.forEach(({ screens, options }, voice) => {
    screens.forEach((screen, i) => {
      if (i === 0 || !screen.earlyBelow) {
        return;
      }
      const previous = screens[i - 1];
      const lane = screen.lane?.height ?? Infinity;
      // Lane heights are rounded.
      const crowded =
        Math.max(blockHeight(screen, options), blockHeight(previous, options)) > lane + 1 ||
        cramped.some(
          (unit) =>
            unit.voice !== voice &&
            unit.screens.some((other) => screensOverlapInTime(other, screen)),
        );
      const others = placed.filter((_, other) => other !== voice).flat();
      const meets = placed[voice]
        .filter((line) => line.screen === screen)
        .some((line) =>
          others.some(
            (other) =>
              sameHeight(line, other) &&
              Math.min(line.end, other.end) - Math.max(line.start, other.start) > 0,
          ),
        );
      if (!isEqual(previous.lane, screen.lane) || crowded || meets) {
        found.push({ voice, singStart: screen.singStart });
      }
    });
  });
  return found;
}
