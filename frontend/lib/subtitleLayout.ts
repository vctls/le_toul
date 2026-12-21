// Laying out every voice's screens: where and when the video shows each line.

import { TITLE_SCREEN_DURATION } from "@/constants";
import {
  addGapCountIns,
  addInstrumentalScreens,
  addIntroInstrumentalScreen,
  addOverlappingCountIns,
  addQuickStartCountIn,
  addSharedInstrumentalScreens,
  addTitleScreen,
  applyStoredDisplayPeriods,
  deferScreenStarts,
  delaySong,
  dropHiddenCountIns,
  earliestStoredStart,
  endTitleScreenBy,
  fitInstrumentalScreens,
  makeRoomForTitleScreen,
  quickStartDelay,
  showLinesByTheirStart,
  titleScreenDelay,
} from "./adjustments";
import { minimumLead } from "./lineLeads";
import { wrapScreens } from "./lineRows";
import { createSharedPages, lineVoices, splitByVoice } from "./lyricsOrderFlow";
import {
  endLinesWithLyricsPages,
  endTrailingTimesAtLeads,
  fadeInstrumentalScreens,
  fadeLines,
  giveWayToStoredPeriods,
} from "./screenSlots";
import { displayQuickLinesEarly, placeStaggeredScreens } from "./staggeredLines";
import { FontLibrary } from "./textWidth";
import type { TimedSegment } from "./timedSegments";
import type { LineOrder } from "./timingsLyrics";
import {
  buildDisplayParams,
  compileLyricTimings,
  denormalizeTimestamps,
  optionsToFormatParams,
  resolveStarts,
  titleScreenOptions,
  type KaraokeOptions,
  type LineVoice,
  type LyricsScreen,
  type Timestamp,
  type VoiceTrack,
  type VoiceTrackRender,
} from "./timing";
import { assignVoiceLanes, screensBelowWithoutRoom, type LaneUnit } from "./voiceLanes";
import { wrapLongPagesAround } from "./wrapAround";

// What the pages that several voices share are made from.
interface SharedPages {
  voices: LineVoice[];
  order: LineOrder;
}

/**
 * Each voice's screens as the automatic rules lay them out, before any stored display period applies.
 * With `shared`, the voices share their pages, so the only screens are those of the shared pages.
 * Only the first voice gets the title screen.
 * The voices share one audio track, so when the title screen or a quick-start count-in delays it,
 * every voice moves by the same amount.
 */
function createAutomaticScreens(
  tracks: VoiceTrack[],
  songDuration: number,
  title: string,
  artist: string,
  fonts: FontLibrary,
  refusedBelow: Set<Timestamp>[] = [],
  shared?: SharedPages,
): LyricsScreen[][] {
  // A voice with no lyrics yet has no screens, and the decorators below index into screens[0].
  const firstStarts = (screensByVoice: LyricsScreen[][]) =>
    screensByVoice.filter((screens) => screens.length > 0).map(([first]) => first.firstTimestamp);

  const compiled = tracks.map(({ segments }) =>
    denormalizeTimestamps(compileLyricTimings(resolveStarts(segments)), songDuration),
  );
  const minLead = minimumLead(compiled);
  const primary = tracks[0].options;
  const quickStart = quickStartDelay(firstStarts(compiled), primary);
  const countsIn = primary.countInMode !== "none";
  const started = compiled.map((screens, i) =>
    countsIn && screens.length > 0
      ? addQuickStartCountIn(screens, tracks[i].options, quickStart)
      : screens,
  );
  const counted = shared
    ? [createSharedPages(started, tracks, shared.voices, shared.order)]
    : started;
  // A voice's gaps run between its own lines, on shared pages too.
  const countInEachVoice = (
    screens: LyricsScreen[],
    i: number,
    addCountIns: (screens: LyricsScreen[], options: KaraokeOptions) => void,
  ) => {
    if (shared) {
      splitByVoice(screens, shared.voices).forEach((own, voice) =>
        addCountIns(own, tracks[voice].options),
      );
    } else {
      addCountIns(screens, tracks[i].options);
    }
  };
  if (countsIn) {
    counted.forEach((screens, i) => countInEachVoice(screens, i, addGapCountIns));
  }

  const introLength = Math.min(...firstStarts(counted));
  const duration = primary.titleScreenDuration ?? TITLE_SCREEN_DURATION;
  const titled = primary.addTitleScreen && duration > 0 && counted[0].length > 0;
  const screensByVoice = counted.map((screens, i) => {
    const { options } = tracks[i];
    if (screens.length === 0) {
      return screens;
    }
    if (titled && i > 0) {
      screens = delaySong(screens, titleScreenDelay(introLength, duration));
    } else if (titled && primary.showTitle === false) {
      screens = makeRoomForTitleScreen(screens, introLength, duration);
    } else if (titled) {
      screens = addTitleScreen(screens, title, artist, introLength, duration);
    }
    wrapScreens(screens, options, titleScreenOptions(options), fonts);
    if (options.wrapLongPages !== false) {
      wrapLongPagesAround(screens, options, minLead);
    }
    if (options.addStaggeredLines) {
      screens = displayQuickLinesEarly(screens, options, minLead, refusedBelow[i]);
    }
    dropHiddenCountIns(screens, options);
    countInEachVoice(screens, i, addOverlappingCountIns);
    if (counted.length === 1 && options.instrumentalThreshold > 0) {
      screens = addIntroInstrumentalScreen(screens, options, titled ? duration : 0);
      screens = addInstrumentalScreens(screens, options);
    }
    return screens;
  });
  return counted.length > 1
    ? addSharedInstrumentalScreens(screensByVoice, primary, titled ? duration : 0)
    : screensByVoice;
}

