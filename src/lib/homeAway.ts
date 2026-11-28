export type HomeAwayCell = { won: number; lost: number; void: number; graded: number; rate: number | null; roi: number | null };
export type HomeAwayGroup = 'home' | 'away' | 'fav-home' | 'fav-away' | 'fav-level' | 'fav-unknown';
export type HomeAwayTable = Record<HomeAwayGroup, HomeAwayCell>;
export type HomeAwayMarket = HomeAwayTable & { market: string; side: 'home' | 'away' | null; graded: number };
export type HomeAwaySummary = {
  picks: number;
  rule: string;
  overall: HomeAwayTable;
  markets: HomeAwayMarket[];
  bands: Record<'100' | '90' | '80', HomeAwayTable>;
};

export const SIDE_GROUPS: HomeAwayGroup[] = ['home', 'away'];
export const FAV_GROUPS: HomeAwayGroup[] = ['fav-home', 'fav-away', 'fav-level'];

/** Under this many graded picks a rate is shown as a small sample. */
export const SMALL_SAMPLE = 20;

export function groupLabel(group: HomeAwayGroup): string {
  if (group === 'home') return 'Home side';
  if (group === 'away') return 'Away side';
  if (group === 'fav-home') return 'Home stronger';
  if (group === 'fav-away') return 'Away stronger';
  if (group === 'fav-level') return 'Level';
  return 'No form';
}

export function pct(rate: number | null): string {
  return rate == null ? '–' : `${Math.round(rate * 100)}%`;
}

export function roiText(roi: number | null): string {
  if (roi == null) return 'ROI –';
  const value = Math.round(roi * 100);
  return `ROI ${value > 0 ? '+' : value < 0 ? '−' : ''}${Math.abs(value)}%`;
}

export function bandName(band: '100' | '90' | '80', play: boolean): string {
  if (play) return band === '100' ? '10/10' : band === '90' ? '9/10+' : '8/10+';
  return band === '100' ? '100%' : `${band}%+`;
}

/** Combine side and match groups into one home/away pair for a headline. */
export function headline(table: HomeAwayTable): { home: HomeAwayCell; away: HomeAwayCell } {
  const merge = (a: HomeAwayCell, b: HomeAwayCell): HomeAwayCell => {
    const won = a.won + b.won;
    const graded = a.graded + b.graded;
    const staked = (a.roi == null ? 0 : a.graded) + (b.roi == null ? 0 : b.graded);
    const ret = (a.roi == null ? 0 : (a.roi + 1) * a.graded) + (b.roi == null ? 0 : (b.roi + 1) * b.graded);
    return { won, lost: a.lost + b.lost, void: a.void + b.void, graded, rate: graded ? won / graded : null, roi: staked ? ret / staked - 1 : null };
  };
  return { home: merge(table.home, table['fav-home']), away: merge(table.away, table['fav-away']) };
}
