import { isOnGitHub, sourceUrl } from "@/constants";

describe("sourceUrl", () => {
  afterEach(() => {
    document.querySelector('meta[name="tuul-source-url"]')?.remove();
  });

  it("reads the SOURCE_URL the server renders into the page", () => {
    const meta = document.createElement("meta");
    meta.name = "tuul-source-url";
    meta.content = "https://example.test/my_fork";
    document.head.appendChild(meta);

    expect(sourceUrl()).toBe("https://example.test/my_fork");
  });

  it("falls back to Le Toul's repository when the setting is empty", () => {
    const meta = document.createElement("meta");
    meta.name = "tuul-source-url";
    meta.content = "";
    document.head.appendChild(meta);

    expect(sourceUrl()).toBe("https://github.com/vctls/le_toul");
  });
});

describe("isOnGitHub", () => {
  it("is true for a repository on github.com", () => {
    expect(isOnGitHub("https://github.com/vctls/le_toul")).toBe(true);
  });

  it("is false for a repository on another host", () => {
    expect(isOnGitHub("https://codeberg.org/someone/le_toul")).toBe(false);
  });

  it("is false for a URL that does not parse", () => {
    expect(isOnGitHub("not a url")).toBe(false);
  });
});
