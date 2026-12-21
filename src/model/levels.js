/** The five-step level scale shared by the example catalogue, the trail reader and lessons. */
// One five-step scale for examples (index.json `difficulty`), lessons (`depth`) and
// trails. Levels, not ages: a nine-year-old may be ready for 4 and an adult new to
// electronics starts at 1 (owner decision 2026-12-20). Keyed by the level number.
export const LEVEL_LABELS = {
  en: { 1: 'Discover', 2: 'Foundation', 3: 'Practitioner', 4: 'Advanced', 5: 'Research' },
  de: { 1: 'Einstieg', 2: 'Grundlagen', 3: 'Anwendung', 4: 'Fortgeschritten', 5: 'Forschung' },
};
export const LEVEL_COLORS = { 1: '#22c55e', 2: '#84cc16', 3: '#f59e0b', 4: '#f97316', 5: '#ef4444' };
export const LEVEL_MAX = 5;

/** The level as an integer 1..5, or 0 when the value is not one. */
export function levelOf(value) {
  const n = Number(value);
  return Number.isInteger(n) && n >= 1 && n <= LEVEL_MAX ? n : 0;
}

/** "Foundation" / "Grundlagen"; '' for a value that is not a level. */
export function levelLabel(value, lang = 'en') {
  const n = levelOf(value);
  return n ? (LEVEL_LABELS[/^de/i.test(lang || '') ? 'de' : 'en'][n]) : '';
}

/** ★★☆☆☆ for level 2; '' for a value that is not a level (never a negative repeat). */
export function levelStars(value) {
  const n = levelOf(value);
  return n ? '★'.repeat(n) + '☆'.repeat(LEVEL_MAX - n) : '';
}

/** The lowest and highest level among a trail's example stations, or null. */
export function trailLevelRange(trail, exampleMap) {
  let lo = 0, hi = 0;
  for (const chapter of trail?.chapters || []) {
    for (const station of chapter?.stations || []) {
      const n = levelOf(station?.level) || levelOf(exampleMap?.get?.(station?.example)?.difficulty);
      if (!n) continue;
      lo = lo ? Math.min(lo, n) : n;
      hi = Math.max(hi, n);
    }
  }
  return lo ? [lo, hi] : null;
}

/** "Foundation – Advanced", or one label when the range is one level; '' when null. */
export function trailLevelText(range, lang = 'en') {
  if (!range) return '';
  const [lo, hi] = range;
  return lo === hi ? levelLabel(lo, lang) : `${levelLabel(lo, lang)} – ${levelLabel(hi, lang)}`;
}
