/** Whether a sound matches what was typed: every word appears in one of its texts, ignoring case and accents. */
const fold = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

export function matches(query: string, ...texts: (string | undefined)[]): boolean {
  const all = fold(texts.filter(Boolean).join(" "));
  return fold(query)
    .split(/\s+/)
    .every((word) => all.includes(word));
}
