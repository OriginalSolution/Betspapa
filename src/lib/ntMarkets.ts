/**
 * NerdyTips Best tips (S37) and NerdyTips by market (S38-S52). Mirrors NT_MARKET_GROUPS in server/extraStrategies.mjs:
 * the card names come from the server; this list names the cards for the alert switches and the screen title.
 */
export const NT_MARKET_NAMES: Array<{ id: string; name: string }> = [
  { id: 'nerdym-over15', name: 'Over 1.5' },
  { id: 'nerdym-over25', name: 'Over 2.5' },
  { id: 'nerdym-over35', name: 'Over 3.5' },
  { id: 'nerdym-over05', name: 'Over 0.5' },
  { id: 'nerdym-under15', name: 'Under 1.5' },
  { id: 'nerdym-under25', name: 'Under 2.5' },
  { id: 'nerdym-under35', name: 'Under 3.5' },
  { id: 'nerdym-btts', name: 'BTTS Yes' },
  { id: 'nerdym-bttsno', name: 'BTTS No' },
  { id: 'nerdym-home', name: 'Home win' },
  { id: 'nerdym-away', name: 'Away win' },
  { id: 'nerdym-dc', name: '1X / X2' },
  { id: 'nerdym-score', name: 'Team to score' },
  { id: 'nerdym-dnb', name: 'Draw no bet' },
  { id: 'nerdym-teamover15', name: 'Team over 1.5' },
];

export const NT_BEST_NAME = 'NerdyTips Best ≤1.45';

export function ntMarketTitle(id: string, play: boolean): string | null {
  const brand = play ? 'Expert' : 'NerdyTips';
  if (id === 'nerdybest') return NT_BEST_NAME.replace('NerdyTips', brand);
  const row = NT_MARKET_NAMES.find((item) => item.id === id);
  return row ? `${brand} · ${row.name}` : null;
}
