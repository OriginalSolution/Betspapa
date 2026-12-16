import { useEffect, useState } from 'react';
import { Navigate } from 'react-router-dom';
import { CodeActions } from '../components/CodeActions';
import { friendlyError } from '../lib/apiJson';
import { codeHubVisible } from '../lib/codeHubGate';
import { fetchCodeHub, type CodeHubSlip, type CodeHubView } from '../lib/codeHub';
import { gmtClock, gmtDay, oddsText, oddsTitle } from '../lib/codes';

function SlipCode({ code, link }: { code: string | null; link?: string }) {
  if (!code) return <p className="code-empty">No booking code was returned for this slip.</p>;
  return <CodeActions code={code} link={link} />;
}

function SlipBlock({ slip }: { slip: CodeHubSlip }) {
  return (
    <article className="code-part">
      <header>
        <div>
          <p>{slip.marketName} · {slip.legCount} picks</p>
        </div>
        <SlipCode code={slip.code} link={slip.link} />
      </header>
      <p className="code-odds" title={oddsTitle(slip.totalOdds)}>{slip.legCount} picks · {oddsText(slip.totalOdds)} odds</p>
      {slip.footballCode && slip.footballCode !== slip.code && (
        <p className="code-foot">
          Football.com <CodeActions code={slip.footballCode} desk="footballcom" link={slip.footballLink} />
        </p>
      )}
      <ul className="codehub-legs">
        {slip.legs.map((leg) => (
          <li key={`${leg.eventId}-${leg.market}`}>
            <strong>{leg.home} vs {leg.away}</strong>
            <span>{leg.label} · {oddsText(leg.odds)} · shared on {leg.sharedOn} {leg.sharedOn === 1 ? 'code' : 'codes'}</span>
          </li>
        ))}
      </ul>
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

  const booked = (data?.markets || []).reduce((sum, market) => sum + market.slips.filter((slip) => slip.code).length, 0);

  return (
    <div className="codes">
      <h1 className="code-section-title">Code Hub · crowd picks</h1>
      <p className="codehub-note">
        These codes are built from public SportyBet Code Hub slips. Popularity is how busy a shared code is. It is not a count of stakes, and it is not a promise a pick will win. This board is separate from Betspapa’s own codes.
      </p>
      {data?.collectedAt && (
        <p className="code-when">
          {data.day ? `${gmtDay(data.day)} · ` : ''}Read {data.codesRead} public {data.codesRead === 1 ? 'code' : 'codes'}
          {data.truncated ? ' (the public list was longer than this pass)' : ''} · {gmtClock(data.collectedAt)} GMT
          {booked ? ` · ${booked} booking ${booked === 1 ? 'code' : 'codes'}` : ''}
        </p>
      )}
      {error && <p className="code-empty">{error}</p>}
      {data?.error && <p className="code-empty">{data.error}</p>}
      {!error && data && data.markets.length === 0 && !data.error && (
        <p className="code-empty">No Code Hub slips qualified for today. Nothing is filled in to make a code.</p>
      )}
      {data && data.masters.length > 0 && <h2 className="code-section-title">Master codes</h2>}
      {data?.masters.map((group) => (
        <section className="code-part" key={group.label}>
          <header>
            <div>
              <p>{group.label}</p>
            </div>
          </header>
          <p className="code-odds">{group.slips.length} of {group.size} slip codes{group.full ? '' : ' · only the slips that qualified'}</p>
          {group.slips.map((slip) => (
            <div className="code-today" key={slip.id}>
              <span>{slip.marketName} · {slip.legCount} picks · {oddsText(slip.totalOdds)}</span>
              {slip.code ? <CodeActions code={slip.code} link={slip.link} /> : <em>No booking code</em>}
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
