import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { NavLink, useLocation, useSearchParams } from 'react-router-dom';
import { addDays } from '../lib/dates';
import { ago, cx, dayWord, formatDay, longDay } from '../lib/format';
import { applyFilter, isLiveStatus, type BoardFilter } from '../lib/group';
import { useStore } from '../state/store';
import { alertTarget } from '../lib/alerts';
import { BANNER_MS, DIGEST_MS, maxVisible } from '../lib/alertBanners';
import { playTierPhrase } from '../lib/pickCodes';
import { codeHubVisible } from '../lib/codeHubGate';
import { isPlayStoreBuild } from '../lib/storeBuild';
import { IconBell, IconCodes, IconLive, IconPicks, IconRank, IconRecord, IconRefresh, IconSettings, IconSlip, IconStar, IconToday, IconTrends, Mark } from './Icons';

const sideLinks = [
  { to: '/', label: 'Today', icon: <IconToday />, end: true },
  { to: '/live', label: 'Live', icon: <IconLive />, end: false },
  { to: '/picks', label: 'Picks', icon: <IconPicks />, end: false },
  { to: '/codes', label: 'Strategies', icon: <IconCodes />, end: false },
  { to: '/trends', label: 'Trends', icon: <IconTrends />, end: false },
  { to: '/record', label: 'Record', icon: <IconRecord />, end: false },
  { to: '/slips', label: 'Slips', icon: <IconSlip />, end: false },
  { to: '/rankings', label: 'Rankings', icon: <IconRank />, end: false },
  { to: '/following', label: 'Following', icon: <IconStar />, end: false },
  { to: '/inbox', label: 'Alerts', icon: <IconBell />, end: false },
  { to: '/lists', label: 'Lists', icon: <IconStar />, end: false },
  { to: '/settings', label: 'Settings', icon: <IconSettings />, end: false },
];

const tabLinks = [
  { to: '/', label: 'Today', icon: <IconToday />, end: true },
  { to: '/picks', label: 'Picks', icon: <IconPicks />, end: false },
  { to: '/codes', label: 'Strategies', icon: <IconCodes />, end: false },
  { to: '/slips', label: 'Slips', icon: <IconSlip />, end: false },
  { to: '/trends', label: 'Trends', icon: <IconTrends />, end: false },
  { to: '/more', label: 'More', icon: <IconSettings />, end: false },
];

export function SideNav() {
  const { matches, unread } = useStore();
  const live = matches.filter((match) => isLiveStatus(match.status)).length;
  const links = codeHubVisible()
    ? [...sideLinks.slice(0, 4), { to: '/code-hub', label: 'Code Hub', icon: <IconCodes />, end: false }, ...sideLinks.slice(4)]
    : sideLinks;
  return (
    <nav className="sidenav" aria-label="Primary">
      <NavLink to="/" className="brand" end>
        <Mark />
        <span>Betspapa</span>
      </NavLink>
      {links.map((link) => (
        <NavLink key={link.to} to={link.to} end={link.end} className={({ isActive }) => cx('side-link', isActive && 'is-active')}>
          <span className="tab-icon">
            {link.icon}
            {link.to === '/live' && live > 0 && <i className="count">{live}</i>}
            {link.to === '/inbox' && unread > 0 && <i className="count">{unread}</i>}
          </span>
          {link.label}
        </NavLink>
      ))}
    </nav>
  );
}

export function TabBar() {
  const { matches } = useStore();
  const live = matches.filter((match) => isLiveStatus(match.status)).length;
  const links = codeHubVisible()
    ? [...tabLinks.slice(0, 3), { to: '/code-hub', label: 'Code Hub', icon: <IconCodes />, end: true }, ...tabLinks.slice(3)]
    : tabLinks;
  return (
    <nav className={cx('tabbar', links.length > 6 && 'has-code-hub')} aria-label="Primary">
      {links.map((link) => (
        <NavLink key={link.to} to={link.to} end={link.end} className={({ isActive }) => cx('tab', isActive && 'is-active')}>
          <span className="tab-icon">
            {link.icon}
            {link.to === '/live' && live > 0 && <i className="count">{live}</i>}
          </span>
          <span className="tab-name">{link.label}</span>
        </NavLink>
      ))}
    </nav>
  );
}

