/**
 * SportyBet 1UP (early payout) for a win and for double chance.
 *
 * Confirmed on the Ghana facts centre, 15 Dec 2026:
 *   60200 "1X2 - 1UP" — outcome 1 Home, 2 Draw, 3 Away. A Home or Away leg
 *     pays as soon as that side leads by one goal, and otherwise settles as
 *     a normal full-time win.
 *   60110 "Double Chance - 1UP" — outcome 9 Home or Draw, 10 Home or Away,
 *     11 Draw or Away. Home or Draw pays early only if the home side leads
 *     by one; Draw or Away pays early only if the away side leads by one.
 *     If that lead never happens, the leg settles on the full-time double
 *     chance. Home or Away (12) is never booked.
 *   60180 is "Over/Under - Early Goals", a different market, and is not used.
 *
 * Joe's cap for these markets is odds strictly under 1.31. Double chance also
 * keeps the standing 1.20–1.30 band, which is the tighter ceiling.
 */
import { teamUid } from './occurrence.mjs';

function uidKey(value) {
  const id = teamUid(value);
  return Number.isFinite(id) ? String(id) : '';
}

export const ONE_UP_MAX_EXCL = 1.31;
export const ONE_UP_WIN_MIN = 1.18;
export const ONE_UP_DC_MIN = 1.2;
export const ONE_UP_DC_MAX = 1.3;

export const ONE_UP_FROM = {
  home: '1up-home',
  away: '1up-away',
  'dc-1x': 'dc1up-1x',
  'dc-x2': 'dc1up-x2',
};

export const ONE_UP_MARKETS = ['1up-home', '1up-away', 'dc1up-1x', 'dc1up-x2'];

export function isOneUpMarket(market) {
  return ONE_UP_MARKETS.includes(String(market || ''));
}

export function isWinOrDcTip(market) {
  return Object.prototype.hasOwnProperty.call(ONE_UP_FROM, String(market || ''));
}

/** True when this 1UP price is inside Joe's cap and the standing band for that market. */
export function oneUpPriceOk(market, price) {
  const value = Number(price);
  const id = String(market || '');
  if (!Number.isFinite(value) || !(value < ONE_UP_MAX_EXCL - 1e-9)) return false;
  if (id === '1up-home' || id === '1up-away') return value + 1e-9 >= ONE_UP_WIN_MIN;
  if (id === 'dc1up-1x' || id === 'dc1up-x2') return value + 1e-9 >= ONE_UP_DC_MIN && value <= ONE_UP_DC_MAX + 1e-9;
  return false;
}

export function oneUpBandText(market) {
  const id = String(market || '');
  if (id === 'dc1up-1x' || id === 'dc1up-x2') return `1.20–1.30 (under ${ONE_UP_MAX_EXCL.toFixed(2)})`;
  return `${ONE_UP_WIN_MIN.toFixed(2)} to under ${ONE_UP_MAX_EXCL.toFixed(2)}`;
}

/**
 * Losses in the last 5 finished games for this side, from match rows that
 * carry both teams. No team id, or fewer than 5 finished games, drops the
 * leg: the form rule cannot be verified.
 */
export function lostTooMany(rows, teamId, cutMs, eventId) {
  const want = uidKey(teamId);
  if (!want) return { drop: true, sample: 0, losses: 0, missing: true };
  const id = String(eventId || '');
  const recent = (Array.isArray(rows) ? rows : [])
    .filter((row) => {
      const kick = Number(row?.kickMs) || 0;
      if (cutMs && kick && kick >= cutMs) return false;
      if (id && (String(row?.eventId || '') === id || String(row?.matchId || '') === id.split(':').pop())) return false;
      const home = Number(row?.ftHome);
      const away = Number(row?.ftAway);
      if (!Number.isFinite(home) || !Number.isFinite(away)) return false;
      const homeId = uidKey(row?.homeId);
      const awayId = uidKey(row?.awayId);
      return homeId === want || awayId === want;
    })
    .sort((a, b) => (Number(a.kickMs) || 0) - (Number(b.kickMs) || 0))
    .slice(-5);
  if (recent.length < 5) return { drop: true, sample: recent.length, losses: 0, missing: true };
  let losses = 0;
  for (const row of recent) {
    const home = uidKey(row.homeId) === want;
    const scored = home ? Number(row.ftHome) : Number(row.ftAway);
    const conceded = home ? Number(row.ftAway) : Number(row.ftHome);
    if (scored < conceded) losses += 1;
  }
  return { drop: losses >= 3, sample: recent.length, losses };
}
