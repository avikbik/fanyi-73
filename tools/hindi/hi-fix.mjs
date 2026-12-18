// Turns an English card meaning into Hindi one sense at a time ("to look; to read" → "देखना; पढ़ना").
// Book notes after " · " (lessons 1, 5) are kept apart and given Hindi words for "lesson".
export async function hiMeaning(en, T) {
  let [main, ...tail] = String(en).split(' · ');
  const senses = main.split(/\s*;\s*/).filter(Boolean);
  const hi = [];
  for (const s of senses) hi.push(verb(s, await T(s)));
  let r = hi.join('; ');
  for (const t of tail) r += ' · ' + t.replace(/\blessons?\b/i, 'पाठ').replace(/\bproper noun\b/i, 'व्यक्तिवाचक संज्ञा').replace(/\bsupplementary word\b/i, 'अतिरिक्त शब्द');
  return r;
}
// "to study" comes back as "अध्ययन करने के लिए" (in order to study): a dictionary wants "अध्ययन करना".
export function verb(en, hi) {
  if (!/(^|[,(]\s*)to\s/i.test(en)) return hi;
  return hi.replace(/(\S+?)ने के लिए/g, '$1ना');
}
