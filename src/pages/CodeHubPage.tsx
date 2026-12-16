import { useEffect, useState } from 'react';
import { Navigate, useSearchParams } from 'react-router-dom';
import { CodeActions } from '../components/CodeActions';
import { friendlyError } from '../lib/apiJson';
import { codeHubDailyMarkets, codeHubWeekDays, fetchCodeHub, type CodeHubBook, type CodeHubSlip, type CodeHubView } from '../lib/codeHub';
import { codeHubVisible } from '../lib/codeHubGate';
import { dayChip, gmtDay, oddsText, oddsTitle } from '../lib/codes';
import { groupByKickoffDay } from '../lib/kickoffDays';
import { DESK_NAMES, type DeskId } from '../lib/engineSlips';
import { cx } from '../lib/format';

function BookLine({ book }: { book: CodeHubBook }) {
  const name = DESK_NAMES[book.desk as DeskId];
  if (!name || !book.code) return null;
  return (
    <p className="code-foot code-book-row">
      <span className="code-book-name">{name}</span>
      <CodeActions code={book.code} desk={book.desk} link={book.link} />
    </p>
  );
}

function SlipBlock({ slip }: { slip: CodeHubSlip }) {
  const days = groupByKickoffDay(slip.legs, (leg) => leg.kickoff);
  return (
    <article className="code-part">
      <header>
        <div>
          <p>
            {slip.marketName} · {slip.legCount} picks
            {slip.legs.some((leg) => leg.lowerLeague) ? <em className="lower-league">Lower league</em> : null}
          </p>
        </div>
      </header>
      <p className="code-odds" title={oddsTitle(slip.totalOdds)}>{slip.legCount} picks · {oddsText(slip.totalOdds)} odds</p>
      {slip.books.map((book) => <BookLine key={`${book.desk}-${book.code}`} book={book} />)}
      <div className="codehub-legs">
        {days.map((group) => (
          <section key={group.day || 'undated'}>
            {group.label ? <h3 className="code-day-heading">{group.label}</h3> : null}
            <ul>
              {group.items.map((leg) => (
                <li key={`${leg.eventId}-${leg.market}`}>
                  <strong>
                    {leg.home} vs {leg.away}
                    {leg.lowerLeague ? <em className="lower-league">Lower league</em> : null}
                  </strong>
                  <span>{leg.label} · {oddsText(leg.odds)}</span>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </article>
  );
}

function WeekBoard({ data }: { data: CodeHubView }) {
  return (
    <>
      {data.day ? <p className="code-when">{gmtDay(data.day)}</p> : null}
      {data.markets.length === 0 && <p className="code-empty">No codes yet.</p>}
      {data.masters.length > 0 && <h2 className="code-section-title">Master codes</h2>}
      {data.masters.map((group) => (
        <section className="code-part" key={group.label}>
          <header>
            <div>
              <p>{group.label}</p>
            </div>
          </header>
          {group.slips.map((slip) => (
            <div key={slip.id}>
              <p className="code-odds">
                {slip.marketName} · {slip.legCount} picks · {oddsText(slip.totalOdds)}
                {slip.lowerLeague ? <em className="lower-league">Lower league</em> : null}
              </p>
              {slip.books.map((book) => <BookLine key={`${slip.id}-${book.desk}-${book.code}`} book={book} />)}
            </div>
          ))}
        </section>
      ))}
      {data.markets.map((market) => (
        <section key={market.id}>
          <h2 className="code-section-title">{market.name}</h2>
          {market.slips.map((slip) => <SlipBlock key={slip.id} slip={slip} />)}
        </section>
      ))}
    </>
  );
}

function DailyBoard({ data, day }: { data: CodeHubView; day: string }) {
  const markets = codeHubDailyMarkets(data, day);
  return (
    <>
      <p className="code-when">{gmtDay(day).toUpperCase()}</p>
      {markets.length === 0 && <p className="code-empty">No codes yet.</p>}
      {markets.map((market) => (
        <section key={market.id}>
          <h2 className="code-section-title">{market.name}</h2>
          {market.slips.map((slip) => <SlipBlock key={slip.id} slip={slip} />)}
        </section>
      ))}
    </>
  );
}

export function CodeHubPage() {
  const [data, setData] = useState<CodeHubView | null>(null);
  const [error, setError] = useState('');
  const [params, setParams] = useSearchParams();
  const segment = params.get('tab') === 'daily' ? 'daily' : 'week';
  const days = data?.days?.length === 7 ? data.days : codeHubWeekDays();
  const today = new Date().toISOString().slice(0, 10);
  const [day, setDay] = useState(() => (days.includes(today) ? today : days[0] || ''));
  const selected = days.includes(day) ? day : (days.includes(today) ? today : days[0] || '');

  function setSegment(item: 'week' | 'daily') {
    const next = new URLSearchParams(params);
    if (item === 'week') next.delete('tab');
    else next.set('tab', item);
    setParams(next, { replace: true });
  }

  useEffect(() => {
    if (!codeHubVisible()) return;
    let gone = false;
    fetchCodeHub()
      .then((view) => {
        if (!gone) setData(view);
      })
      .catch((reason) => {
        if (!gone) setError(friendlyError(reason, 'Code Hub could not be read.'));
      });
    return () => {
      gone = true;
    };
  }, []);

  if (!codeHubVisible()) return <Navigate to="/codes" replace />;

  return (
    <div className="codes">
      <h1 className="code-section-title">Code Hub</h1>
      <div className="code-seg is-pair" role="tablist" aria-label="Code Hub">
        {(['week', 'daily'] as const).map((item) => (
          <button key={item} type="button" role="tab" aria-selected={segment === item} className={cx(segment === item && 'is-on')} onClick={() => setSegment(item)}>
            {item === 'week' ? 'Week' : 'Daily'}
          </button>
        ))}
      </div>
      {error && <p className="code-empty">{error}</p>}
      {segment === 'daily' && (
        <div className="code-days">
          {days.map((iso) => {
            const chip = dayChip(iso);
            return (
              <button key={iso} type="button" className={cx('code-day', iso === selected && 'is-on')} onClick={() => setDay(iso)}>
                <span>{chip.weekday}</span>
                <strong>{chip.day}</strong>
              </button>
            );
          })}
        </div>
      )}
      {data && segment === 'week' && <WeekBoard data={data} />}
      {data && segment === 'daily' && <DailyBoard data={data} day={selected} />}
    </div>
  );
}
