import { TAG_PATTERN } from "@/lib/voices";

export type SplitLanguage = "fr" | "es" | "en";

const APOSTROPHES = "'’";
const HYPHENS = "-‐‑";
const LETTER_OR_DIGIT = /[\p{L}\p{N}]/u;
const LETTER = /\p{L}/u;

const VOWELS: Record<SplitLanguage, Set<string>> = {
  fr: new Set("aàâäeéèêëiîïoôöuùûüyÿœæ"),
  es: new Set("aáàeéèiíìoóòuúùüy"),
  en: new Set("aeiouyéè"),
};

/**
 * Get every two-letter string made of a letter of `firsts` followed by a letter of `seconds`.
 */
function pairs(firsts: string, seconds: string): string[] {
  return [...firsts].flatMap((a) => [...seconds].map((b) => a + b));
}

// The consonant pairs that may open a syllable after a vowel.
const ONSET_PAIRS: Record<SplitLanguage, Set<string>> = {
  fr: new Set(pairs("bcdfgkptv", "lr").filter((p) => !["dl", "tl", "vl"].includes(p))),
  es: new Set([...pairs("bcfgkp", "l"), ...pairs("bcdfgkpt", "r")]),
  en: new Set([
    ...pairs("bcdfgkpt", "lr").filter((p) => p !== "dl" && p !== "tl"),
    ...["thr", "shr", "chr", "phr", "phl"],
  ]),
};

// The digraphs go longest first, so that "tch" wins over "ch".
const DIGRAPHS: Record<SplitLanguage, string[]> = {
  fr: ["ch", "ph", "th", "gn"],
  es: ["ch", "ll", "rr"],
  en: ["tch", "ch", "sh", "th", "ph", "wh", "ck", "gh"],
};

// French words starting with an aspirated h, which blocks elision: "le haut", not "l'haut".
const H_ASPIRE = (
  "haut hasard héros honte haine hors hibou hache hall hant hurl hutte hériss holland " +
  "hongr hareng haricot harpe hâte hamac hamster hangar hameau hanche handicap harcel " +
  "hardi hargn haie hêtre heurt hiérarch hiss hoch hockey homard hoquet horde hotte " +
  "houle housse hue huit hublot"
).split(" ");

// French words in -ent whose last syllable is sounded, unlike a verb's "ils chantent".
const FR_NON_VERB_ENT = new Set(
  (
    "souvent comment content parent accident argent président client talent serpent " +
    "torrent évident différent présent absent urgent agent patient orient prudent " +
    "violent excellent récent innocent intelligent silent régent strident ardent " +
    "décent indécent ascent adolescent couvent"
  ).split(" "),
);
// French verbs in -ment, unlike the adverbs and nouns in -ment.
const FR_MENT_VERBS = new Set("aiment sèment dorment ferment fument riment priment".split(" "));

// English suffixes after which the e of a compound word is silent: lone-ly, some-where.
const EN_COMPOUND_SUFFIXES = (
  "ly ment ments ful fully less ness some teen ty yard style free hand hill seen day thing " +
  "one body where time times how way foot land light line"
).split(" ");
const EN_COMPOUND_SUFFIX = new RegExp(`[^aeiouy]e(?=(${EN_COMPOUND_SUFFIXES.join("|")})$)`);

// English adjectives in -ed whose e is sounded.
const EN_ED_ADJECTIVES = new Set(
  "wicked naked wretched crooked ragged rugged jagged beloved".split(" "),
);

// A French song holding an apostrophe for a dropped e (j'suis, p'tit) in more than this share of
// its lines is sung colloquially, and drops nearly all its other e caducs too.
const COLLOQUIAL_SHARE = 0.05;

interface Word {
  // The token's offset, leading punctuation included.
  start: number;
  firstLetter: number;
  // The word's letters in lower case, apostrophes and hyphens kept.
  text: string;
  // The offsets where the word's syllables start, the first syllable included.
  syllableStarts: number[];
  trailingPunctuation: boolean;
  // The kind of e caduc (silent e) the word ends with.
  caduc: "e" | "es" | "ent" | null;
  // The starts of the syllables inside the word whose nucleus is an e caduc: le in "tellement".
  innerCaducs: number[];
}

