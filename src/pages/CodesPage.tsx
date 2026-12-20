import { useCallback, useEffect, useRef, useState } from 'react';
import { friendlyError } from '../lib/apiJson';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { CodeActions } from '../components/CodeActions';
import { Crest } from '../components/Crest';
import {
  bookingLine,
  codesIn,
  dailyCards,
  detailSlot,
  dayChip,
  cachedCodes,
  fetchCodes,
  gmtClock,
  gmtDay,
  hasCode,
  isMasterStrategyId,
  ladderDays,
  masterCards,
  regularCards,
  mixText,
  oddsText,
  oddsTitle,
  recordHasLegs,
  recordLine,
  readbackLine,
  refreshCodes,
  weekBookingLine,
  type CodeNotice,
  type CodePart,
  type CodeSlot,
  type CodesView,
  weekCards,
  waitingCards,
  type CodeStrategy,
  type RecordsCompilation,
} from '../lib/codes';
import { playCodeLabel, playShotTier } from '../lib/pickCodes';
import { codeHubVisible } from '../lib/codeHubGate';
import { groupByKickoffDay } from '../lib/kickoffDays';
import { isPlayStoreBuild } from '../lib/storeBuild';
import { recordingSince } from '../lib/results';
import { StrategySplit } from '../components/HomeAwayRecord';
import { cx } from '../lib/format';
import { canSeeCode } from '../lib/proAccess';
import { useStore } from '../state/store';
import { useProduct } from '../state/product';
import { codeLegHidden, teamKey } from '../lib/teamMarks';
import { TeamTap } from '../components/TeamMark';
import { markFresh, newCodes } from '../lib/freshCode';
import { goToBookedCodes, useFreshCodes } from '../lib/useFreshCodes';

const SEEN = 'betspapa.codeNotices';

function seenIds(): Set<string> {
  try {
    const raw = JSON.parse(localStorage.getItem(SEEN) || '[]');
    return new Set(Array.isArray(raw) ? raw.filter((id) => typeof id === 'string') : []);
  } catch {
    return new Set();
  }
}

function remember(id: string) {
  const next = seenIds();
  next.add(id);
  localStorage.setItem(SEEN, JSON.stringify([...next].slice(-40)));
}

export function CodeAlertCard({ notice, onOpen }: { notice: CodeNotice; onOpen: () => void }) {
  return (
    <div className="code-alert">
      <button type="button" className="code-alert-open" onClick={onOpen}>
        <span className="code-alert-kicker">Betspapa · Strategies</span>
        <strong>{notice.title}</strong>
        <span className="code-alert-body">{notice.body}</span>
        {(notice.home || notice.away) && (
          <span className="code-alert-teams">
            <Crest team={{ id: notice.home, name: notice.home, shortName: notice.home, abbr: '', color: '', crest: notice.homeCrest }} size={28} />
            <Crest team={{ id: notice.away, name: notice.away, shortName: notice.away, abbr: '', color: '', crest: notice.awayCrest }} size={28} />
          </span>
        )}
        <em>Tap to open the code</em>
      </button>
      {notice.code && <CodeCopy code={notice.code} />}
    </div>
  );
}

/** The share code stays beside Copy and Load. A banner or a refresh must not drop it. */
function CodeCopy({ code, desk, link }: { code: string; desk?: string; link?: string }) {
  return <CodeActions code={code} desk={desk} link={link} className="code-actions" codeClassName="code-booking-code" />;
}

function Risk({ part, warning }: { part: CodePart; warning: string }) {
  if (!part.highRisk) return null;
  return (
    <p className="code-risk">
      <b>HIGH RISK</b>
      <span>{part.highRiskWhy}. {warning}</span>
    </p>
  );
}

function Logos({ part }: { part: CodePart }) {
  return (
    <span className="code-logos">
      <img src="/bookies/sportybet.png" alt="SportyBet" />
      {part.football && <img src="/bookies/football.png" alt="Football.com" />}
    </span>
  );
}

function codeText(part: CodePart, extra = ''): string {
  if (!canSeeCode(part.code, part.firstKick)) return 'Early code · Pro';
  return `${part.code} · ${part.legCount} legs · ${oddsText(part.totalOdds)}${part.short ? ' · SHORT' : ''}${extra}`;
}

function EarlyCode({ code, firstKick }: { code: string; firstKick?: string }) {
  if (canSeeCode(code, firstKick)) return <CodeCopy code={code} />;
  return (
    <Link to="/pro" className="pro-lock">
      Early code · Pro
    </Link>
  );
}

