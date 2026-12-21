import { expect, test } from "@playwright/test";
import path from "path";
import {
  enableAdvancedMode,
  getFixturePath,
  getFixturesDir,
  navigateToTab,
  setupTestEnvironment,
  TabId,
  expectLyricsText,
  exactFieldFor,
  fieldFor,
  openSettingsSection,
  radioFor,
} from "./utils";

test.describe("Starting over", () => {
  test.beforeEach(async ({ page }) => {
    await setupTestEnvironment(page);
    await navigateToTab(page, TabId.SongInfo);
    await page
      .locator('[name="lyrics-file-upload"] input[type="file"]')
      .setInputFiles(getFixturePath("lyrics.txt"));
    await page.getByRole("navigation").getByRole("button", { name: "Start Over" }).click();
  });

  test("offers the current files for download before discarding them", async ({ page }) => {
    await expect(page.locator(".modal-card-title")).toHaveText("Start over?");
    await expect(page.locator(".modal-card-body .source-file-links")).toContainText("lyrics.txt");

    await page.getByRole("dialog").getByRole("button", { name: "Start over" }).click();

    await expect(page.locator(".modal-card")).toBeHidden();
    await expect(page.locator('[name="lyrics-file-upload"] .file-name')).toHaveText(
      "No file chosen",
    );
    await navigateToTab(page, TabId.LyricInput);
    await expectLyricsText(page, "");
  });

  test("keeps everything when declined", async ({ page }) => {
    await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();

    await expect(page.locator(".modal-card")).toBeHidden();
    await expect(page.locator('[name="lyrics-file-upload"] .file-name')).toHaveText("lyrics.txt");
  });

  test("sets the highlight back to a sweep", async ({ page }) => {
    await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
    await enableAdvancedMode(page);
    await navigateToTab(page, TabId.Submit);
    await openSettingsSection(page, "Lyric Display");
    const highlight = page.getByRole("combobox", { name: "Highlight" });
    await highlight.selectOption({ label: "Instant" });

    await page.getByRole("navigation").getByRole("button", { name: "Start Over" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Start over" }).click();

    await expect(page).toHaveURL(/#song$/);
    await page.reload();
    await navigateToTab(page, TabId.Submit);
    await openSettingsSection(page, "Lyric Display");
    await expect(highlight).toHaveValue("sweep");
  });

  test("resets the count-in settings", async ({ page }) => {
    await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
    await navigateToTab(page, TabId.Submit);
    await fieldFor(page, "Count-Ins").locator("label.button", { hasText: "Screen start" }).click();
    const gap = fieldFor(page, "Count-In Gap").locator('input[type="number"]');
    await gap.fill("1.5");
    await gap.blur();

    await page.getByRole("navigation").getByRole("button", { name: "Start Over" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Start over" }).click();

    await expect(page).toHaveURL(/#song$/);
    await page.reload();
    await navigateToTab(page, TabId.Submit);
    await expect(radioFor(page, "Count-Ins", "line")).toBeChecked();
    await expect(gap).toHaveValue("3");
  });

  for (const resetsLayout of [false, true]) {
    test(`${resetsLayout ? "resets" : "keeps"} the lyrics layout as asked`, async ({ page }) => {
      await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
      await navigateToTab(page, TabId.Submit);
      await openSettingsSection(page, "Lyric Display");
      await fieldFor(page, "Lyric Vertical Alignment")
        .locator("label.button", { hasText: "Top" })
        .click();
      await expect(radioFor(page, "Lyric Vertical Alignment", "0")).toBeChecked();

      await page.getByRole("navigation").getByRole("button", { name: "Start Over" }).click();
      const dialog = page.getByRole("dialog");
      await expect(dialog.getByRole("checkbox", { name: "Lyrics layout" })).not.toBeChecked();
      if (resetsLayout) {
        await dialog.getByText("Lyrics layout", { exact: true }).click();
      }
      await dialog.getByRole("button", { name: "Start over" }).click();

      await expect(page).toHaveURL(/#song$/);
      await page.reload();
      await navigateToTab(page, TabId.Submit);
      await openSettingsSection(page, "Lyric Display");
      await expect(
        radioFor(page, "Lyric Vertical Alignment", resetsLayout ? "1" : "0"),
      ).toBeChecked();
    });
  }

  for (const resetsStyling of [false, true]) {
    test(`keeps the uploaded fonts, and ${resetsStyling ? "resets" : "keeps"} the fonts and colors as asked`, async ({
      page,
    }) => {
      await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
      await page
        .getByLabel("Font files")
        .setInputFiles(path.join(getFixturesDir(), "fonts", "NotoSans-Bold.ttf"));
      await navigateToTab(page, TabId.Submit);
      await page.getByRole("button", { name: "Fonts and Colors" }).click();
      const fontSelect = exactFieldFor(page, "Font").first().locator("select");
      const primaryColor = page.getByLabel("primary color hex code", { exact: true });
      await fontSelect.selectOption("Noto Sans Bold");
      await primaryColor.fill("#ff8800");
      await primaryColor.press("Enter");
      await expect(primaryColor).toHaveValue("#ff8800");

      await page.getByRole("navigation").getByRole("button", { name: "Start Over" }).click();
      const dialog = page.getByRole("dialog");
      await expect(dialog.getByRole("checkbox", { name: "Fonts and colors" })).not.toBeChecked();
      if (resetsStyling) {
        await dialog.getByText("Fonts and colors", { exact: true }).click();
      }
      await dialog.getByRole("button", { name: "Start over" }).click();

      await expect(page).toHaveURL(/#song$/);
      await page.reload();
      await expect(
        page.getByRole("list", { name: "Uploaded fonts" }).getByRole("listitem"),
      ).toHaveText([/Noto Sans Bold/]);
      await navigateToTab(page, TabId.Submit);
      const trigger = page.getByRole("button", { name: "Fonts and Colors" });
      if ((await trigger.getAttribute("aria-expanded")) !== "true") {
        await trigger.click();
      }
      await expect(fontSelect).toHaveValue(resetsStyling ? "Trebuchet MS" : "Noto Sans Bold");
      await expect(primaryColor).toHaveValue(resetsStyling ? "#7957d5" : "#ff8800");
    });
  }
});