/**
 * One voice's screens with its stored display periods applied.
 * Unlike `layOutVoices`, this leaves automatic periods that overlap a stored one as they are.
 */
export function createScreens(
  segments: TimedSegment[],
  songDuration: number,
  title: string,
  artist: string,
  options: KaraokeOptions,
  fonts: FontLibrary = new FontLibrary(),
): LyricsScreen[] {
  let [screens] = createAutomaticScreens(
    [{ voice: "", segments, options }],
    songDuration,
    title,
    artist,
    fonts,
  );
  screens = showLinesByTheirStart(screens);
  if (options.useStoredDisplayPeriods) {
    screens = applyStoredDisplayPeriods(screens);
    endTitleScreenBy(screens, earliestStoredStart(screens));
    screens = fitInstrumentalScreens(screens);
  }
  return screens;
}

// Each layout after the first refuses at least one more screen below the previous one.
const MAX_LAYOUTS = 8;

/**
 * Every voice's screens as the video lays them out, lanes included, in the order of `tracks`.
 * Heights come from the automatic periods and from the stored display starts that need room.
 * Otherwise stored periods only change when lines are shown.
 * A screen shown below the previous one that lacks room in the lanes is laid out again where its
 * own slots put it.
 * With Lyrics Order, the voices share their pages, and no voice gets a lane.
 * `order` then holds the order of the voices' lines. Without an order, the voices get lanes.
 */
export function layOutVoices(
  tracks: VoiceTrack[],
  songDuration: number,
  title: string,
  artist: string,
  fonts: FontLibrary = new FontLibrary(),
  order: LineOrder = [],
): VoiceTrackRender[] {
  // The title screen is global, so only the primary voice draws it.
  const voiceTracks: VoiceTrack[] = tracks.map((track, index) => ({
    ...track,
    options: index === 0 ? track.options : { ...track.options, addTitleScreen: false },
  }));
  if (tracks.length > 1 && tracks[0].options.voiceLayout === "lyrics" && order.length > 0) {
    return layOutSharedPages(voiceTracks, songDuration, title, artist, fonts, order);
  }
  const refusedBelow = tracks.map(() => new Set<Timestamp>());
  for (let layout = 1; ; layout++) {
    const { renders, cramped } = layOutVoicesOnce(
      voiceTracks,
      songDuration,
      title,
      artist,
      fonts,
      refusedBelow,
    );
    const withoutRoom = screensBelowWithoutRoom(renders, cramped);
    if (withoutRoom.length === 0 || layout === MAX_LAYOUTS) {
      return renders;
    }
    withoutRoom.forEach(({ voice, singStart }) => refusedBelow[voice].add(singStart));
  }
}

