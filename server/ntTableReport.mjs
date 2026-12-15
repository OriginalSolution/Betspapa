/**
 * Settle-report note for the 15 Dec 2026 table-position rules (server/ntRules.mjs, owner "Yes to todays games").
 * Reads the decisions logged by the selection path (learn/nt-table-rules-decisions.jsonl: dropped by rule 1/3/4, boosted by rule 2)
 * and grades each event+market from the settled legs in learn/results.jsonl, falling back to the Sportradar final score.
 * Writes learn/reviews/nt-table-rules-2026-12-15.md|json. Read-only apart from those two files; never changes a rule.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { curlJson } from './legPositions.mjs';

export const TABLE_RULES_DAY = '2026-12-15';

function lines(file) {
  if (!existsSync(file)) return [];
  const out = [];
  for (const line of readFileSync(file, 'utf8').split('\n')) { if (!line) continue; try { out.push(JSON.parse(line)); } catch { /* torn */ } }
  return out;
}

/** Grade a market from a full-time score. Returns 'won' | 'bust' | null (unknown market). */
export function gradeMarket(market, hg, ag) {
  const t = hg + ag;
  switch (market) {
    case 'home': return hg > ag ? 'won' : 'bust';
    case 'away': return ag > hg ? 'won' : 'bust';
    case 'draw': return hg === ag ? 'won' : 'bust';
    case 'dc-1x': return hg >= ag ? 'won' : 'bust';
    case 'dc-x2': return ag >= hg ? 'won' : 'bust';
    case 'dc-12': return hg !== ag ? 'won' : 'bust';
    case 'btts': return hg > 0 && ag > 0 ? 'won' : 'bust';
    case 'btts-no': return hg === 0 || ag === 0 ? 'won' : 'bust';
    case 'home-score': return hg > 0 ? 'won' : 'bust';
    case 'away-score': return ag > 0 ? 'won' : 'bust';
    default: {
      const m = String(market || '').match(/^(over|under)(\d)5$/);
      if (!m) return null;
      const line = Number(m[2]) + 0.5;
      return (m[1] === 'over' ? t > line : t < line) ? 'won' : 'bust';
    }
  }
}

export async function tableRulesReport({ dataDir, day = TABLE_RULES_DAY, socks = 'socks5h://127.0.0.1:41080', fetchScore = null }) {
  const decisions = lines(join(dataDir, 'learn', 'nt-table-rules-decisions.jsonl'));
  const byKey = new Map();
  for (const d of decisions) {
    const key = d.eventId + '|' + d.market + '|' + d.rule;
    if (!byKey.has(key)) byKey.set(key, d);
  }
  const settled = new Map();
  for (const r of lines(join(dataDir, 'learn', 'results.jsonl'))) {
    if (r.type !== 'leg' || (r.outcome !== 'won' && r.outcome !== 'bust')) continue;
    settled.set(r.eventId + '|' + r.market, { outcome: r.outcome, ft: r.ft, badLuck: r.badLuck || null });
  }
  const scores = new Map();
  const score = async (eventId) => {
    if (scores.has(eventId)) return scores.get(eventId);
    let ft = null;
    try {
      if (fetchScore) ft = await fetchScore(eventId);
      else {
        const id = String(eventId).match(/(\d+)$/)?.[1];
        const url = 'https://stats.fn.sportradar.com/common/en/Europe:Berlin/gismo/match_info/' + id;
        let body = await curlJson(url, '');
        if (!body && socks) body = await curlJson(url, socks);
        const m = body?.doc?.[0]?.data?.match;
        const ended = m?.status?.name === 'Ended' || m?.ended_uts || m?.periods?.ft;
        if (m?.periods?.ft && ended && !m.postponed && !m.canceled) ft = [Number(m.periods.ft.home), Number(m.periods.ft.away)];
      }
    } catch { ft = null; }
    scores.set(eventId, ft);
    return ft;
  };
  const rows = [];
  for (const d of byKey.values()) {
    let outcome = null; let ft = null; let source = '';
    const s = settled.get(d.eventId + '|' + d.market);
    if (s) { outcome = s.outcome; ft = s.ft; source = 'results'; }
    else {
      const sc = await score(d.eventId);
      if (sc) { outcome = gradeMarket(d.market, sc[0], sc[1]); ft = sc.join('-'); source = 'sportradar'; }
    }
    rows.push({ ...d, outcome, ft, source, profit: outcome === 'won' ? Math.round(((Number(d.price) || 1) - 1) * 100) / 100 : outcome === 'bust' ? -1 : null });
  }
  const groups = {};
  for (const r of rows) {
    const g = groups[r.rule + ' ' + r.outcome] || (groups[r.rule + ' ' + r.outcome] = { rule: r.rule, decision: r.outcome, n: 0, won: 0, bust: 0, unsettled: 0, profit: 0 });
    g.n += 1;
    if (r.outcome === 'won') { g.won += 1; g.profit += r.profit; } else if (r.outcome === 'bust') { g.bust += 1; g.profit -= 1; } else g.unsettled += 1;
  }
  const summary = Object.values(groups).map((g) => ({ ...g, profit: Math.round(g.profit * 100) / 100 })).sort((a, b) => a.rule.localeCompare(b.rule));
  const report = { day, generatedAt: new Date().toISOString(), note: 'Legs the 15 Dec table rules dropped (T1 home not higher on the home table, T3 under 3.5 top-5 v bottom-3 on split tables, T4 1X/X2 lower-mid v lower-mid/bottom-3) or boosted (T2 home top-5 v bottom-3). Flat 1-unit profit at the SportyBet price. Report only.', summary, rows };
  const dir = join(dataDir, 'learn', 'reviews');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'nt-table-rules-' + day + '.json'), JSON.stringify(report, null, 1));
  const md = ['# NerdyTips table rules ' + day + ': how the affected legs did', '', report.note, '', '| rule | decision | legs | won | bust | unsettled | profit |', '| --- | --- | --- | --- | --- | --- | --- |',
    ...summary.map((g) => `| ${g.rule} | ${g.decision} | ${g.n} | ${g.won} | ${g.bust} | ${g.unsettled} | ${g.profit} |`), '',
    '| rule | decision | match | market | price | positions | result | score |', '| --- | --- | --- | --- | --- | --- | --- | --- |',
    ...rows.map((r) => `| ${r.rule} | ${r.outcome} | ${r.match} | ${r.market} | ${r.price ?? ''} | H ${r.hpos} (home table ${r.hposS}) v A ${r.apos} (away table ${r.aposS}) of ${r.tableN} | ${r.outcome ?? 'unsettled'} | ${r.ft ?? ''} |`), ''];
  writeFileSync(join(dir, 'nt-table-rules-' + day + '.md'), md.join('\n'));
  return report;
}

export function tableRulesOneLine(report) {
  if (!report.rows.length) return 'table rules 15 Dec: no rule-affected legs logged';
  return 'table rules 15 Dec: ' + report.summary.map((g) => `${g.rule} ${g.decision} ${g.won}W/${g.bust}L${g.unsettled ? '/' + g.unsettled + ' unsettled' : ''} (${g.profit >= 0 ? '+' : ''}${g.profit})`).join(', ');
}
