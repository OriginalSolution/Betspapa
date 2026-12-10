import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { AdSlot } from '../components/AdSlot';
import { LiveAlertsBanner } from '../components/AlertSetup';
import { EmptyState, MatchSkeleton } from '../components/MatchBoard';
import { ErrorBanner, FilterChips } from '../components/Chrome';
import { SavedFilters } from '../components/SavedFilters';
import { TodayBoard, TodaySortBar, WeekStrip, type TodaySort } from '../components/TodayBoard';
import { scopeLabel, TodaySearch } from '../components/TodaySearch';
import { CapacitorHttp } from '@capacitor/core';
import { useEngineBoard } from '../state/engine';
import { apiUrl } from '../lib/apiJson';
import { isNativeApp, nativeRequestOptions, readJsonBody } from '../lib/nativeHttp';
import { applyFilter, type BoardFilter } from '../lib/group';
import { canUseSavedFilters } from '../lib/proAccess';
import { applySavedFilters, loadSavedFilters, writeSavedFilters, type SavedChip } from '../lib/savedFilters';
import { fetchResults, type ResultsView } from '../lib/results';
import { attachGradedPicks, pastDayEmpty } from '../lib/pastDay';
import { useStore } from '../state/store';
import type { Match } from '../types';
import { isIosStoreBuild } from '../lib/storeBuild';

type PromoCard = { id: string; title: string; image: string; banner?: string; route: string; matchId: string };

const PROMOS_URL = 'https://api.betspapa.com/api/promos';

async function loadPromos(): Promise<{ promos?: PromoCard[] }> {
  // App Store build: promo flyers can carry partner art, so they stay off on iOS (HANDOFF §3a review gates).
  if (isIosStoreBuild()) return { promos: [] };
  if (isNativeApp()) {
    const response = await CapacitorHttp.request(nativeRequestOptions('GET', PROMOS_URL, { connectMs: 12_000, readMs: 15_000 }));
    if (response.status < 200 || response.status >= 300) return { promos: [] };
    return readJsonBody(response.data) as { promos?: PromoCard[] };
  }
  const host = typeof location !== 'undefined' ? location.hostname : '';
  const response = await fetch(host === 'localhost' || host === '127.0.0.1' ? '/api/promos' : apiUrl('/api/promos'));
  if (!response.ok) return { promos: [] };
  return response.json();
}

function promoHref(item: PromoCard) {
  if (item.route === 'match' && item.matchId) return `/match/${item.matchId}`;
  if (item.route === 'slips') return '/slips';
  if (item.route === 'picks') return '/picks';
  return '/';
}

function PromoCarousel() {
  const [items, setItems] = useState<PromoCard[]>([]);
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let stop = false;
    void loadPromos()
      .then((body) => {
        if (!stop) setItems(Array.isArray(body.promos) ? body.promos : []);
      })
      .catch(() => {
        /* the board still loads */
      });
    return () => {
      stop = true;
    };
  }, []);
  useEffect(() => {
    if (items.length < 2 || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const timer = window.setInterval(() => {
      const node = scroller.current;
      if (!node) return;
      const next = node.scrollLeft + node.clientWidth >= node.scrollWidth - 8 ? 0 : node.scrollLeft + node.clientWidth;
      node.scrollTo({ left: next, behavior: 'smooth' });
    }, 5000);
    return () => window.clearInterval(timer);
  }, [items.length]);
  if (!items.length) return null;
  return (
    <div className="promo-carousel" ref={scroller} aria-label="Promos">
      {items.map((item, index) => (
        <Link key={item.id} to={promoHref(item)}>
          <img src={item.banner || item.image} alt={item.title} loading={index === 0 ? 'eager' : 'lazy'} decoding="async" />
        </Link>
      ))}
    </div>
  );
}

function useEngine() {
  return useEngineBoard().state;
}

