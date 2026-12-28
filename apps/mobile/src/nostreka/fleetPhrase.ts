/** Words of a typed or pasted passphrase, without its numbers and separators. */
export const phraseWords = (text: string) =>
  text
    .normalize("NFKC")
    .split(/[^\p{L}]+/u)
    .filter(Boolean);

export const isWholePhrase = (text: string) => phraseWords(text).length >= 6;

/** The six fields after `text` was typed, pasted or filled into the one at `index`. */
export function fillPhrase(words: ReadonlyArray<string>, index: number, text: string) {
  const typed = phraseWords(text);
  if (typed.length >= words.length) return typed.slice(0, words.length);
  if (typed.length === 0) return words.with(index, "");
  return words.map((word, place) => typed[place - index] ?? word);
}
