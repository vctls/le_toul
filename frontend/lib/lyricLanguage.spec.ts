import { detectLanguage } from "./lyricLanguage";

test("detectLanguage tells French, Spanish and English apart", () => {
  expect(detectLanguage("Je ne sais pas pourquoi\nl'amour est dans la rue, et moi je reste")).toBe(
    "fr",
  );
  expect(detectLanguage("Quiero bailar contigo\nporque eres todo para mí, y nada más")).toBe("es");
  expect(detectLanguage("I don't know what to say\nwhen you are with me all the time")).toBe("en");
});

test("detectLanguage reads the markup as spaces", () => {
  expect(detectLanguage("I_don't_know_what_to_say\nwhen_you_are_with_me")).toBe("en");
});

test("detectLanguage returns null when no language stands out", () => {
  expect(
    detectLanguage("Ich weiß nicht, was soll es bedeuten, dass ich so traurig bin"),
  ).toBeNull();
  expect(detectLanguage("La la la, oh oh")).toBeNull();
  expect(detectLanguage("")).toBeNull();
});
