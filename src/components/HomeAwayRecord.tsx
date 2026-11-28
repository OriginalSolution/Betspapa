import { useState } from 'react';
import { cx } from '../lib/format';
import {
  bandName,
  FAV_GROUPS,
  groupLabel,
  headline,
  pct,
  roiText,
  SIDE_GROUPS,
  SMALL_SAMPLE,
  type HomeAwayCell,
  type HomeAwayGroup,
  type HomeAwaySummary,
  type HomeAwayTable,
} from '../lib/homeAway';
import { recordMarket } from '../lib/results';
import { isPlayStoreBuild } from '../lib/storeBuild';

function Cell({ group, cell }: { group: HomeAwayGroup; cell: HomeAwayCell }) {
  const small = cell.graded < SMALL_SAMPLE;
  const good = cell.rate != null && cell.rate >= 0.7;
  return (
    <div className={cx('ha-cell', `is-${group}`)}>
      <div className="ha-cell-label">{groupLabel(group)}</div>
      <div className={cx('ha-cell-rate', cell.rate == null ? '' : good ? 'is-good' : 'is-bad')}>{pct(cell.rate)}</div>
      <div className="ha-cell-count">
        {cell.won}/{cell.graded}
        {cell.graded ? ` · ${roiText(cell.roi)}` : ''}
      </div>
      {small && cell.graded > 0 && <div className="ha-cell-small">small sample</div>}
    </div>
  );
}

function Cells({ table, groups }: { table: HomeAwayTable; groups: HomeAwayGroup[] }) {
  const shown = groups.filter((group) => table[group]?.graded > 0);
  if (!shown.length) return <p className="ha-empty">No graded picks yet.</p>;
  return (
    <div className="ha-cells">
      {shown.map((group) => (
        <Cell key={group} group={group} cell={table[group]} />
      ))}
    </div>
  );
}

export function HomeAwayRecord({ summary }: { summary: HomeAwaySummary | undefined }) {
  const [open, setOpen] = useState<'none' | 'markets' | 'bands'>('none');
  if (!summary || summary.picks === 0) return null;
  const head = headline(summary.overall);
  const play = isPlayStoreBuild();
  return (
    <section className="rec-block ha-block" aria-label="Home and away">
      <div className="tip-head">
        <h2>Home vs away</h2>
        <span>Every graded day</span>
      </div>
      <div className="ha-hero">
        <div className="ha-hero-side is-home">
          <small>Home</small>
          <strong>{pct(head.home.rate)}</strong>
          <span>
            {head.home.won}/{head.home.graded} · {roiText(head.home.roi)}
          </span>
        </div>
        <div className="ha-hero-side is-away">
          <small>Away</small>
          <strong>{pct(head.away.rate)}</strong>
          <span>
            {head.away.won}/{head.away.graded} · {roiText(head.away.roi)}
          </span>
        </div>
      </div>
      <h3 className="ha-sub">Picks on a side</h3>
      <Cells table={summary.overall} groups={SIDE_GROUPS} />
      <h3 className="ha-sub">Goal lines and match markets</h3>
      <Cells table={summary.overall} groups={FAV_GROUPS} />
      <p className="ha-note">
        Side picks count for the side they back. Goal lines count for the side that was stronger on home and away form before kick-off. {summary.overall['fav-unknown'].graded > 0 ? `${summary.overall['fav-unknown'].graded} had too few venue games to tell.` : ''}
      </p>
      <div className="ha-toggles" role="tablist" aria-label="Home and away detail">
        <button type="button" role="tab" aria-selected={open === 'markets'} className={cx('rec-filter', open === 'markets' && 'is-on')} onClick={() => setOpen(open === 'markets' ? 'none' : 'markets')}>
          By market
        </button>
        <button type="button" role="tab" aria-selected={open === 'bands'} className={cx('rec-filter', open === 'bands' && 'is-on')} onClick={() => setOpen(open === 'bands' ? 'none' : 'bands')}>
          By confidence
        </button>
      </div>
      {open === 'markets' && (
        <ul className="ha-list">
          {summary.markets.map((row) => (
            <li key={row.market}>
              <strong>{recordMarket(row.market)}</strong>
              <Cells table={row} groups={row.side ? [row.side] : FAV_GROUPS} />
            </li>
          ))}
        </ul>
      )}
      {open === 'bands' && (
        <ul className="ha-list">
          {(['100', '90', '80'] as const).map((band) => (
            <li key={band}>
              <strong>{bandName(band, play)}</strong>
              <Cells table={summary.bands[band]} groups={[...SIDE_GROUPS, ...FAV_GROUPS]} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** One line per strategy on the Codes record. */
export function StrategySplit({ split }: { split: HomeAwayTable | undefined }) {
  if (!split) return null;
  const groups = ([...SIDE_GROUPS, ...FAV_GROUPS] as HomeAwayGroup[]).filter((group) => split[group]?.graded > 0);
  if (!groups.length) return null;
  return (
    <div className="ha-cells is-compact">
      {groups.map((group) => (
        <Cell key={group} group={group} cell={split[group]} />
      ))}
    </div>
  );
}
