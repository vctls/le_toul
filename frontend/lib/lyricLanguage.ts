import type { SplitLanguage } from "@/lib/syllableSplit";

type Language = SplitLanguage | "de";

// Words common in one language and absent or rare in the others. German is a decoy, so that
// German lyrics are not taken for French or English.
const WORDS: Record<Language, Set<string>> = {
  fr: words(
    "le les et je il elle nous vous est pas une des du dans pour sur qui ce mais avec sont au aux " +
      "mon ton ses mes tes moi toi plus tout comme être suis c'est j'ai l' d' j' qu' c' n' s' m' t'",
  ),
  es: words(
    "el los las una es por con para lo pero su sus mi al del como más muy eres soy estoy está " +
      "todo nada quiero porque cuando donde sin sí ya hay tú",
  ),
  en: words(
    "the and you i to of it in my is that your be we for all this with so don't i'm what but " +
      "can just know when they are was",
  ),
  de: words(
    "und ich nicht die der das ist mit ein eine auf wir mich dich mir dir auch noch sein kann " +
      "wenn aber nur sich zu",
  ),
};

// The best language needs this share of the words, and this many times the runner-up's hits.
const MIN_SHARE = 0.08;
const MIN_LEAD = 2;

/**
 * Split a string of words separated by spaces into a set.
 */
function words(list: string): Set<string> {
  return new Set(list.split(" "));
}

/**
 * Return the lyrics' words in lower case. A French elision counts as a word of its own, so that
 * "l'amour" gives "l'" and "amour".
 */
function lyricWords(text: string): string[] {
  const plain = text.toLowerCase().replaceAll("/", "").replace(/[_|]/g, " ");
  return [...plain.matchAll(/[a-zà-ÿœæñ]+['’]?/g)].flatMap(([match]) => {
    const word = match.replaceAll("’", "'");
    const elision = /^([ldjcnsmt]|qu)'([^h].*|h[aeiouy].*)$/.exec(word);
    return elision ? [elision[1] + "'", elision[2]] : [word];
  });
}

/**
 * Guess whether the lyrics are French, Spanish or English from their most common words, or
 * return null when no language stands out.
 */
export function detectLanguage(text: string): SplitLanguage | null {
  const tokens = lyricWords(text);
  const hits = (Object.keys(WORDS) as Language[])
    .map((language) => ({
      language,
      count: tokens.filter((t) => WORDS[language].has(t)).length,
    }))
    .sort((a, b) => b.count - a.count);
  const [best, second] = hits;
  if (best.language === "de" || best.count === 0) return null;
  if (best.count < MIN_SHARE * tokens.length || best.count < MIN_LEAD * second.count) return null;
  return best.language;
}