/**
 * Check whether `c` is an apostrophe.
 */
function isApostrophe(c: string | undefined): boolean {
  return c !== undefined && c !== "" && APOSTROPHES.includes(c);
}

/**
 * Return each token of the line with its offset. A token holding no letter joins the token
 * before it, as French does with "mais !". An opening mark, or a token without letters at the
 * start of the line, joins the token after it.
 */
function tokens(line: string): [number, string][] {
  const out: [number, string][] = [];
  let pending: number | null = null;
  for (const match of line.matchAll(/\S+/g)) {
    let start = match.index;
    let token = match[0];
    if (![...token].some((c) => LETTER_OR_DIGIT.test(c))) {
      const previous = out[out.length - 1];
      if (pending === null && previous && !/^[«¿¡([{“‘]/.test(token)) {
        previous[1] = line.slice(previous[0], start + token.length);
      } else {
        pending ??= start;
      }
      continue;
    }
    if (pending !== null) {
      token = line.slice(pending, start + token.length);
      start = pending;
      pending = null;
    }
    out.push([start, token]);
  }
  return out;
}

/**
 * Return, for each character of the word, whether it is a vowel there.
 */
function vowelFlags(word: string, lang: SplitLanguage): boolean[] {
  const vowels = VOWELS[lang];
  const flags: boolean[] = [];
  for (let i = 0; i < word.length; i++) flags.push(vowels.has(word[i]));
  for (let i = 0; i < word.length; i++) {
    const c = word[i];
    const prev = word[i - 1] ?? "";
    const next = word[i + 1] ?? "";
    if (c === "y") {
      if (word.length === 1) {
        flags[i] = true;
      } else if (i === 0 && vowels.has(next)) {
        flags[i] = false;
      } else if (isApostrophe(next) && vowels.has(word[i + 2] ?? "")) {
        // "y'a" is one syllable.
        flags[i] = false;
      } else if (vowels.has(prev) && vowels.has(next)) {
        flags[i] = false;
      }
    }
    if (c === "u" && (prev === "q" || (prev === "g" && next !== "" && "eiéèêy".includes(next)))) {
      flags[i] = false;
    }
    if (lang === "en" && c === "w" && vowels.has(prev) && !vowels.has(next) && next !== "h") {
      flags[i] = true;
    }
  }
  return flags;
}

/**
 * Remove the accent from a Spanish strong vowel.
 */
function plainVowel(c: string): string {
  return { á: "a", é: "e", ó: "o" }[c] ?? c;
}

/**
 * Check whether the vowels at `a` and `b`, next to each other in the word, are two syllables.
 */
function hiatus(word: string, a: number, b: number, lang: SplitLanguage): boolean {
  const ca = word[a];
  const cb = word[b];
  if (lang === "es") {
    if ("íú".includes(ca) || "íú".includes(cb)) return true;
    // Songs sing two different strong vowels as one syllable: hé-roes, pe-lear.
    if ("aáeéoó".includes(ca) && "aáeéoó".includes(cb)) return plainVowel(ca) === plainVowel(cb);
    return false;
  }
  if (lang === "fr") {
    const rest = word.slice(b + 1);
    const silentEnding = cb === "e" && ["", "s", "nt"].includes(rest);
    if ("ïëü".includes(cb)) return true;
    if (word.startsWith("pays") && a === 1) return true;
    // After a consonant and l or r, i before a vowel is its own syllable: ou-vri-er.
    if (ca === "i" && a >= 2 && "lr".includes(word[a - 1]) && "bcdfgkptv".includes(word[a - 2])) {
      if (!silentEnding) return true;
    }
    if (ca === "é") return !silentEnding;
    if ("éè".includes(cb)) return !(ca === "i" || /(qu|gu)$/.test(word.slice(0, b)));
    if (ca === "o" && cb === "a") return true;
    if (ca === "u" && cb === "a" && !/[qgo]$/.test(word.slice(0, a))) return true;
    return false;
  }
  const rest = word.slice(b);
  const after = word.slice(b + 1);
  const before = word.slice(0, a);
  const hasVowel = (s: string) => /[aeiouy]/.test(s);
  const prev = word[a - 1] ?? "";
  if (ca === "i" && cb === "a" && prev !== "" && "ct".includes(prev) && after.startsWith("t")) {
    return true;
  }
  if (ca === "i" && "aou".includes(cb) && prev !== "" && !"tscxg".includes(prev)) {
    // After l or n, past the first syllable, the i is a glide: mil-lion, ge-nius.
    return !("ln".includes(prev) && hasVowel(word.slice(0, a - 1)));
  }
  const earlier = hasVowel(word.slice(0, Math.max(a - 1, 0)));
  if (ca === "y" && (after === "ne" || rest.startsWith("one"))) return true;
  if (ca === "i" && cb === "e" && earlier) {
    if (/^rs?$/.test(after) || (prev === "r" && after.startsWith("n") && !after.startsWith("nd"))) {
      return true;
    }
  }
  if (ca === "u" && cb === "i" && (prev === "r" || prev === "l") && /^[nd]/.test(after))
    return true;
  if (ca === "e" && cb === "a" && a === 2 && /^creat(?!ure)/.test(word)) return true;
  if (ca === "e" && cb === "a" && after === "" && hasVowel(before)) return true;
  if (ca === "e" && cb === "a" && a === 1 && /^rea(l[iy]|ct|pp|rr|ss|d[dj])/.test(word))
    return true;
  if (ca === "e" && cb === "o" && !(prev === "g" || prev === "p") && !/^(us|p)/.test(after)) {
    return true;
  }
  if (ca === "o" && cb === "e" && /^[mt]/.test(after)) return true;
  if (ca === "i" && cb === "e" && after.startsWith("t") && a > 0) return true;
  if (ca === "u" && cb === "e" && !/[qg]$/.test(before) && /^[lnt]/.test(after)) return true;
  if (ca === "u" && "ao".includes(cb) && !/[qg]$/.test(before)) return true;
  if (cb === "i" && /^i(ngs?|n['’])$/.test(rest)) return true;
  return false;
}

/**
 * Split a run of vowel positions into syllable nuclei.
 */
function splitVowelRun(word: string, run: number[], lang: SplitLanguage): number[][] {
  const groups = [[run[0]]];
  for (let k = 1; k < run.length; k++) {
    if (hiatus(word, run[k - 1], run[k], lang)) groups.push([run[k]]);
    else groups[groups.length - 1].push(run[k]);
  }
  return groups;
}

/**
 * Return the start and end of each consonant unit in `word` from `lo` to `hi`.
 */
function consonantUnits(word: string, lo: number, hi: number, lang: SplitLanguage) {
  const units: [number, number][] = [];
  let i = lo;
  while (i < hi) {
    if (isApostrophe(word[i])) {
      // An apostrophe joins the letters on either side of it into one unit.
      const start = units.length ? units.pop()![0] : i;
      const end = i + 1 < hi ? i + 2 : i + 1;
      units.push([start, end]);
      i = end;
      continue;
    }
    const digraph = DIGRAPHS[lang].find((d) => word.startsWith(d, i) && i + d.length <= hi);
    if (digraph) {
      units.push([i, i + digraph.length]);
      i += digraph.length;
      continue;
    }
    // A doubled consonant stays whole only right before the vowel, so "mettront" is met-tront.
    // Spanish cc and nn stand for two sounds: ac-ción.
    if (lang !== "es" && i + 2 === hi && word[i] === word[i + 1] && LETTER.test(word[i])) {
      units.push([i, i + 2]);
      i += 2;
      continue;
    }
    if ((word[i] === "q" || word[i] === "g") && i + 1 < hi && "uü".includes(word[i + 1])) {
      units.push([i, i + 2]);
      i += 2;
      continue;
    }
    units.push([i, i + 1]);
    i++;
  }
  return units;
}

/**
 * Return the offset in the word where the next syllable starts within a consonant cluster.
 */
function onsetSplit(word: string, units: [number, number][], lang: SplitLanguage): number {
  const n = units.length;
  if (n === 1) return units[0][0];
  const texts = units.map(([start, end]) => word.slice(start, end));
  // English "-le" takes the consonant before it, and both letters of a doubled consonant: li-ttle.
  if (
    lang === "en" &&
    texts[n - 1] === "l" &&
    ["e", "es", "ed"].includes(word.slice(units[n - 1][1]))
  ) {
    return n >= 3 && texts[n - 3] === texts[n - 2] ? units[n - 3][0] : units[n - 2][0];
  }
  if ([...texts[n - 1]].some(isApostrophe)) return units[n - 1][0];
  if (ONSET_PAIRS[lang].has(texts[n - 2] + texts[n - 1])) return units[n - 2][0];
  return units[n - 1][0];
}

/**
 * Drop the nuclei of silent English vowels: a final e, -ed, -es, and e before a suffix.
 */
function englishSilent(word: string, nuclei: number[][]): number[][] {
  if (nuclei.length < 2) return nuclei;
  const core = word.replace(/['’](s|d|ll|re|ve|m)?$/, "");
  if (core === "maybe" || EN_ED_ADJECTIVES.has(core)) return nuclei;
  const last = nuclei[nuclei.length - 1];
  const tail = core.slice(last[last.length - 1] + 1);
  const before = core.slice(0, last[0]);
  let out = nuclei;
  if (last.length === 1 && word[last[0]] === "e") {
    const afterConsonantL = /[^aeiouy]l$/.test(before);
    if (tail === "" && !afterConsonantL) {
      out = out.slice(0, -1);
    } else if (tail === "d" && !/[td]$/.test(before)) {
      // The e of "-led" and "-red" after another consonant is sounded: stran-gled, hun-dred.
      const sounded = /[^aeiouy][lr]$/.test(before) && before.at(-2) !== before.at(-1);
      if (!sounded) out = out.slice(0, -1);
    } else if (tail === "s" && !/(s|x|z|ch|sh|c|g)$/.test(before) && !afterConsonantL) {
      out = out.slice(0, -1);
    }
  }
  const compound = EN_COMPOUND_SUFFIX.exec(core);
  if (compound && out.length >= 3) {
    const e = compound.index + 1;
    out = out.filter((n) => n[0] !== e);
  }
  const every = /ev(e)ry/.exec(core);
  if (every && out.length >= 2) {
    const e = every.index + 2;
    out = out.filter((n) => !(n.length === 1 && n[0] === e));
  }
  return out;
}

/**
 * Return the offsets in the word where its syllables start, the first included, and the nuclei.
 */
function syllabifyPart(word: string, lang: SplitLanguage) {
  const flags = vowelFlags(word, lang);
  let nuclei: number[][] = [];
  let run: number[] = [];
  for (let i = 0; i < flags.length; i++) {
    if (flags[i]) {
      run.push(i);
    } else if (run.length) {
      nuclei.push(...splitVowelRun(word, run, lang));
      run = [];
    }
  }
  if (run.length) nuclei.push(...splitVowelRun(word, run, lang));
  if (lang === "en") nuclei = englishSilent(word, nuclei);
  const starts = [0];
  for (let k = 0; k + 1 < nuclei.length; k++) {
    const lo = nuclei[k][nuclei[k].length - 1] + 1;
    const hi = nuclei[k + 1][0];
    if (lo === hi) {
      starts.push(hi);
      continue;
    }
    // An apostrophe for a dropped e closes its syllable: av'-nir. An apostrophe before h goes
    // with the next syllable: aujour-d'hui.
    let cut = -1;
    for (let j = lo; j < hi - 1 && cut < 0; j++) {
      if (isApostrophe(word[j]) && word[j + 1] !== "h") cut = j + 1;
    }
    if (cut >= 0) {
      starts.push(cut);
      continue;
    }
    if (lang === "en") {
      // An English e between two nuclei is a silent e, which closes its syllable: some-one.
      const dropped = word.slice(lo, hi).lastIndexOf("e");
      if (dropped >= 0) {
        starts.push(lo + dropped + 1);
        continue;
      }
    }
    starts.push(onsetSplit(word, consonantUnits(word, lo, hi, lang), lang));
  }
  return { starts, nuclei };
}

/**
 * Get the kind of e caduc the French word ends with.
 */
function frenchCaduc(word: string, nuclei: number[][]): Word["caduc"] {
  if (nuclei.length < 2) return null;
  const last = nuclei[nuclei.length - 1];
  if (last.length !== 1 || word[last[0]] !== "e") return null;
  const i = last[0];
  if (i === 0 || !LETTER.test(word[i - 1]) || vowelFlags(word, "fr")[i - 1]) return null;
  const tail = word.slice(i + 1);
  if (tail === "") return "e";
  if (tail === "s") return "es";
  if (tail !== "nt" || FR_NON_VERB_ENT.has(word)) return null;
  if (word.endsWith("ment") && !FR_MENT_VERBS.has(word)) return null;
  return "ent";
}

/**
 * Return the starts of the syllables inside the French word whose nucleus is an open, plain e.
 */
function frenchInnerCaducs(word: string, nuclei: number[][], starts: number[]): number[] {
  const out = [];
  for (let k = 1; k < nuclei.length - 1; k++) {
    const nucleus = nuclei[k];
    const open = starts[k + 1] === nucleus[0] + 1 && nuclei[k + 1][0] > nucleus[0] + 1;
    if (nucleus.length === 1 && word[nucleus[0]] === "e" && open) out.push(starts[k]);
  }
  return out;
}

/**
 * Cut a line of plain lyrics into words and syllables.
 */
function analyseLine(line: string, lang: SplitLanguage): Word[] {
  const words: Word[] = [];
  for (const [start, token] of tokens(line)) {
    let a = 0;
    while (!LETTER_OR_DIGIT.test(token[a])) a++;
    let b = token.length;
    while (!LETTER_OR_DIGIT.test(token[b - 1])) b--;
    const text = token.slice(a, b).toLowerCase();
    const trailingPunctuation = [...token.slice(b)].some((c) => ',.!?;:…»)"'.includes(c));
    const parts: [number, string][] = [];
    let offset = 0;
    for (const piece of text.split(/([-‐‑])/)) {
      if (piece && !HYPHENS.includes(piece)) parts.push([offset, piece]);
      offset += piece.length;
    }
    const syllables: number[] = [];
    let caduc: Word["caduc"] = null;
    const innerCaducs: number[] = [];
    // The offset of a part without a vowel, which joins the next part.
    let carry: number | null = null;
    parts.forEach(([partOffset, piece], index) => {
      if (!vowelFlags(piece, lang).some(Boolean) && index + 1 < parts.length) {
        carry ??= partOffset;
        return;
      }
      const { starts, nuclei } = syllabifyPart(piece, lang);
      const base = start + a + partOffset;
      // The boundary between the parts of a hyphenated word goes after the hyphen.
      const head = start + a + (carry ?? partOffset);
      // "qu'est-ce" is one syllable.
      if (!(lang === "fr" && piece === "ce" && syllables.length)) {
        syllables.push(syllables.length ? head : start);
      }
      syllables.push(...starts.slice(1).map((s) => base + s));
      carry = null;
      if (lang === "fr" && index === parts.length - 1) {
        caduc = frenchCaduc(piece, nuclei);
        if (nuclei.length >= 3) {
          innerCaducs.push(...frenchInnerCaducs(piece, nuclei, starts).map((s) => base + s));
        }
      }
    });
    words.push({
      start,
      firstLetter: start + a,
      text,
      syllableStarts: [...new Set(syllables.length ? syllables : [start])].sort((x, y) => x - y),
      trailingPunctuation,
      caduc,
      innerCaducs,
    });
  }
  return words;
}

/**
 * Check whether the word starts with a vowel sound, so that it can join the word before it.
 */
function startsWithVowel(word: Word, lang: SplitLanguage): boolean {
  const t = word.text.replace(/^['’]+/, "");
  if (t === "") return false;
  if (t === "y") return true;
  const vowels = VOWELS[lang];
  if (lang === "fr") {
    if (t[0] === "h") {
      if (H_ASPIRE.some((h) => t.startsWith(h))) return false;
      return t.length > 1 && vowels.has(t[1]);
    }
    return vowels.has(t[0]) && !(t[0] === "y" && t.length > 1 && vowels.has(t[1]));
  }
  if (lang === "es") {
    const s = t[0] === "h" ? t.slice(1) : t;
    if (s === "") return false;
    if (s[0] === "y") return s.length === 1 || !vowels.has(s[1]);
    return vowels.has(s[0]);
  }
  return false;
}

/**
 * Check whether the word ends with a vowel sound, so that it can join the word after it.
 */
function endsWithVowel(word: Word, lang: SplitLanguage): boolean {
  const t = word.text.replace(/['’]+$/, "");
  const vowels = VOWELS[lang];
  // A final y after a vowel becomes the next word's consonant: hay a-quí is ha-ya-quí.
  if (lang === "es" && t.length > 1 && t.endsWith("y") && vowels.has(t[t.length - 2])) return false;
  return t !== "" && vowels.has(t[t.length - 1]);
}

/**
 * Count the consonant sounds that a run of French consonant letters makes.
 */
function consonantSounds(cluster: string, afterVowel: boolean): number {
  let s = cluster.replace(/['’]/g, "");
  for (const digraph of ["ch", "ph", "th", "gn", "qu", "gu"]) s = s.replaceAll(digraph, "C");
  s = s.replace(/(.)\1/g, "$1");
  // An n or m after a vowel and before a consonant only nasalizes the vowel.
  if (afterVowel && s.length >= 2 && "nm".includes(s[0])) s = s.slice(1);
  return s.length + (s.match(/x/g)?.length ?? 0);
}

/**
 * Check whether dropping the French e caduc at `e` in the word would bring three consonant
 * sounds together, which singers avoid: pau-vre-té.
 */
function threeConsonants(word: string, e: number): boolean {
  const vowels = VOWELS.fr;
  let i = e - 1;
  while (i >= 0 && !vowels.has(word[i])) i--;
  const before = consonantSounds(word.slice(i + 1, e), i >= 0);
  let j = e + 1;
  while (j < word.length && !vowels.has(word[j])) j++;
  const after = consonantSounds(word.slice(e + 1, j), false);
  return before + after >= 3;
}

/**
 * Return the offsets where the line's segments start, other than its first segment.
 */
function segmentStarts(line: string, lang: SplitLanguage, colloquial: boolean): Set<number> {
  const words = analyseLine(line, lang);
  const starts = new Set<number>();
  words.forEach((word, i) => {
    if (i > 0) starts.add(word.start);
    word.syllableStarts.slice(1).forEach((s) => starts.add(s));
  });
  words.forEach((word, i) => {
    const next = words[i + 1];
    if (lang === "es" && next && !word.trailingPunctuation) {
      // A lone vowel word between two vowels joins the word after it.
      const joinsNext =
        next.text.length === 1 &&
        words[i + 2] !== undefined &&
        !next.trailingPunctuation &&
        startsWithVowel(words[i + 2], "es");
      if (endsWithVowel(word, "es") && startsWithVowel(next, "es") && !joinsNext) {
        starts.delete(next.start);
      }
    }
    if (lang === "en") {
      const contraction = englishSyllabicEnding(word.text.replaceAll("’", "'"));
      if (contraction !== null) starts.add(word.firstLetter + contraction);
    }
    if (lang === "fr") {
      // A colloquial song keeps an e caduc inside a word only where dropping it would bring three
      // consonants together.
      for (const s of word.innerCaducs) {
        if (
          colloquial &&
          !threeConsonants(word.text, word.text.indexOf("e", s - word.firstLetter))
        ) {
          starts.delete(s);
        }
      }
      // A final e caduc is sung only before a word starting with a consonant, with no punctuation
      // between them, and never in a colloquial song.
      const sung = !colloquial && next && !word.trailingPunctuation && !startsWithVowel(next, "fr");
      if (word.caduc && !sung) starts.delete(word.syllableStarts[word.syllableStarts.length - 1]);
    }
  });
  return new Set([...starts].filter((s) => s > 0 && s < line.length));
}

/**
 * Get the offset in an English word of an ending that is a syllable without a vowel, or null.
 */
function englishSyllabicEnding(text: string): number | null {
  // A contraction that adds a syllable: could-n't, that-'ll, rose-'s.
  const match =
    /[^aeiouy'](n)'t$/d.exec(text) ??
    /[^aeiouyr']('(?:ll|d|ve|re))$/d.exec(text) ??
    /(?:s|x|z|ch|sh|[scgz]e)('s)$/d.exec(text) ??
    // A final m after s or th: ra-cis-m, rhy-thm.
    /(?:[aeiouy]s|th)(m)s?$/d.exec(text);
  return match?.indices?.[1]?.[0] ?? null;
}

/**
 * Remove the voice tag and the markup of a line, or return null when no lyric is left.
 */
function plainLyric(line: string): string | null {
  const tag = line.match(TAG_PATTERN)?.[0] ?? "";
  const plain = line.slice(tag.length).replaceAll("/", "").replace(/[_|]/g, " ");
  return [...plain].some((c) => LETTER_OR_DIGIT.test(c)) ? plain : null;
}

/**
 * Check whether a French song is written colloquially, with apostrophes for dropped e's.
 */
function isColloquial(lines: string[]): boolean {
  const lyrics = lines.map(plainLyric).filter((l) => l !== null);
  const marked = lyrics.filter((l) => /[a-zà-ÿ]['’][bcdfgjklmnpqrstvwxz]/.test(l.toLowerCase()));
  return lyrics.length > 0 && marked.length / lyrics.length > COLLOQUIAL_SHARE;
}

/**
 * Write the segment starts into a line body: `/` inside a word, `_` in place of the space
 * before a word, and a space between two words sung as one segment.
 */
function writeMarkup(body: string, plain: string, starts: Set<number>): string {
  let out = "";
  let i = 0;
  while (i < body.length) {
    if (!/\s/.test(plain[i])) {
      if (starts.has(i) && i > 0 && !/\s/.test(plain[i - 1])) out += "/";
      out += body[i++];
      continue;
    }
    let j = i;
    while (j < body.length && /\s/.test(plain[j])) j++;
    const gap = body.slice(i, j);
    // The gaps at the ends of the line, and a gap holding a `|`, stay as they are.
    if (i === 0 || j === body.length || gap.includes("|")) out += gap;
    else if (starts.has(j)) out += "_" + gap.slice(1).replaceAll("_", " ");
    else out += gap.replaceAll("_", " ");
    i = j;
  }
  return out;
}

/**
 * Return the offsets where the line's words start, other than its first word.
 */
function wordStarts(line: string): Set<number> {
  return new Set(
    tokens(line)
      .slice(1)
      .map(([start]) => start),
  );
}

/**
 * Split every line of the lyrics into syllables by the rules of `lang`, or into words when `lang`
 * is null. A line holding a `/` keeps its markup.
 */
export function splitSyllables(text: string, lang: SplitLanguage | null): string {
  const lines = text.split("\n");
  const colloquial = lang === "fr" && isColloquial(lines);
  return lines
    .map((line) => {
      const tag = line.match(TAG_PATTERN)?.[0] ?? "";
      const body = line.slice(tag.length);
      if (body.includes("/") || plainLyric(line) === null) return line;
      const plain = body.replace(/[_|]/g, " ");
      const starts = lang === null ? wordStarts(plain) : segmentStarts(plain, lang, colloquial);
      return tag + writeMarkup(body, plain, starts);
    })
    .join("\n");
}

/**
 * Get where an offset of `before` lands in `after`, when `after` differs from `before` only by
 * inserted slashes and by spaces and underscores swapped.
 */
export function splitOffset(before: string, after: string, offset: number): number {
  let j = 0;
  for (let i = 0; i < offset; i++, j++) {
    while (after[j] === "/" && before[i] !== "/") j++;
  }
  return j;
}
