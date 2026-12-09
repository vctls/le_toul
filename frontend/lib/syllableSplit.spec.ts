import { splitOffset, splitSyllables } from "./syllableSplit";

describe("splitSyllables", () => {
  test("splits English words and drops their silent vowels", () => {
    expect(splitSyllables("Everything seemed to go on wrong", "en")).toBe(
      "Eve/ry/thing_seemed_to_go_on_wrong",
    );
    expect(splitSyllables("I looked up, to my surprise", "en")).toBe(
      "I_looked_up,_to_my_sur/prise",
    );
    expect(splitSyllables("Little lamb, who made thee? Couldn't tell", "en")).toBe(
      "Li/ttle_lamb,_who_made_thee?_Could/n't_tell",
    );
  });

  test("sings a French e caduc before a consonant and drops it before a vowel or a pause", () => {
    expect(splitSyllables("Prête-moi ta plume pour écrire un mot", "fr")).toBe(
      "Prê/te-/moi_ta_plu/me_pour_é/crire_un_mot",
    );
    expect(splitSyllables("Quand nous chanterons le temps des cerises", "fr")).toBe(
      "Quand_nous_chan/te/rons_le_temps_des_ce/rises",
    );
  });

  test("drops the e caducs of a colloquial French song unless three consonants meet", () => {
    expect(
      splitSyllables("J'suis pas d'ici, j'peux pas t'le dire\nMa pauvreté tellement", "fr"),
    ).toBe("J'suis_pas_d'i/ci,_j'peux_pas_t'le_dire\nMa_pau/vre/té_telle/ment");
  });

  test("keeps a French mark of punctuation with the word before it", () => {
    expect(splitSyllables("Qu'est-ce que tu veux ? Rien", "fr")).toBe(
      "Qu'est-ce_que_tu_veux ?_Rien",
    );
  });

  test("joins a Spanish word ending in a vowel with the next word starting with one", () => {
    expect(splitSyllables("Ay, canta y no llores", "es")).toBe("Ay,_can/ta y_no_llo/res");
    expect(splitSyllables("Los campos en la primavera", "es")).toBe(
      "Los_cam/pos_en_la_pri/ma/ve/ra",
    );
  });

  test("leaves a line holding a slash, a blank line and a voice tag as they are", () => {
    expect(splitSyllables("[Bob]Went out tonight\n\nHell/o there\n[Al] fancy", "en")).toBe(
      "[Bob]Went_out_to/night\n\nHell/o there\n[Al] fan/cy",
    );
  });

  test("reads an underscore as a space and keeps a line break where it is", () => {
    expect(splitSyllables("Went_out to|surprise", "en")).toBe("Went_out_to|sur/prise");
  });

  test("splits into words with no language, keeping a mark of punctuation with its word", () => {
    expect(splitSyllables("Off we go again !\n« Bonjour » there\nHell/o there", null)).toBe(
      "Off_we_go_again !\n« Bonjour »_there\nHell/o there",
    );
  });
});

test("splitOffset follows an offset past the inserted slashes", () => {
  const before = "surprise me";
  const after = splitSyllables(before, "en");
  expect(after).toBe("sur/prise_me");
  expect(splitOffset(before, after, 2)).toBe(2);
  expect(splitOffset(before, after, 4)).toBe(5);
  expect(splitOffset(before, after, before.length)).toBe(after.length);
});