/**
 * Lay every voice's screens out once, never showing a screen of `refusedBelow` below the previous
 * screen. The sets hold the singing start of each refused screen, one set per voice.
 * Return the units whose lane is lower than their block too.
 */
function layOutVoicesOnce(
  tracks: VoiceTrack[],
  songDuration: number,
  title: string,
  artist: string,
  fonts: FontLibrary,
  refusedBelow: Set<Timestamp>[],
): { renders: VoiceTrackRender[]; cramped: LaneUnit[] } {
  const screensByVoice =
    tracks.length > 0
      ? createAutomaticScreens(tracks, songDuration, title, artist, fonts, refusedBelow)
      : [];
  const renders = tracks.map((track, index) => {
    // The primary voice shows its next screen from the end of the last one through a gap shorter
    // than the threshold, and through every gap when breaks are off, as it does on its own.
    const threshold = track.options.instrumentalThreshold;
    const screens =
      index > 0
        ? deferScreenStarts(screensByVoice[index])
        : tracks.length > 1 && threshold > 0
          ? deferScreenStarts(screensByVoice[0], threshold)
          : screensByVoice[0];
    return renderTrack(track, index, screens);
  });
  const cramped = assignVoiceLanes(renders);
  for (const render of renders) {
    placeStaggeredScreens(render.screens, render.options);
  }
  settleDisplayPeriods(renders, songDuration);
  return { renders, cramped };
}

/**
 * Lay out the pages that the voices share, then give each voice the lines it sings on them.
 */
function layOutSharedPages(
  tracks: VoiceTrack[],
  songDuration: number,
  title: string,
  artist: string,
  fonts: FontLibrary,
  order: LineOrder,
): VoiceTrackRender[] {
  const voices = lineVoices(tracks);
  const [pages] = createAutomaticScreens(tracks, songDuration, title, artist, fonts, [], {
    voices,
    order,
  });
  placeStaggeredScreens(pages, tracks[0].options);
  const screensByVoice = splitByVoice(pages, voices);
  const renders = tracks.map((track, index) => renderTrack(track, index, screensByVoice[index]));
  settleDisplayPeriods(renders, songDuration);
  return renders;
}

function renderTrack(
  { voice, options }: VoiceTrack,
  index: number,
  screens: LyricsScreen[],
): VoiceTrackRender {
  const styleName = styleNameForVoice(index);
  return {
    voice,
    styleName,
    displayParams: buildDisplayParams(optionsToFormatParams(options), styleName),
    screens,
    options,
  };
}

/**
 * Set when each line appears and leaves once every line has its height:
 * apply the stored display periods, make the automatic periods give way, and fade the lines.
 */
function settleDisplayPeriods(renders: VoiceTrackRender[], songDuration: number): void {
  for (const render of renders) {
    render.screens = showLinesByTheirStart(render.screens);
    if (render.options.useStoredDisplayPeriods) {
      render.screens = applyStoredDisplayPeriods(render.screens);
    }
  }
  // The title screen is global, so it gives way to every voice's stored periods.
  const storedStarts = renders
    .filter((render) => render.options.useStoredDisplayPeriods)
    .map((render) => earliestStoredStart(render.screens))
    .filter((start) => start !== undefined);
  if (renders.length > 0 && storedStarts.length > 0) {
    endTitleScreenBy(renders[0].screens, Math.min(...storedStarts));
  }
  endLinesWithLyricsPages(renders);
  giveWayToStoredPeriods(renders);
  endTrailingTimesAtLeads(renders);
  fadeLines(renders, songDuration);
  for (const render of renders) {
    render.screens = fitInstrumentalScreens(
      render.screens,
      renders.flatMap((other) => (other === render ? [] : other.screens)),
    );
    fadeInstrumentalScreens(render.screens);
  }
}

// Turn an arbitrary voice id into a valid, unique ASS style name.
function styleNameForVoice(index: number): string {
  return `V${index}`;
}
