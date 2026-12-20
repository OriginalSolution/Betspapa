export function foldExcluded(value: unknown): string;
export function isVietnamMatch(input: unknown): boolean;
export function isIndonesianLeague(input: unknown): boolean;
export function isIsraelLeague(input: unknown): boolean;
export function isGreeceMatch(input: unknown): boolean;
export function isExcludedCountryMatch(input: unknown): boolean;
export function excludedCountryReason(input: unknown): string;
export function withoutExcludedCountry<T>(rows: T[] | null | undefined): T[];
export function storedKickMs(leg: unknown): number;
export function storedLegOpen(leg: unknown, now?: number | Date): boolean;
export function shareHasStarted(row: unknown, now?: number | Date): boolean;
export function excludedShareVerdict(row: unknown, options?: { minLegs?: number; now?: number | Date }): {
  action: 'keep' | 'rebook' | 'drop';
  clean: unknown[];
  excluded: unknown[];
};
export function reviseStoredBookings<T>(rows: T[] | null | undefined, options?: { minLegs?: number; now?: number | Date }): {
  serve: T[];
  rebook: { row: T; code: string; legs: unknown[] }[];
  drop: { row: T; code: string; legs: unknown[] }[];
};
export const EXCLUDED_COUNTRY_REASON: string;
export const INDONESIA_LEAGUE_REASON: string;
export const ISRAEL_LEAGUE_REASON: string;
export const GREECE_REASON: string;
