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
import {
  endTrailingTimesAtLeads,
  fadeInstrumentalScreens,
  fadeLines,
  giveWayToStoredPeriods,
} from "./screenSlots";
import { displayQuickLinesEarly, placeStaggeredScreens } from "./staggeredLines";
import { FontLibrary } from "./textWidth";
import type { TimedSegment } from "./timedSegments";
import {
  buildDisplayParams,
  compileLyricTimings,
  denormalizeTimestamps,
  optionsToFormatParams,
  resolveStarts,
  titleScreenOptions,
  type KaraokeOptions,
  type LyricsScreen,
  type Timestamp,
  type VoiceTrack,
  type VoiceTrackRender,
} from "./timing";
import { assignVoiceLanes, screensBelowWithoutRoom, type LaneUnit } from "./voiceLanes";

/**
 * Each voice's screens as the automatic rules lay them out, before any stored display period applies.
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
): LyricsScreen[][] {
  // A voice with no lyrics yet has no screens, and the decorators below index into screens[0].
  const firstStarts = (screensByVoice: LyricsScreen[][]) =>
    screensByVoice
      .filter((screens) => screens.length > 0)
      .map(([first]) => first.lines[0].timestamp);

  const compiled = tracks.map(({ segments }) =>
    denormalizeTimestamps(compileLyricTimings(resolveStarts(segments)), songDuration),
  );
  const minLead = minimumLead(compiled);
  const primary = tracks[0].options;
  const quickStart = quickStartDelay(firstStarts(compiled), primary);
  const counted = compiled.map((screens, i) => {
    const { options } = tracks[i];
    if (screens.length === 0 || options.countInMode === "none") {
      return screens;
    }
    return addGapCountIns(addQuickStartCountIn(screens, options, quickStart), options);
  });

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
    if (options.addStaggeredLines) {
      screens = displayQuickLinesEarly(screens, options, minLead, refusedBelow[i]);
    }
    screens = addOverlappingCountIns(screens, options);
    if (tracks.length === 1 && options.instrumentalThreshold > 0) {
      screens = addIntroInstrumentalScreen(screens, options, titled ? duration : 0);
      screens = addInstrumentalScreens(screens, options);
    }
    return screens;
  });
  return tracks.length > 1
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
 */
export function layOutVoices(
  tracks: VoiceTrack[],
  songDuration: number,
  title: string,
  artist: string,
  fonts: FontLibrary = new FontLibrary(),
): VoiceTrackRender[] {
  const refusedBelow = tracks.map(() => new Set<Timestamp>());
  for (let layout = 1; ; layout++) {
    const { renders, cramped } = layOutVoicesOnce(
      tracks,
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
  // The title and instrumental-break screens are global: only the primary voice draws them.
  // Count-ins stay per voice.
  const voiceTracks: VoiceTrack[] = tracks.map((track, index) => ({
    ...track,
    options: index === 0 ? track.options : { ...track.options, addTitleScreen: false },
  }));
  const screensByVoice =
    tracks.length > 0
      ? createAutomaticScreens(voiceTracks, songDuration, title, artist, fonts, refusedBelow)
      : [];
  const renders: VoiceTrackRender[] = voiceTracks.map(({ voice, options }, index) => {
    // The primary voice shows its next screen from the end of the last one through a gap shorter
    // than the threshold, and through every gap when breaks are off, as it does on its own.
    const threshold = options.instrumentalThreshold;
    const screens =
      index > 0
        ? deferScreenStarts(screensByVoice[index])
        : tracks.length > 1 && threshold > 0
          ? deferScreenStarts(screensByVoice[0], threshold)
          : screensByVoice[0];
    const styleName = styleNameForVoice(index);
    return {
      voice,
      styleName,
      displayParams: buildDisplayParams(optionsToFormatParams(options), styleName),
      screens,
      options,
    };
  });
  const cramped = assignVoiceLanes(renders);
  for (const render of renders) {
    placeStaggeredScreens(render.screens, render.options);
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
  return { renders, cramped };
}

// Turn an arbitrary voice id into a valid, unique ASS style name.
function styleNameForVoice(index: number): string {
  return `V${index}`;
}
