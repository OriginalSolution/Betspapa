import { isExcludedCountryMatch } from '../src/lib/excludedCountry.mjs';
import { isBlockedLeague } from './leagueBlacklist.mjs';

/** The live catalogue sends every market. The board only reads these lines. */
const KEEP = new Set(['1', '10', '11', '18', '19', '20', '29', '60', '68']);

export function slimLivePayload(body, crestFor = null) {
  if (!body || typeof body !== 'object' || !Array.isArray(body.data)) return body;
  const data = [];
  for (const tournament of body.data) {
    const events = [];
    for (const event of tournament?.events || []) {
      const liveRow = {
        home: event?.homeTeamName,
        away: event?.awayTeamName,
        country: tournament?.categoryName || event?.sport?.category?.name || '',
        tournament: tournament?.name || '',
      };
      if (isExcludedCountryMatch(liveRow) || isBlockedLeague(liveRow)) continue;
      const markets = (event?.markets || [])
        .filter((market) => KEEP.has(String(market?.id)))
        .map((market) => ({
          id: market.id,
          specifier: market.specifier,
          outcomes: (market.outcomes || []).map((outcome) => ({
            id: outcome.id,
            odds: outcome.odds,
            desc: outcome.desc,
            isActive: outcome.isActive,
          })),
        }));
      events.push({
        eventId: event.eventId,
        homeTeamName: event.homeTeamName,
        awayTeamName: event.awayTeamName,
        estimateStartTime: event.estimateStartTime,
        status: event.status,
        matchStatus: event.matchStatus,
        period: event.period,
        playedSeconds: event.playedSeconds,
        setScore: event.setScore,
        gameScore: event.gameScore,
        sport: event.sport,
        fixtureVenue: event.fixtureVenue,
        varReview: event.varReview,
        homeTeamId: event.homeTeamId,
        awayTeamId: event.awayTeamId,
        homeCrest: crestFor ? crestFor(event.homeTeamId, event.homeTeamName) || undefined : undefined,
        awayCrest: crestFor ? crestFor(event.awayTeamId, event.awayTeamName) || undefined : undefined,
        timeline: event.timeline,
        incidents: event.incidents,
        comments: event.comments,
        markets,
      });
    }
    if (events.length) data.push({ name: tournament?.name, categoryName: tournament?.categoryName, events });
  }
  return { ...body, data };
}
