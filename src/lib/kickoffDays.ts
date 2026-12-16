import { gmtDay } from './codes';

export type KickoffGroup<T> = {
  /** GMT calendar day, `YYYY-MM-DD`, or `''` when the kickoff cannot be read. */
  day: string;
  /** `gmtDay` heading, or `''` when there is no day. */
  label: string;
  items: T[];
};

/** GMT calendar day of a kickoff, or `''` when the time cannot be read. */
export function kickoffGmtDay(kickoff: string | null | undefined): string {
  const ms = Date.parse(String(kickoff || ''));
  if (!Number.isFinite(ms)) return '';
  return new Date(ms).toISOString().slice(0, 10);
}

/**
 * Group rows by the GMT calendar day of kickoff.
 * Days run earliest first. Rows keep their order inside a day.
 * A row with no kickoff stays, after the dated days, with no heading.
 */
export function groupByKickoffDay<T>(items: readonly T[], kickoffOf: (item: T) => string | null | undefined): KickoffGroup<T>[] {
  const order: string[] = [];
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const day = kickoffGmtDay(kickoffOf(item));
    let bucket = groups.get(day);
    if (!bucket) {
      bucket = [];
      groups.set(day, bucket);
      order.push(day);
    }
    bucket.push(item);
  }
  const dated = order.filter((day) => day).sort((a, b) => a.localeCompare(b));
  const undated = order.includes('') ? [''] : [];
  return [...dated, ...undated].map((day) => ({
    day,
    label: day ? gmtDay(day) : '',
    items: groups.get(day) || [],
  }));
}
