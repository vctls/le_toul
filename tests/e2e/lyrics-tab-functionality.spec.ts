import { test, expect, Page } from "@playwright/test";
import {
  setupTestEnvironment,
  navigateToTab,
  TabId,
  loadAndEnterLyrics,
  loadFixtureFile,
  splitLyricsIntoWords,
  toggleMagicSlashes,
  expectLyricsText,
  expectDialogRemoved,
  lyricsEditor,
  lyricsText,
  magicSlashesCheckbox,
} from "./utils";

// The fixture's last line holds this word twice, for magic slashes to copy a slash across.
const REPEATED_WORD = "was";

/**
 * Replaces every whole `word` in underscored lyrics with `replacement`.
 */
function replaceWord(lyrics: string, word: string, replacement: string): string {
  return lyrics.replace(new RegExp(`(?<=^|[_\\n])${word}(?=[_\\n]|$)`, "g"), replacement);
}

/**
 * Puts the cursor `offset` characters into the last occurrence of `word` in the lyrics.
 */
async function moveIntoLastOccurrence(page: Page, lyrics: string, word: string, offset: number) {
  await lyricsEditor(page).focus();
  await page.keyboard.press("ControlOrMeta+End");
  for (let i = 0; i < lyrics.length - lyrics.lastIndexOf(word) - offset; i++) {
    await page.keyboard.press("ArrowLeft");
  }
}

test.describe("Lyrics Tab Functionality", () => {
  test.beforeEach(async ({ page }) => {
    await setupTestEnvironment(page);
  });

  test("Lyrics tab functionality - Auto-split into words and Magic Slashes", async ({ page }) => {
    await navigateToTab(page, TabId.LyricInput);

    // The fixture's words, typed without its markup.
    const fixture = await loadFixtureFile("lyrics.txt");
    const underscored = fixture.replaceAll("/", "");
    await loadAndEnterLyrics(page, underscored.replaceAll("_", " "));

    await splitLyricsIntoWords(page);
    await expectLyricsText(page, underscored);

    // Magic Slashes is on by default.
    await expect(magicSlashesCheckbox(page)).toBeChecked();

    // A slash typed into the last occurrence of the word lands in the other one too.
    await moveIntoLastOccurrence(page, underscored, REPEATED_WORD, 2);
    await page.keyboard.type("/");
    const oneSlash = replaceWord(underscored, REPEATED_WORD, "wa/s");
    await expectLyricsText(page, oneSlash);

    // So does a second slash in the same word.
    await moveIntoLastOccurrence(page, oneSlash, "wa/s", 1);
    await page.keyboard.type("/");
    await expectLyricsText(page, replaceWord(underscored, REPEATED_WORD, "w/a/s"));

    // With Magic Slashes off, a slash stays in the word it was typed into.
    await loadAndEnterLyrics(page, "Hello hello hello");
    await splitLyricsIntoWords(page);
    await expectLyricsText(page, "Hello_hello_hello");

    await toggleMagicSlashes(page, false);
    await expect(magicSlashesCheckbox(page)).not.toBeChecked();

    await lyricsEditor(page).focus();
    await page.keyboard.press("Home");
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowRight");
    await page.keyboard.type("/");
    await expectLyricsText(page, "He/llo_hello_hello");
  });

  test("Auto-split pre-selects the detected language and a page size", async ({ page }) => {
    await navigateToTab(page, TabId.LyricInput);
    const autoSplit = page.getByRole("button", { name: "Auto-split" });
    const dialog = page.getByRole("dialog", { name: "Auto-split" });
    const language = dialog.getByRole("combobox", { name: "Language" });
    const split = dialog.getByRole("button", { name: "Split" });

    const fixture = await loadFixtureFile("lyrics.txt");
    const words = fixture.replaceAll("/", "").replaceAll("_", " ");
    await loadAndEnterLyrics(page, `${words}\n${words}`);
    await autoSplit.click();
    await expect(language).toHaveValue("en");
    await expect(dialog.getByRole("combobox", { name: "Lines per page" })).toHaveValue("2");
    await split.click();
    await expect
      .poll(() => lyricsText(page))
      .toMatch(/^Went_out_last_night,_had_a_great_big_fight\n[^\n]+\n\nI_/);

    // No language is detected, so the first split only underscores the words.
    await loadAndEnterLyrics(page, "Surprise, tonight\nHell/o there");
    await autoSplit.click();
    await split.click();
    await expectLyricsText(page, "Surprise,_tonight\nHell/o there");
    await expectDialogRemoved(page, "Auto-split");
    await autoSplit.click();
    await language.selectOption("English");
    await split.click();
    await expectLyricsText(page, "Sur/prise,_to/night\nHell/o there");
  });
});