function PartBlock({ part, warning, index, total }: { part: CodePart; warning: string; index: number; total: number }) {
  const open = canSeeCode(part.code, part.firstKick);
  return (
    <article className="code-part">
      <header>
        <div>
          <p>{part.label ? part.label : part.rung ? `Top ${part.rung} tips` : `Part ${index + 1} of ${total}`}{part.tier ? ` · ${playShotTier(part.tier)}` : ''}{part.cap ? ` · cap ${part.cap.toFixed(2)}` : ''}</p>
        </div>
        {open ? <CodeCopy code={part.code} link={part.link} /> : <EarlyCode code={part.code} firstKick={part.firstKick} />}
      </header>
      {!isPlayStoreBuild() && <Logos part={part} />}
      <p className="code-odds" title={oddsTitle(part.totalOdds)}>{part.legCount} legs · {oddsText(part.totalOdds)} odds{part.firstKick ? ` · ${gmtDay(part.firstKick.slice(0, 10))} ${gmtClock(part.firstKick)} – ${gmtClock(part.lastKick)} GMT` : ''}</p>
      {!isPlayStoreBuild() && open && part.football && part.footballCode && part.footballCode !== part.code && (
        <p className="code-foot">
          Football.com <CodeCopy code={part.footballCode} desk="footballcom" link={part.footballLink} />
          {part.footballLegs ? <span className="code-foot-note">{part.footballLegs} of {part.legCount} legs{part.footballMissing?.length ? ` · not on Football.com: ${part.footballMissing.join(', ')}` : ''}</span> : null}
        </p>
      )}
      <Risk part={part} warning={warning} />
      <p className="code-read">{readbackLine(part)}{part.readAt ? ` · price at ${gmtClock(part.readAt)} GMT` : ''}</p>
      {mixText(part.mix) && <p className="code-mix">{mixText(part.mix)}</p>}
    </article>
  );
}

/** NerdyTips Ladder: one card, one line per nested code (top 10, top 15, ...), each with its own copy button. */
function LadderCard({ item, slot, warning }: { item: CodeStrategy; slot: CodeSlot; warning: string }) {
  const parts = [...slot.parts].sort((a, b) => (a.rung || a.legCount) - (b.rung || b.legCount));
  const biggest = parts[parts.length - 1];
  return (
    <article className="code-card">
      <Link to={`/codes/${item.id}`} className="code-card-main">
        <i>{item.code}</i>
        <div>
          <strong>{playCodeLabel(item.name)}</strong>
          {biggest && (parts.some((part) => part.label)
            ? <span>{parts.length} {parts.length === 1 ? 'code' : 'codes'} · up to {Math.max(...parts.map((part) => part.legCount))} tips each</span>
            : <span>{parts.length} {parts.length === 1 ? 'code' : 'codes'} · top {parts[0].legCount} to top {biggest.legCount} tips</span>)}
        </div>
      </Link>
      {parts.map((part) => (
        <div className="code-today" key={part.code}>
          <span title={oddsTitle(part.totalOdds)}>{part.label || `Top ${part.rung || part.legCount}`} · {part.legCount} legs · {oddsText(part.totalOdds)}{part.status === 'lost' ? ` · lost (${part.settled} of ${part.legCount} settled)` : part.status === 'won' ? ' · won' : ''}</span>
          {canSeeCode(part.code, part.firstKick) ? <CodeCopy code={part.code} link={part.link} /> : <EarlyCode code={part.code} firstKick={part.firstKick} />}
        </div>
      ))}
      {parts.some((part) => part.highRisk) && <p className="code-risk code-risk-tight"><span>{parts.filter((part) => part.highRisk).map((part) => part.highRiskWhy).filter((why, index, all) => why && all.indexOf(why) === index).join(' · ')}. {warning}</span></p>}
    </article>
  );
}

/** Empty strategies are hidden; this one quiet line says when the next codes come. */
function NextBooking({ line, none, title }: { line: string; none: boolean; title: string }) {
  if (none) {
    return (
      <div className="code-none">
        <strong>{title}</strong>
        <p className="code-when">{line}</p>
      </div>
    );
  }
  return <p className="code-when code-next">{line}</p>;
}

/** A strategy with nothing booked yet: same card, no copy button, and when the next codes book. */
function WaitingCard({ item, reason, line }: { item: CodeStrategy; reason: string; line: string }) {
  return (
    <article className="code-card code-card-waiting">
      <Link to={`/codes/${item.id}`} className="code-card-main">
        <i>{item.code}</i>
        <div>
          <strong>{playCodeLabel(item.name)}</strong>
          <span>{reason}</span>
          <span>{line}</span>
        </div>
      </Link>
    </article>
  );
}

