import { TAG_PATTERN } from "@/lib/voices";

export type PageSize = 2 | 3 | 4;

// A block of four lines stays whole, so that splitting the lyrics again keeps a page of four lines
// made by hand.
const MAX_WHOLE_BLOCK = 4;
// Lyrics whose lines average this many letters or fewer get pages of four lines by default.
const SHORT_LINE_LETTERS = 16;
const SIZE_COST = 5;
const PUNCTUATION_COST = 4;
const SENTENCE_END = /[.!?;:…][\s"'»”’)\]]*$/;
const COMMA_END = /,[\s"'»”’)\]]*$/;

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
 * Get the cost of a page break after `lyric`.
 */
function breakCost(lyric: string): number {
  if (SENTENCE_END.test(lyric)) return -PUNCTUATION_COST;
  if (COMMA_END.test(lyric)) return PUNCTUATION_COST;
  return 0;
}

/**
 * Get the lengths of the cheapest pages of 2 to 4 lines for the lyric lines of a block. On a tie,
 * the pages closer to `size` come first.
 */
function pageLengths(lyrics: string[], size: PageSize): number[] {
  const lengths = [2, 3, 4].sort((a, b) => Math.abs(a - size) - Math.abs(b - size));
  const n = lyrics.length;
  // cost[i] is the cost of the cheapest pages for the lines from i to the end, and end[i] is where
  // the first of those pages ends.
  const cost: number[] = Array(n + 1).fill(Infinity);
  const end: number[] = Array(n + 1).fill(n);
  cost[n] = 0;
  for (let i = n - 2; i >= 0; i--) {
    for (const length of lengths) {
      const next = i + length;
      if (next > n) continue;
      const pageBreak = next < n ? breakCost(lyrics[next - 1]) : 0;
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
 * Cut every block of more than four lyric lines into pages near `size` lines. Every page break
 * already in the text stays.
 */
export function splitPages(text: string, size: PageSize): string {
  const lines = text.split("\n");
  const breaks = new Set<number>();
  for (const block of blocks(lines)) {
    if (block.lyrics.length <= MAX_WHOLE_BLOCK) continue;
    let index = 0;
    for (const length of pageLengths(block.lyrics, size).slice(0, -1)) {
      index += length;
      breaks.add(block.heads[index]);
    }
  }
  return lines.flatMap((line, i) => (breaks.has(i) ? ["", line] : [line])).join("\n");
}

/**
 * Suggest a page size for `splitPages`, or return null when no block holds more than four lyric
 * lines.
 */
export function suggestPageSize(text: string): PageSize | null {
  const found = blocks(text.split("\n"));
  if (!found.some((block) => block.lyrics.length > MAX_WHOLE_BLOCK)) return null;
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