export function TodayPage() {
  const { matches, loading, ready, feedNote, refresh, date, today } = useStore();
  const [record, setRecord] = useState<ResultsView | null>(null);
  const [params, setParams] = useSearchParams();
  const [filter, setFilter] = useState<BoardFilter>('all');
  const [saved, setSaved] = useState<SavedChip[]>(() => loadSavedFilters());
  const [visible, setVisible] = useState(30);
  const [sort, setSort] = useState<TodaySort>('kickoff');
  const engine = useEngine();
  const [query, setQuery] = useState('');
  const [extra, setExtra] = useState<Match[]>([]);
  const onQuery = useCallback((value: string) => setQuery(value), []);
  const teamId = params.get('team') || '';
  const leagueId = params.get('league') || '';
  const pool = (teamId || leagueId) && extra.length ? extra : matches;
  const scoped = pool.filter((match) => {
    if (teamId) return match.home.id === teamId || match.away.id === teamId;
    if (leagueId) return match.competition.id === leagueId;
    return true;
  });
  const filtersOn = canUseSavedFilters();
  const shown = applyFilter(filtersOn ? applySavedFilters(scoped, saved) : scoped, filter);
  const keepSaved = (next: SavedChip[]) => {
    setSaved(next);
    writeSavedFilters(next);
  };
  const waiting = !ready || (loading && matches.length === 0);
  const searching = query.trim().length >= 2;

  useEffect(() => {
    let stop = false;
    setRecord(null);
    if (date >= today) return undefined;
    // Only the graded picks: the booked-code rows run to megabytes and Today never shows them.
    void fetchResults(date, true)
      .then((view) => {
        if (!stop && view.day === date) setRecord(view);
      })
      .catch(() => {
        /* the fixture board still stands on its own */
      });
    return () => {
      stop = true;
    };
  }, [date, today]);

  const board = date < today ? attachGradedPicks(shown, record?.picks) : shown;
  const empty = pastDayEmpty({
    date,
    today,
    feedNote,
    filtered: Boolean(teamId || leagueId || (filtersOn && saved.length) || filter !== 'all'),
  });

  return (
    <>
      <LiveAlertsBanner />
      <PromoCarousel />
      <TodaySearch matches={matches} onQuery={onQuery} onCorpus={setExtra} />
      {!searching && (teamId || leagueId) && (
        <div className="scope-bar">
          <strong>{scopeLabel(pool, teamId, leagueId)}</strong>
          <button type="button" onClick={() => setParams({})}>
            Clear
          </button>
        </div>
      )}
      {searching ? null : (
        <>
          {!(teamId || leagueId) && <WeekStrip />}
          {!(teamId || leagueId) && filtersOn && <SavedFilters matches={matches} saved={saved} onChange={keepSaved} />}
          {!(teamId || leagueId) && !filtersOn && (
            <p className="pro-lock">
              Saved filters are part of Pro. <Link to="/pro">See Pro</Link>
            </p>
          )}
          {!(teamId || leagueId) && <TodaySortBar value={sort} onChange={setSort} />}
          {!(teamId || leagueId) && <FilterChips value={filter} onChange={setFilter} />}
          {feedNote && (
            <div className="banner" role="status">
              <p>{feedNote}</p>
              {matches.length > 0 && (
                <button type="button" onClick={refresh}>
                  Retry
                </button>
              )}
            </div>
          )}
          <ErrorBanner />
          {waiting ? (
            <MatchSkeleton />
          ) : shown.length === 0 ? (
            <EmptyState
              title={empty.title}
              body={empty.body}
              action={
                feedNote ? (
                  <button type="button" className="btn" onClick={refresh}>
                    Retry
                  </button>
                ) : undefined
              }
            />
          ) : (
            <>
              <TodayBoard matches={board.slice(0, visible)} sort={sort} engine={engine} summary={date < today ? record?.summary || null : null} />
              {visible < shown.length && (
                <button type="button" className="btn btn-quiet" onClick={() => setVisible((count) => count + 30)}>
                  Show more
                </button>
              )}
            </>
          )}
          <AdSlot />
        </>
      )}
    </>
  );
}