function topSubtitle(pathname: string, date: string, tab = ''): string {
  if (pathname === '/') return longDay(date);
  if (pathname === '/code-hub') return '';
  if (pathname === '/picks') return isPlayStoreBuild() ? 'Today · picks at 8/10+' : 'Today · picks at 80%+';
  if ((pathname.startsWith('/codes/') && pathname !== '/codes') || (pathname.startsWith('/strategies/') && pathname !== '/strategies')) return 'Strategy';
  if (pathname.startsWith('/codes') || pathname.startsWith('/strategies')) {
    if (tab === 'daily') return 'Daily codes';
    if (tab === 'record') return 'Record';
    return 'Week codes';
  }
  if (pathname === '/trends') return 'Add a whole trend to your slip';
  if (pathname === '/slips/booked') return isPlayStoreBuild() ? 'Your codes' : 'Codes for every bookmaker';
  if (pathname === '/record') return playTierPhrase('Every 80%+ pick, graded');
  if (pathname === '/record/picks') return 'Graded picks · top leagues';
  if (pathname === '/record/codes') return 'Booked codes settle with their legs';
  if (pathname === '/live') return 'In play now';
  if (pathname === '/slips') return 'Track, book and get alerts';
  if (pathname === '/slips/teams') return 'Blacklist and Greenlight';
  if (pathname === '/settings') return 'Alerts, sounds and display';
  if (pathname === '/more') return 'Record, lists and settings';
  if (pathname === '/inbox') return 'Goals, results and slip alerts';
  if (pathname === '/following') return 'Teams and matches you follow';
  if (pathname === '/rankings') return 'Tips settled on this phone';
  if (pathname === '/lists') return 'Blacklist and Greenlist';
  if (pathname === '/pro') return 'Betspapa Pro';
  if (pathname.startsWith('/match/')) return 'Match centre';
  return 'Today’s fixtures';
}

export function TopBar({ title }: { title: string }) {
  const { unread, refresh, date } = useStore();
  const { pathname } = useLocation();
  const [params] = useSearchParams();
  const back = pathname.startsWith('/codes/') || pathname.startsWith('/strategies/')
    ? '/codes'
    : pathname === '/record/picks'
    ? `/record?day=${encodeURIComponent(params.get('day') || date)}`
    : pathname === '/slips/booked'
      ? '/trends'
      : '';
  return (
    <header className="topbar">
      {back ? (
        <NavLink to={back} className="icon-btn rec-back" aria-label={pathname.startsWith('/codes/') || pathname.startsWith('/strategies/') ? 'Back to Strategies' : pathname === '/slips/booked' ? 'Back to Trends' : 'Back to the record'}>
          ‹
        </NavLink>
      ) : (
        <NavLink to="/" className="brand mobile-brand" end aria-label="Betspapa home">
          <Mark size={26} />
        </NavLink>
      )}
      <div className="top-title">
        <h1>{title}</h1>
        <p>{topSubtitle(pathname, date, params.get('tab') || '')}</p>
      </div>
      <div className="top-actions">
        <button type="button" className="icon-btn" onClick={refresh} aria-label="Refresh scores">
          <IconRefresh />
        </button>
        <NavLink to="/inbox" className="icon-btn bell" aria-label={unread ? `${unread} unread alerts` : 'Alerts'}>
          <IconBell />
          {unread > 0 && <i className="count">{unread}</i>}
        </NavLink>
      </div>
    </header>
  );
}

export function DateBar() {
  const { date, today, setDate, updatedAt, pollMs } = useStore();
  const span = 21;
  const min = addDays(today, -span);
  const max = addDays(today, span);
  const word = dayWord(date, today);
  return (
    <div className="subbar">
      <div className="date-row">
        <button type="button" className="step" onClick={() => setDate(addDays(date, -1))} disabled={date <= min} aria-label="Previous day">
          ‹
        </button>
        <div className="date-label">
          <strong>{formatDay(date)}</strong>
          {word && <span>{word}</span>}
        </div>
        <button type="button" className="step" onClick={() => setDate(addDays(date, 1))} disabled={date >= max} aria-label="Next day">
          ›
        </button>
      </div>
      <Updated at={updatedAt} pollMs={pollMs} />
    </div>
  );
}

function Updated({ at, pollMs }: { at: number | null; pollMs: number }) {
  const [, bump] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => bump((value) => value + 1), 1000);
    return () => window.clearInterval(timer);
  }, []);
  return <p className="updated">{at ? `Updated ${ago(at)} · every ${Math.round(pollMs / 1000)}s` : 'Waiting for scores'}</p>;
}

const filters: Array<{ id: BoardFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'live', label: 'Live' },
  { id: 'upcoming', label: 'Upcoming' },
  { id: 'finished', label: 'Finished' },
];

export function FilterChips({ value, onChange }: { value: BoardFilter; onChange: (filter: BoardFilter) => void }) {
  const { matches, date, today } = useStore();
  const past = date < today;
  return (
    <div className="chips" role="tablist" aria-label="Filter fixtures">
      {filters.map((filter) => {
        const count = applyFilter(matches, filter.id).length;
        // An older day has nothing live or still to come: unplayed rows are results that never arrived.
        if (past && filter.id === 'live' && count === 0 && value !== 'live') return null;
        const label = past && filter.id === 'upcoming' ? 'No result' : filter.label;
        return (
          <button
            key={filter.id}
            type="button"
            role="tab"
            aria-selected={value === filter.id}
            className={cx('chip', value === filter.id && 'is-on')}
            onClick={() => onChange(filter.id)}
          >
            {label}
            <span>{count}</span>
          </button>
        );
      })}
    </div>
  );
}

