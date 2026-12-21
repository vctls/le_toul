import { range, sortBy } from "lodash-es";
import { GLYPH_BLOCK_RATIO } from "@/constants";
import { displayEndOf, displayStartOf } from "./adjustments";
import type { OverlayPage } from "./effects/layoutOverlay";
import type { VoiceTrackRender } from "./timing";

const LABEL_TEXT_LENGTH = 24;

/**
 * Get every lyrics page of every voice as drawn by the debug overlay:
 * its lane, its slots, and when it is shown.
 * A page shared by several voices is drawn once per voice, with the rows of that voice as its slots.
 */
export function overlayPages(renders: VoiceTrackRender[]): OverlayPage[] {
  return renders.flatMap(({ voice, screens, options }, voiceIndex) => {
    const { size } = options.font;
    const pages = screens.filter(({ kind, lines }) => kind === "lyrics" && lines.length > 0);
    return pages.map((screen, page) => {
      const rows = screen.lines.flatMap((_, i) => screen.rowSlotsOf(i));
      const slots = screen.shared ? sortBy(rows) : range(screen.slots);
      const slotTops = slots.map((slot) => screen.getLineY(slot, options));
      const used = new Set(rows);
      const firstWords = screen.lines[0].segments
        .filter(({ countIn }) => !countIn)
        .map(({ text }) => text)
        .join("")
        .trim()
        .slice(0, LABEL_TEXT_LENGTH);
      return {
        voice: voiceIndex,
        label: `${voice ? `[${voice}] ` : ""}p${page + 1} ${firstWords}`,
        shownFrom: Math.min(...screen.lines.map((line) => displayStartOf(line, screen))),
        shownUntil: Math.max(...screen.lines.map((line) => displayEndOf(line, screen))),
        lane: screen.lane,
        slotTops,
        spacers: slots.map((slot) => !used.has(slot)),
        bottom: slotTops[slotTops.length - 1] + size * GLYPH_BLOCK_RATIO,
      };
    });
  });
}
