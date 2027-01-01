import { englishDataset, englishRecommendedTransformers, RegExpMatcher } from "obscenity";

/** More words to refuse, also in other languages. Lower case. Any name that contains one is refused. */
const MORE_WORDS = ["hitler", "nazi", "kkk", "phuck", "fuk", "pedo", "motherf"];
/** Names that only look bad. */
const FINE_WORDS = ["dickson", "dickinson", "cockpit", "cumin", "mishit", "torpedo", "fukushima"];

const english = englishDataset.build();
const matcher = new RegExpMatcher({
  ...english,
  whitelistedTerms: [...(english.whitelistedTerms ?? []), ...FINE_WORDS],
  ...englishRecommendedTransformers
});

/** Whether a name should not be shown to others. Also finds "sh1t" and "s h i t". */
export function isRude(name: string): boolean {
  const pieces = name.toLowerCase().split(/[^\p{L}\p{N}@$!]+/u).filter(Boolean);
  // Joined only when letters stand alone, because "Sparks Hit" is fine.
  const spaced = pieces.length > 2 && pieces.every((piece) => piece.length <= 2) ? pieces.join("") : "";
  return [name, spaced].some((text) => {
    if (matcher.hasMatch(text)) return true;
    let plain = text.toLowerCase().replace(/[01345@$!]/g, (sign) => "oieasasi"["01345@$!".indexOf(sign)]);
    for (const word of FINE_WORDS) plain = plain.replaceAll(word, " ");
    return MORE_WORDS.some((word) => plain.includes(word));
  });
}
