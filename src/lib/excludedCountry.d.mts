export function foldExcluded(value: unknown): string;
export function isVietnamMatch(input: unknown): boolean;
export function isExcludedCountryMatch(input: unknown): boolean;
export function excludedCountryReason(input: unknown): string;
export function withoutExcludedCountry<T>(rows: T[] | null | undefined): T[];
export const EXCLUDED_COUNTRY_REASON: string;
