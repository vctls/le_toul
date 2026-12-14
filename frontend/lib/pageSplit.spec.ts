import { pagedOffset, splitPages, suggestPageSize } from "./pageSplit";

/**
 * Get a block of `count` lines named after their position.
 */
function lines(count: number): string {
  return Array.from({ length: count }, (_, i) => `line ${i + 1}`).join("\n");
}

/**
 * Get the number of lines on each page of the text.
 */
function pageLengths(text: string): number[] {
  return text.split("\n\n").map((page) => page.split("\n").length);
}

describe("splitPages", () => {
  test("cuts a block into pages near the chosen size", () => {
    expect(pageLengths(splitPages(lines(4), 2))).toEqual([2, 2]);
    expect(pageLengths(splitPages(lines(4), 3))).toEqual([4]);
    expect(pageLengths(splitPages(lines(6), 2))).toEqual([2, 2, 2]);
    expect(pageLengths(splitPages(lines(6), 4))).toEqual([3, 3]);
    expect(pageLengths(splitPages(lines(9), 4))).toEqual([3, 3, 3]);
  });

  test("puts the pages closer to the chosen size first", () => {
    expect(pageLengths(splitPages(lines(5), 2))).toEqual([2, 3]);
    expect(pageLengths(splitPages(lines(5), 3))).toEqual([3, 2]);
    expect(pageLengths(splitPages(lines(7), 4))).toEqual([4, 3]);
  });

  test("leaves a block of three lines or fewer whole, and keeps every page break", () => {
    const text = `${lines(3)}\n\n${lines(2)}\n\n\n${lines(4)}`;
    expect(splitPages(text, 2)).toBe(
      `${lines(3)}\n\n${lines(2)}\n\n\nline 1\nline 2\n\nline 3\nline 4`,
    );
  });

  test("breaks a page after the end of a sentence", () => {
    const text = "one two\nthree four\nfive six.\nseven eight\nnine ten";
    expect(splitPages(text, 2)).toBe("one two\nthree four\nfive six.\n\nseven eight\nnine ten");
  });

  test("reads no sentence end in an ellipsis", () => {
    const text = "one two\nthree four\nfive six...\nseven eight\nnine ten";
    expect(splitPages(text, 2)).toBe("one two\nthree four\n\nfive six...\nseven eight\nnine ten");
  });

  test("starts a page at each run of lines repeated elsewhere in the song", () => {
    const text = [
      "first verse one",
      "first verse two",
      "first verse three",
      "Chorus line one",
      "Chorus line two",
      "second verse one",
      "second verse two",
      "chorus line one,",
      "chorus line two",
    ].join("\n");
    expect(pageLengths(splitPages(text, 2))).toEqual([3, 2, 2, 2]);
  });

  test("starts a page above the spacers and the voice tag of its first line", () => {
    const text = "[Bob]one\ntwo\nthree\n/\n[Al]\nfour\nfive";
    expect(splitPages(text, 3)).toBe("[Bob]one\ntwo\nthree\n\n/\n[Al]\nfour\nfive");
  });

  test("counts the lines of every voice in a block", () => {
    const text = "[Bob]one\n[Al]two\n[Bob]three\n[Al]four\n[Bob]five\n[Al]six";
    expect(pageLengths(splitPages(text, 2))).toEqual([2, 2, 2]);
  });
});

describe("suggestPageSize", () => {
  test("suggests no size when every block holds fewer than four lines", () => {
    expect(suggestPageSize(`${lines(3)}\n\n${lines(3)}`)).toBeNull();
  });

  test("suggests four lines for short lines, and two lines otherwise", () => {
    const short = Array(4).fill("Short and sweet").join("\n");
    const long = Array(4).fill("A rather longer line of made-up words").join("\n");
    expect(suggestPageSize(short)).toBe(4);
    expect(suggestPageSize(long)).toBe(2);
  });
});

test("pagedOffset keeps an offset on its letter across the inserted blank lines", () => {
  const before = lines(5);
  const after = splitPages(before, 2);
  const third = before.indexOf("line 3");
  expect(pagedOffset(before, after, third)).toBe(after.indexOf("line 3"));
  expect(pagedOffset(before, after, third + 2)).toBe(after.indexOf("line 3") + 2);
  expect(pagedOffset(before, after, 3)).toBe(3);
  expect(pagedOffset(before, after, before.length)).toBe(after.length);
});
