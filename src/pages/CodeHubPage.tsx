import { useEffect, useState } from 'react';
import { Navigate } from 'react-router-dom';
import { CodeActions } from '../components/CodeActions';
import { friendlyError } from '../lib/apiJson';
import { fetchCodeHub, type CodeHubBook, type CodeHubSlip, type CodeHubView } from '../lib/codeHub';
import { codeHubVisible } from '../lib/codeHubGate';
import { gmtDay, oddsText, oddsTitle } from '../lib/codes';
import { groupByKickoffDay } from '../lib/kickoffDays';
import { DESK_NAMES, type DeskId } from '../lib/engineSlips';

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

export function CodeHubPage() {
  const [data, setData] = useState<CodeHubView | null>(null);
  const [error, setError] = useState('');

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
      {data?.day ? <p className="code-when">{gmtDay(data.day)}</p> : null}
      {error && <p className="code-empty">{error}</p>}
      {!error && data && data.markets.length === 0 && <p className="code-empty">No codes yet.</p>}
      {data && data.masters.length > 0 && <h2 className="code-section-title">Master codes</h2>}
      {data?.masters.map((group) => (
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
      {data?.markets.map((market) => (
        <section key={market.id}>
          <h2 className="code-section-title">{market.name}</h2>
          {market.slips.map((slip) => <SlipBlock key={slip.id} slip={slip} />)}
        </section>
      ))}
    </div>
  );
}