export function ErrorBanner() {
  const { error, refresh } = useStore();
  if (!error) return null;
  return (
    <div className="banner" role="alert">
      <p>{error}</p>
      <button type="button" onClick={refresh}>
        Retry
      </button>
    </div>
  );
}

export function Rail() {
  const { inbox, follows, matches } = useStore();
  const latest = inbox.slice(0, 4);
  const followedMatches = matches.filter((match) => follows.matches.includes(match.id));
  const count = follows.matches.length + follows.teams.length;
  return (
    <aside className="rail">
      <div className="rail-block">
        <div className="rail-head">
          <h2>Alerts</h2>
          <NavLink to="/inbox">Open</NavLink>
        </div>
        {latest.length === 0 ? (
          <p className="rail-empty">Follow a match and kick-off, goals, red cards, half-time and full-time show up here.</p>
        ) : (
          <ul className="rail-list">
            {latest.map((item) => (
              <li key={item.id}>
                <NavLink to={`/match/${item.matchId}`}>
                  <strong>{item.title}</strong>
                  <span>{item.body}</span>
                </NavLink>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="rail-block">
        <div className="rail-head">
          <h2>Following</h2>
          <NavLink to="/following">{count}</NavLink>
        </div>
        {count === 0 ? (
          <p className="rail-empty">Star a match or follow a team.</p>
        ) : (
          <ul className="rail-list">
            {followedMatches.map((match) => (
              <li key={match.id}>
                <NavLink to={`/match/${match.id}`}>
                  <strong>
                    {match.home.shortName} vs {match.away.shortName}
                  </strong>
                  <span>{match.competition.name}</span>
                </NavLink>
              </li>
            ))}
            {follows.teams.map((team) => (
              <li key={team.id}>
                <span className="rail-team">
                  <strong>{team.shortName}</strong>
                  <span>Team</span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </aside>
  );
}

export function Toasts() {
  const { toasts, dismissToast } = useStore();
  const [width, setWidth] = useState(() => (typeof window === 'undefined' ? 390 : window.innerWidth));
  useEffect(() => {
    const onResize = () => setWidth(window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  const visible = toasts.slice(0, maxVisible(width));
  const key = visible.map((toast) => toast.id).join('|');
  // Each banner leaves by itself. The next one in line takes its place.
  useEffect(() => {
    const timers = visible.map((toast) => window.setTimeout(() => dismissToast(toast.id), toast.digest ? DIGEST_MS : BANNER_MS));
    return () => timers.forEach((timer) => window.clearTimeout(timer));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, dismissToast]);
  const start = useRef<{ id: string; x: number; y: number } | null>(null);
  const swiped = useRef(false);
  if (!visible.length) return null;
  const waiting = toasts.length - visible.length;
  return (
    <div className="toasts" aria-live="polite" data-toasts={visible.length}>
      {visible.map((toast) => {
        const body = (
          <>
            <strong>{toast.title}</strong>
            <span>{toast.body}</span>
          </>
        );
        const swipe = {
          onPointerDown: (event: PointerEvent<HTMLElement>) => {
            start.current = { id: toast.id, x: event.clientX, y: event.clientY };
          },
          onPointerUp: (event: PointerEvent<HTMLElement>) => {
            const from = start.current;
            start.current = null;
            if (!from || from.id !== toast.id) return;
            if (Math.abs(event.clientX - from.x) > 40 || event.clientY - from.y > 30) {
              swiped.current = true;
              window.setTimeout(() => { swiped.current = false; }, 80);
              dismissToast(toast.id);
            }
          },
        };
        const cls = cx('toast', toast.digest ? 'toast-digest' : `toast-${toast.kind}`);
        const close = (
          <button type="button" className="toast-x" aria-label="Dismiss" onClick={(event) => { event.preventDefault(); event.stopPropagation(); dismissToast(toast.id); }}>
            ×
          </button>
        );
        return (
          <div key={toast.id} className="toast-wrap" data-toast={toast.digest ? 'digest' : 'item'} {...swipe}>
            <NavLink to={toast.digest ? '/inbox' : alertTarget(toast)} className={cls} onClick={(event) => {
                if (swiped.current) event.preventDefault();
                else dismissToast(toast.id);
              }}>
              {body}
            </NavLink>
            {close}
          </div>
        );
      })}
      {waiting > 0 && <span className="toast-more" aria-hidden="true">{`+${waiting}`}</span>}
    </div>
  );
}
