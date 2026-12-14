import { TAG_PATTERN } from "@/lib/voices";

export type PageSize = 2 | 3 | 4;

// Lyrics whose lines average this many letters or fewer get pages of four lines by default.
const SHORT_LINE_LETTERS = 16;
const SIZE_COST = 1;
const REPEAT_START_BONUS = 3;
const SENTENCE_END_BONUS = 1;
// An ellipsis marks a line that runs on, so it is no sentence end.
const SENTENCE_END = /(?<!\.\.)[.!?;:][\s"'»”’)\]]*$/;

// The lyric lines between two page breaks.
interface Block {
  // The plain text of each lyric line.
  lyrics: string[];
  // For each lyric line, the index of the first line of the text that belongs to it: the spacers
  // and tag lines right above it, or else the lyric line itself.
  heads: number[];
}

/**
 * Group the lyric lines of the text into blocks. A blank line, or a line of markup without a
 * slash, breaks the page. Spacers and tag lines belong to the lyric line below them.
 */
function blocks(lines: string[]): Block[] {
  const out: Block[] = [];
  let block: Block = { lyrics: [], heads: [] };
  let pending: number | null = null;
  lines.forEach((line, i) => {
    const tag = line.match(TAG_PATTERN)?.[0];
    const content = tag === undefined ? line : line.slice(tag.length);
    if (/[^\s/_|]/.test(content)) {
      block.lyrics.push(content.replaceAll("/", "").replace(/[_|]/g, " "));
      block.heads.push(pending ?? i);
      pending = null;
    } else if (tag === undefined && !content.includes("/")) {
      if (block.lyrics.length > 0) out.push(block);
      block = { lyrics: [], heads: [] };
      pending = null;
    } else {
      pending ??= i;
    }
  });
  if (block.lyrics.length > 0) out.push(block);
  return out;
}

/**
 * Mark the lyric lines that start a run of two or more lines repeated elsewhere in the song.
 * Lines are compared without case or punctuation.
 * A run starts where the lines above the run and above its repeat differ.
 */
function repeatStarts(lyrics: string[]): boolean[] {
  const keys = lyrics.map((lyric) =>
    lyric
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, " ")
      .trim(),
  );
  const same = (i: number, j: number) =>
    i >= 0 && j >= 0 && i < keys.length && j < keys.length && keys[i] === keys[j];
  return keys.map((_, i) =>
    keys.some(
      (_, j) =>
        // Two lines and their repeat must not overlap.
        Math.abs(i - j) >= 2 && same(i, j) && same(i + 1, j + 1) && !same(i - 1, j - 1),
    ),
  );
}

/**
 * Get the cost of a page break after each of the song's lyric lines.
 */
function breakCosts(lyrics: string[]): number[] {
  const starts = repeatStarts(lyrics);
  return lyrics.map((lyric, i) => {
    let cost = 0;
    if (starts[i + 1]) cost -= REPEAT_START_BONUS;
    if (SENTENCE_END.test(lyric)) cost -= SENTENCE_END_BONUS;
    return cost;
  });
}

/**
 * Get the lengths of the cheapest pages of 2 to 4 lines for a block,
 * where a page break after line `i` costs `breakCosts[i]`.
 * On a tie, the pages closer to `size` come first.
 */
function pageLengths(breakCosts: number[], size: PageSize): number[] {
  const lengths = [2, 3, 4].sort((a, b) => Math.abs(a - size) - Math.abs(b - size));
  const n = breakCosts.length;
  // cost[i] is the cost of the cheapest pages for the lines from i to the end, and end[i] is where
  // the first of those pages ends.
  const cost: number[] = Array(n + 1).fill(Infinity);
  const end: number[] = Array(n + 1).fill(n);
  cost[n] = 0;
  for (let i = n - 2; i >= 0; i--) {
    for (const length of lengths) {
      const next = i + length;
      if (next > n) continue;
      const pageBreak = next < n ? breakCosts[next - 1] : 0;
      const total = SIZE_COST * (length - size) ** 2 + pageBreak + cost[next];
      if (total < cost[i]) {
        cost[i] = total;
        end[i] = next;
      }
    }
  }
  const out: number[] = [];
  for (let i = 0; i < n; i = end[i]) out.push(end[i] - i);
  return out;
}

/**
 * Cut every block of lyric lines into pages near `size` lines. Every page break already in the text
 * stays.
 */
export function splitPages(text: string, size: PageSize): string {
  const lines = text.split("\n");
  const found = blocks(lines);
  const costs = breakCosts(found.flatMap((block) => block.lyrics));
  const breaks = new Set<number>();
  let first = 0;
  for (const block of found) {
    const blockCosts = costs.slice(first, first + block.lyrics.length);
    first += block.lyrics.length;
    let index = 0;
    for (const length of pageLengths(blockCosts, size).slice(0, -1)) {
      index += length;
      breaks.add(block.heads[index]);
    }
  }
  return lines.flatMap((line, i) => (breaks.has(i) ? ["", line] : [line])).join("\n");
}

/**
 * Suggest a page size for `splitPages`, or return null when every block holds fewer than four lyric
 * lines, too few to cut into pages of two lines or more.
 */
export function suggestPageSize(text: string): PageSize | null {
  const found = blocks(text.split("\n"));
  if (!found.some((block) => block.lyrics.length >= 4)) return null;
  const lyrics = found.flatMap((block) => block.lyrics);
  const letters = lyrics.reduce((sum, lyric) => sum + (lyric.match(/\p{L}/gu)?.length ?? 0), 0);
  return letters / lyrics.length <= SHORT_LINE_LETTERS ? 4 : 2;
}

/**
 * Get where an offset of `before` lands in `after`, when `after` differs from `before` only by
 * inserted line breaks. An offset at the start of a line stays at the start of that line.
 */
export function pagedOffset(before: string, after: string, offset: number): number {
  let j = 0;
  for (let i = 0; i < offset; i++, j++) {
    while (after[j] !== before[i]) j++;
  }
  if (offset < before.length) {
    while (after[j] !== before[offset]) j++;
  }
  return j;
}