/** Shown while /api/codes is on its way, so the tab never looks empty or broken. */
function CodesSkeleton() {
  return (
    <div className="code-list code-skel" role="status" aria-label="Loading codes">
      {[0, 1, 2, 3].map((n) => (
        <article className="code-card" key={n} aria-hidden="true">
          <div className="code-card-main">
            <i className="code-skel-bar" />
            <div>
              <strong className="code-skel-bar code-skel-title" />
              <span className="code-skel-bar code-skel-line" />
            </div>
          </div>
        </article>
      ))}
    </div>
  );
}

const RECORDS_PAGE = 10;

function RecordsSection({ data }: { data: CodesView }) {
  const compilations = data.recordsCompilations?.compilations || [];
  const [openId, setOpenId] = useState('');
  const [page, setPage] = useState(0);
  if (!compilations.length) return null;
  return (
    <section className="code-records" aria-label="Records">
      <h2 className="code-section-title">Records</h2>
      {compilations.map((compilation) => (
        <RecordsCard
          key={compilation.id}
          compilation={compilation}
          open={openId === compilation.id}
          page={openId === compilation.id ? page : 0}
          onToggle={() => {
            setOpenId((current) => (current === compilation.id ? '' : compilation.id));
            setPage(0);
          }}
          onPage={setPage}
        />
      ))}
    </section>
  );
}

function RecordsCard({
  compilation,
  open,
  page,
  onToggle,
  onPage,
}: {
  compilation: RecordsCompilation;
  open: boolean;
  page: number;
  onToggle: () => void;
  onPage: (page: number) => void;
}) {
  const slips = compilation.slips || [];
  const pages = Math.max(1, Math.ceil(slips.length / RECORDS_PAGE));
  const safePage = Math.min(page, pages - 1);
  const shown = slips.slice(safePage * RECORDS_PAGE, safePage * RECORDS_PAGE + RECORDS_PAGE);
  const count = compilation.slipCount || slips.length;
  return (
    <article className="code-card code-records-card">
      <button type="button" className="code-card-main code-records-toggle" onClick={onToggle} aria-expanded={open}>
        <i className="code-records-badge">{compilation.code}</i>
        <div>
          <strong>{compilation.name}</strong>
          <span>{count} {count === 1 ? 'slip' : 'slips'}</span>
          {compilation.insight?.summary && <span className="code-records-insight">{compilation.insight.summary}</span>}
        </div>
      </button>
      {!slips.length && compilation.empty && <p className="code-empty">{compilation.empty}</p>}
      {open && shown.length > 0 && (
        <div className="code-records-slips">
          {shown.map((slip) => (
            <div className="code-records-slip" key={`${compilation.id}-${slip.index}-${slip.code || slip.legCount}`}>
              <div>
                <strong>Slip {slip.index}</strong>
                <span title={oddsTitle(slip.totalOdds)}>{slip.legCount} legs · {oddsText(slip.totalOdds)}</span>
              </div>
              {slip.code
                ? (canSeeCode(slip.code, slip.firstKick) ? <CodeCopy code={slip.code} link={slip.link} /> : <EarlyCode code={slip.code} firstKick={slip.firstKick} />)
                : <span className="code-when">Booking</span>}
              {!isPlayStoreBuild() && slip.code && slip.link && (
                <p className="code-records-links">
                  <a href={slip.link} target="_blank" rel="noreferrer">SportyBet</a>
                  {slip.football && slip.footballLink ? <a href={slip.footballLink} target="_blank" rel="noreferrer">Football.com</a> : null}
                </p>
              )}
            </div>
          ))}
          {pages > 1 && (
            <div className="code-records-pager">
              <button type="button" className="btn btn-quiet" disabled={safePage <= 0} onClick={() => onPage(safePage - 1)}>Previous</button>
              <span>Slip {safePage * RECORDS_PAGE + 1}–{Math.min(slips.length, (safePage + 1) * RECORDS_PAGE)}</span>
              <button type="button" className="btn btn-quiet" disabled={safePage >= pages - 1} onClick={() => onPage(safePage + 1)}>Show more</button>
            </div>
          )}
        </div>
      )}
    </article>
  );
}

function SlotLine({ slot }: { slot: CodeSlot }) {
  const part = slot.parts[0];
  if (!part) return <p className="code-empty">{slot.empty}</p>;
  const open = canSeeCode(part.code, part.firstKick);
  return (
    <div className="code-slotline">
      <div>
        <span title={oddsTitle(part.totalOdds)}>{part.legCount} legs · {oddsText(part.totalOdds)}{part.status === 'lost' ? ` · Lost · ${part.settled} of ${part.legCount} settled` : ''}</span>
      </div>
      {open ? <CodeCopy code={part.code} link={part.link} /> : <EarlyCode code={part.code} firstKick={part.firstKick} />}
    </div>
  );
}

export function CodesPage() {
  const { strategy: strategyId = '' } = useParams();
  const navigate = useNavigate();
  const { settings } = useStore();
  const { lists } = useProduct();
  // The last read draws at once; the fresh read replaces it a moment later.
  const [data, setData] = useState<CodesView | null>(() => cachedCodes());
  const [live, setLive] = useState(false);
  const [error, setError] = useState('');
  const [params, setParams] = useSearchParams();
  const segment: 'week' | 'daily' | 'record' = params.get('tab') === 'daily' || params.get('tab') === 'record' ? params.get('tab') as 'daily' | 'record' : 'week';
  const setSegment = (item: 'week' | 'daily' | 'record') => {
    const next = new URLSearchParams(params);
    if (item === 'week') next.delete('tab');
    else next.set('tab', item);
    setParams(next, { replace: true });
  };
  const [day, setDay] = useState(() => data?.today || '');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<CodeNotice | null>(null);
  const posted = useRef(new Set<string>());

  const load = useCallback(async (fresh = false) => {
    const view = fresh ? await refreshCodes() : await fetchCodes();
    setData(view);
    setLive(true);
    setDay((current) => current || view.today);
    setError('');
    return view;
  }, []);

  useEffect(() => {
    let stop = false;
    const run = () => {
      load(false).catch((reason) => {
        if (!stop) setError(friendlyError(reason, 'Codes could not load. Check your connection and try again.'));
      });
    };
    run();
    const timer = window.setInterval(run, 60_000);
    return () => {
      stop = true;
      window.clearInterval(timer);
    };
  }, [load]);

  useEffect(() => {
    if (!data || !live) return;
    const seen = seenIds();
    const next = data.notices.find((item) => settings.bankerCodes.includes(item.strategy) && !seen.has(item.id));
    setNotice(next || null);
    if (!next || typeof Notification === 'undefined' || Notification.permission !== 'granted' || posted.current.has(next.id)) return;
    posted.current.add(next.id);
    const card = new Notification(next.title, { body: next.body, icon: next.homeCrest || '/icon-192.png' });
    card.onclick = () => goToBookedCodes(navigate, `/codes/${next.strategy}`, next.code ? [{ code: next.code, desk: 'sportybet' }] : []);
  }, [data, live, settings.bankerCodes, navigate]);

  // Just-booked or newly read-back codes glow and open SportyBet on tap.
  useFreshCodes(data ? `${strategyId}|${segment}|${day}|${data.readAt}|${codesIn(data).length}` : null);

  const strategy = data?.strategies.find((item) => item.id === strategyId) || null;
  const recordRow = data?.record.strategies.find((item) => item.id === strategyId);

  async function readBack() {
    setBusy(true);
    try {
      const before = codesIn(data).map((item) => item.code);
      const view = await refreshCodes();
      markFresh(newCodes(before, codesIn(view)));
      setData(view);
      setDay((current) => current || view.today);
      setError('');
    } catch (reason) {
      setError(friendlyError(reason, 'Read back did not finish. Try again in a moment.'));
    } finally {
      setBusy(false);
    }
  }

  if (strategy && data) {
    const detail = detailSlot(data, strategy);
    // Ladder codes are nested, so the page shows the latest day's codes and the legs once (the biggest code holds them all).
    const ladderDay = strategy.id === 'nerdyladder' || strategy.id === 'ultimate'
      ? [...data.days].reverse().find((iso) => (data.dailies[iso]?.[strategy.id]?.parts || []).length > 0)
      : '';
    const ladderParts = ladderDay ? [...(data.dailies[ladderDay]?.[strategy.id]?.parts || [])].sort((a, b) => (a.rung || a.legCount) - (b.rung || b.legCount)) : [];
    const week: CodeSlot = ladderDay ? { parts: ladderParts, empty: '' } : detail;
    // Ultimate: the slips hold every leg (Top 10 / Top 20 are cut from slip 1), so the legs list shows the slips.
    const legParts = ladderDay ? (strategy.id === 'ultimate' ? ladderParts.filter((part) => (part.rung || 0) > 100) : ladderParts.slice(-1)) : week.parts;
    const visibleLegs = legParts.flatMap((part) => part.legs).filter((leg) => !codeLegHidden(lists, leg));
    const legGroups = codeHubVisible()
      ? groupByKickoffDay(visibleLegs, (leg) => leg.kickoff)
      : [{ day: '', label: '', items: visibleLegs }];
    return (
      <div className="codes">
        <p className="code-family">{strategy.code} · {data.week.label}</p>
        {week.parts.length === 0 && <p className="code-empty">{week.empty}</p>}
        {week.parts.map((part, index) => (
          <PartBlock key={part.code} part={part} warning={data.warning} index={index} total={week.parts.length} />
        ))}
        {week.parts[0] && (
          <section className="code-legs">
            <h2>Legs {legParts.reduce((sum, part) => sum + part.legCount, 0)}</h2>
            {legGroups.map((group) => (
              <div key={group.day || 'legs'}>
                {codeHubVisible() && group.label ? <h3 className="code-day-heading">{group.label}</h3> : null}
                {group.items.map((leg) => (
                  <div className="code-leg" key={`${leg.eventId}-${leg.label}`}>
                    <time>{gmtClock(leg.kickoff)}</time>
                    <div>
                      <p>
                        <TeamTap team={{ id: teamKey(leg.home), name: leg.home, crest: leg.homeCrest }}>
                          <Crest team={{ id: leg.home, name: leg.home, shortName: leg.home, abbr: '', color: '', crest: leg.homeCrest }} size={22} />
                          <span>{leg.home}</span>
                        </TeamTap>
                      </p>
                      <p>
                        <TeamTap team={{ id: teamKey(leg.away), name: leg.away, crest: leg.awayCrest }}>
                          <Crest team={{ id: leg.away, name: leg.away, shortName: leg.away, abbr: '', color: '', crest: leg.awayCrest }} size={22} />
                          <span>{leg.away}</span>
                        </TeamTap>
                      </p>
                      {codeHubVisible() && leg.lowerLeague && <em className="lower-league">Lower league</em>}
                    </div>
                    <div className="code-leg-pick">
                      <b>{leg.label}</b>
                      <span title={oddsTitle(leg.odds)}>{oddsText(leg.odds)}</span>
                      {leg.status !== 'open' && <em className={leg.status === 'lost' ? 'is-lost' : ''}>{leg.status}{leg.score ? ` ${leg.score}` : ''}</em>}
                      {leg.mismatch && <em className="is-lost">Mismatch</em>}
                      {leg.highRisk && <em className="is-lost" title={leg.highRiskWhy || ''}>HIGH RISK</em>}
                    </div>
                    {leg.reason && <p className="code-leg-reason">{leg.reason}</p>}
                  </div>
                ))}
              </div>
            ))}
          </section>
        )}
        {recordRow && (
          <div className="code-record-block">
            <p className="code-record-line">Today{recordRow.today?.id ? ` · ${gmtDay(recordRow.today.id)}` : ''}: {recordLine(recordRow.today || recordRow)}</p>
            <p className="code-record-line">This week{recordRow.week?.label ? ` · ${recordRow.week.label}` : ''}: {recordLine(recordRow.week || recordRow)}. Graded from Sportradar.</p>
          </div>
        )}
      </div>
    );
  }

  const selected = day || data?.today || '';
  const ladder = data?.dailies && selected ? ladderDays(data) : [];
  const now = Date.now();
  const weekShown = data ? weekCards(data) : [];
  const dailyShown = data && selected ? dailyCards(data, selected) : [];
  const weekMaster = masterCards(weekShown);
  const weekRegular = regularCards(weekShown);
  const dailyMaster = dailyShown.filter((row) => isMasterStrategyId(row.strategy.id));
  const dailyRegular = dailyShown.filter((row) => !isMasterStrategyId(row.strategy.id));
  const regularStrategyCount = (data?.strategies || []).filter((item) => !isMasterStrategyId(item.id)).length;
  const quiet = !!data?.reading;
  const waitingWeek = data ? waitingCards(data) : [];
  const waitingDaily = data && selected ? waitingCards(data, selected) : [];

  return (
    <div className="codes">
      {notice && (
        <CodeAlertCard
          notice={notice}
          onOpen={() => {
            remember(notice.id);
            setNotice(null);
            goToBookedCodes(navigate, `/codes/${notice.strategy}`, notice.code ? [{ code: notice.code, desk: 'sportybet' }] : []);
          }}
        />
      )}
      {codeHubVisible() && (
        <article className="code-card">
          <Link to="/code-hub" className="code-card-main">
            <i>Hub</i>
            <div>
              <strong>Code Hub</strong>
            </div>
          </Link>
        </article>
      )}
      <div className="code-seg" role="tablist">
        {(['week', 'daily', 'record'] as const).map((item) => (
          <button key={item} type="button" role="tab" aria-selected={segment === item} className={cx(segment === item && 'is-on')} onClick={() => setSegment(item)}>
            {item === 'week' ? 'Week' : item === 'daily' ? 'Daily' : 'Record'}
          </button>
        ))}
      </div>
      {data?.readAt && <p className="code-when">{data.week?.label ? `${data.week.label} · ` : ''}Read back {gmtClock(data.readAt)} GMT · next {gmtClock(data.nextReadAt)} GMT · week codes book Mon 00:05 GMT · dailies book 21:00 GMT the day before. Refresh only reads back.</p>}
      <button type="button" className="btn btn-quiet code-refresh" onClick={readBack} disabled={busy}>{busy ? 'Reading back' : 'Read back'}</button>
      {error && <p className="code-empty">{error}</p>}
      {data?.reading && <p className="code-empty">Reading the share codes back. Nothing is shown until a code comes back live.</p>}

      {!data && !error && <CodesSkeleton />}

      {segment === 'week' && data && (
        <div className="code-list">
          {!quiet && weekShown.filter((item) => hasCode(item.week)).length === 0 && (
            <NextBooking line={weekBookingLine(now)} none title="No codes right now" />
          )}
          {weekMaster.length > 0 && <h2 className="code-section-title">Master slips</h2>}
          {weekMaster.map((item) => {
            const part = hasCode(item.week) ? item.week.parts[0] : undefined;
            return (
              <article className="code-card" key={item.id}>
                <Link to={`/codes/${item.id}`} className="code-card-main">
                  <i>{item.code}</i>
                  <div>
                    <strong>{playCodeLabel(item.name)}</strong>
                    {part && (
                      <span title={oddsTitle(part.totalOdds)}>{codeText(part, item.week.parts.length > 1 ? ` · +${item.week.parts.length - 1} more code` : '')}</span>
                    )}
                    {part?.highRisk && <em>HIGH RISK</em>}
                  </div>
                </Link>
                {part && (canSeeCode(part.code, part.firstKick) ? <CodeCopy code={part.code} link={part.link} /> : <EarlyCode code={part.code} firstKick={part.firstKick} />)}
                {item.week.parts.slice(1).map((extra, index) => (
                  <div className="code-today" key={extra.code}>
                    <span>Part {index + 2}{extra.tier ? ` · ${playShotTier(extra.tier)}` : ''} · {extra.legCount} legs</span>
                    {canSeeCode(extra.code, extra.firstKick) ? <CodeCopy code={extra.code} link={extra.link} /> : <EarlyCode code={extra.code} firstKick={extra.firstKick} />}
                  </div>
                ))}
                {part?.highRisk && <p className="code-risk code-risk-tight"><span>{part.highRiskWhy}. {data.warning}</span></p>}
                {hasCode(item.today) && (
                  <div className="code-today">
                    <span>Today</span>
                    <SlotLine slot={item.today} />
                  </div>
                )}
              </article>
            );
          })}
          {weekRegular.length > 0 && weekMaster.length > 0 && <h2 className="code-section-title">Strategies</h2>}
          {weekRegular.map((item) => {
            const part = hasCode(item.week) ? item.week.parts[0] : undefined;
            return (
              <article className="code-card" key={item.id}>
                <Link to={`/codes/${item.id}`} className="code-card-main">
                  <i>{item.code}</i>
                  <div>
                    <strong>{playCodeLabel(item.name)}</strong>
                    {part && (
                      <span title={oddsTitle(part.totalOdds)}>{codeText(part, item.week.parts.length > 1 ? ` · +${item.week.parts.length - 1} more code` : '')}</span>
                    )}
                    {part?.highRisk && <em>HIGH RISK</em>}
                  </div>
                </Link>
                {part && (canSeeCode(part.code, part.firstKick) ? <CodeCopy code={part.code} link={part.link} /> : <EarlyCode code={part.code} firstKick={part.firstKick} />)}
                {item.week.parts.slice(1).map((extra, index) => (
                  <div className="code-today" key={extra.code}>
                    <span>Part {index + 2}{extra.tier ? ` · ${playShotTier(extra.tier)}` : ''} · {extra.legCount} legs</span>
                    {canSeeCode(extra.code, extra.firstKick) ? <CodeCopy code={extra.code} link={extra.link} /> : <EarlyCode code={extra.code} firstKick={extra.firstKick} />}
                  </div>
                ))}
                {part?.highRisk && <p className="code-risk code-risk-tight"><span>{data.warning}</span></p>}
                {hasCode(item.today) && (
                  <div className="code-today">
                    <span>Today</span>
                    <SlotLine slot={item.today} />
                  </div>
                )}
              </article>
            );
          })}
          {waitingWeek.length > 0 && <h2 className="code-section-title">Waiting for codes</h2>}
          {waitingWeek.map(({ strategy, reason }) => (
            <WaitingCard key={strategy.id} item={strategy} reason={reason} line={weekBookingLine(now)} />
          ))}
          <RecordsSection data={data} />
        </div>
      )}

      {segment === 'daily' && data && (
        <div className="code-daily">
          <div className="code-days">
            {data.days.map((iso) => {
              const chip = dayChip(iso);
              return (
                <button key={iso} type="button" className={cx('code-day', iso === selected && 'is-on')} onClick={() => setDay(iso)}>
                  <span>{chip.weekday}</span>
                  <strong>{chip.day}</strong>
                </button>
              );
            })}
          </div>
          <p className="code-when">{gmtDay(selected).toUpperCase()} · up to 50 legs per slip · target {data.target}+</p>
          {!quiet && dailyRegular.length < regularStrategyCount && (
            <NextBooking line={bookingLine(now, selected)} none={dailyRegular.length === 0 && dailyMaster.length === 0} title={`No codes for ${gmtDay(selected)} yet`} />
          )}
          {dailyMaster.length > 0 && <h2 className="code-section-title">Master slips</h2>}
          {dailyMaster.map(({ strategy: item, slot }) => {
            const part = slot.parts[0];
            return (
              <article className="code-card" key={item.id}>
                <Link to={`/codes/${item.id}`} className="code-card-main">
                  <i>{item.code}</i>
                  <div>
                    <strong>{playCodeLabel(item.name)}</strong>
                    {part && <span title={oddsTitle(part.totalOdds)}>{codeText(part, part.status === 'lost' ? ` · lost (${part.settled} of ${part.legCount} settled)` : part.status === 'won' ? ' · won' : '')}</span>}
                    {part?.highRisk && <em>HIGH RISK</em>}
                  </div>
                </Link>
                {part && (canSeeCode(part.code, part.firstKick) ? <CodeCopy code={part.code} link={part.link} /> : <EarlyCode code={part.code} firstKick={part.firstKick} />)}
                {slot.parts.slice(1).map((extra, index) => (
                  <div className="code-today" key={extra.code}>
                    <span>Part {index + 2}{extra.tier ? ` · ${playShotTier(extra.tier)}` : ''} · {extra.legCount} legs</span>
                    {canSeeCode(extra.code, extra.firstKick) ? <CodeCopy code={extra.code} link={extra.link} /> : <EarlyCode code={extra.code} firstKick={extra.firstKick} />}
                  </div>
                ))}
                {part?.highRisk && <p className="code-risk code-risk-tight"><span>{part.highRiskWhy}. {data.warning}</span></p>}
              </article>
            );
          })}
          {dailyRegular.length > 0 && dailyMaster.length > 0 && <h2 className="code-section-title">Strategies</h2>}
          {dailyRegular.map(({ strategy: item, slot }) => {
            if (item.id === 'nerdyladder' || item.id === 'nerdycombo' || item.id === 'ultimate' || item.id === 'sure80') return <LadderCard key={item.id} item={item} slot={slot} warning={data.warning} />;
            const part = slot.parts[0];
            return (
              <article className="code-card" key={item.id}>
                <Link to={`/codes/${item.id}`} className="code-card-main">
                  <i>{item.code}</i>
                  <div>
                    <strong>{playCodeLabel(item.name)}</strong>
                    {part && <span title={oddsTitle(part.totalOdds)}>{codeText(part, part.status === 'lost' ? ` · lost (${part.settled} of ${part.legCount} settled)` : part.status === 'won' ? ' · won' : '')}</span>}
                    {part?.highRisk && <em>HIGH RISK</em>}
                  </div>
                </Link>
                {part && (canSeeCode(part.code, part.firstKick) ? <CodeCopy code={part.code} link={part.link} /> : <EarlyCode code={part.code} firstKick={part.firstKick} />)}
                {slot.parts.slice(1).map((extra, index) => (
                  <div className="code-today" key={extra.code}>
                    <span>Part {index + 2}{extra.tier ? ` · ${playShotTier(extra.tier)}` : ''} · {extra.legCount} legs</span>
                    {canSeeCode(extra.code, extra.firstKick) ? <CodeCopy code={extra.code} link={extra.link} /> : <EarlyCode code={extra.code} firstKick={extra.firstKick} />}
                  </div>
                ))}
                {part?.highRisk && <p className="code-risk code-risk-tight"><span>{part.highRiskWhy}. {data.warning}</span></p>}
              </article>
            );
          })}
          {waitingDaily.length > 0 && <h2 className="code-section-title">Waiting for codes</h2>}
          {waitingDaily.map(({ strategy, reason }) => (
            <WaitingCard key={strategy.id} item={strategy} reason={reason} line={bookingLine(now, selected)} />
          ))}
          {ladder.length > 0 && <h2 className="code-sub">Ladder dailies this week</h2>}
          {ladder.map((row) => {
            const part = row.slot.parts[0];
            return (
              <article className="code-card code-card-slim" key={row.iso}>
                <div>
                  <strong>{dayChip(row.iso).weekday}</strong>
                  {part && <span>{codeText(part)}</span>}
                  {part?.highRisk && <em>HIGH RISK</em>}
                </div>
                {part && (canSeeCode(part.code, part.firstKick) ? <CodeCopy code={part.code} link={part.link} /> : <EarlyCode code={part.code} firstKick={part.firstKick} />)}
              </article>
            );
          })}
          <RecordsSection data={data} />
        </div>
      )}

      {segment === 'record' && data && (
        <div className="code-list">
          <p className="code-when">{recordingSince(data.record.since)}. This week and each day show won, lost, void, and the hit rate of decided legs, so strategies can be compared day by day and week by week. Graded from Sportradar, cross-checked with the share readback. A mismatch is flagged and does not change the result. Each strategy is split by the side its legs back; goal lines by the side stronger on home and away form.</p>
          {data.record.strategies.some((row) => isMasterStrategyId(row.id) && (recordHasLegs(row.week || row) || (row.days || []).some((day) => recordHasLegs(day)))) && (
            <h2 className="code-section-title">Master slips</h2>
          )}
          {data.record.strategies.filter((row) => isMasterStrategyId(row.id)).map((row) => {
            const name = data.strategies.find((item) => item.id === row.id);
            const week = row.week || row;
            const days = (row.days || []).filter((day) => recordHasLegs(day));
            if (!recordHasLegs(week) && days.length === 0) return null;
            return (
              <article className="code-card" key={row.id}>
                <div>
                  <strong>{playCodeLabel(name?.name || row.id)}</strong>
                  <span>This week{row.week?.label ? ` · ${row.week.label}` : ''}: {recordLine(week)}</span>
                </div>
                {days.length > 0 && (
                  <ul className="code-record-days">
                    {days.map((day) => (
                      <li key={day.id}><span>{gmtDay(day.id)}</span> {recordLine(day)}</li>
                    ))}
                  </ul>
                )}
                <StrategySplit split={row.split} />
              </article>
            );
          })}
          {data.record.strategies.some((row) => !isMasterStrategyId(row.id)) && (
            <h2 className="code-section-title">Strategies</h2>
          )}
          {data.record.strategies.filter((row) => !isMasterStrategyId(row.id)).map((row) => {
            const name = data.strategies.find((item) => item.id === row.id);
            const week = row.week || row;
            const days = (row.days || []).filter((day) => recordHasLegs(day));
            const past = (row.weeks || []).filter((item) => item.id !== week.id && recordHasLegs(item));
            return (
              <article className="code-card" key={row.id}>
                <div>
                  <strong>{playCodeLabel(name?.name || row.id)}</strong>
                  <span>This week{row.week?.label ? ` · ${row.week.label}` : ''}: {recordLine(week)}</span>
                </div>
                {days.length > 0 && (
                  <ul className="code-record-days">
                    {days.map((day) => (
                      <li key={day.id}><span>{gmtDay(day.id)}</span> {recordLine(day)}</li>
                    ))}
                  </ul>
                )}
                {past.map((prev, index) => {
                  const prevDays = (prev.days || []).filter((day) => recordHasLegs(day));
                  return (
                    <div className="code-record-past" key={prev.id}>
                      <span>{index === 0 ? 'Last week' : 'Week'}{prev.label ? ` · ${prev.label}` : ''}: {recordLine(prev)}</span>
                      {prevDays.length > 0 && (
                        <ul className="code-record-days">
                          {prevDays.map((day) => (
                            <li key={day.id}><span>{gmtDay(day.id)}</span> {recordLine(day)}</li>
                          ))}
                        </ul>
                      )}
                    </div>
                  );
                })}
                <StrategySplit split={row.split} />
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
