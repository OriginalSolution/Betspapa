import { BoardSkeleton } from './components/BoardSkeleton';
import { lazy, Suspense, useEffect, useState } from 'react';
import { Navigate, Route, Routes, useLocation, useNavigate, useParams } from 'react-router-dom';
import { registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { AlertSetupProvider } from './components/AlertSetup';
import { Rail, SideNav, TabBar, Toasts, TopBar } from './components/Chrome';
import { TeamMarkProvider } from './components/TeamMark';
import { TodayPage } from './pages/TodayPage';
import { isNativeApp } from './lib/nativeHttp';
import { refreshEntitlement } from './lib/playBilling';
import { PRO_CHANGED_EVENT } from './lib/proAccess';
import { playCodeLabel } from './lib/pickCodes';
import { isPlayStoreBuild } from './lib/storeBuild';
import { longDay } from './lib/format';
import { applyPageMeta, pageMeta } from './lib/seo';
import { ntMarketTitle } from './lib/ntMarkets';
import { useStore } from './state/store';
import { LineupProvider } from './components/Lineups';
import { useSlipAlert, useSlipBellAlerts } from './components/SlipTrack';

/** Today ships in the first bundle. Every other screen is its own chunk, fetched on first use or when the app is idle. */
const FollowingPage = lazy(() => import('./pages/FollowingPage').then((module) => ({ default: module.FollowingPage })));
const InboxPage = lazy(() => import('./pages/InboxPage').then((module) => ({ default: module.InboxPage })));
const ListsPage = lazy(() => import('./pages/ListsPage').then((module) => ({ default: module.ListsPage })));
const LivePage = lazy(() => import('./pages/LivePage').then((module) => ({ default: module.LivePage })));
const MatchPage = lazy(() => import('./pages/MatchPage').then((module) => ({ default: module.MatchPage })));
const MorePage = lazy(() => import('./pages/MorePage').then((module) => ({ default: module.MorePage })));
const ProPage = lazy(() => import('./pages/ProPage').then((module) => ({ default: module.ProPage })));
const BookedPage = lazy(() => import('./pages/BookedPage').then((module) => ({ default: module.BookedPage })));
const CodesPage = lazy(() => import('./pages/CodesPage').then((module) => ({ default: module.CodesPage })));
const CodeHubPage = lazy(() => import('./pages/CodeHubPage').then((module) => ({ default: module.CodeHubPage })));
const PicksPage = lazy(() => import('./pages/PicksPage').then((module) => ({ default: module.PicksPage })));
const RankingsPage = lazy(() => import('./pages/RankingsPage').then((module) => ({ default: module.RankingsPage })));
const SettingsPage = lazy(() => import('./pages/SettingsPage').then((module) => ({ default: module.SettingsPage })));
const SlipsPage = lazy(() => import('./pages/SlipsPage').then((module) => ({ default: module.SlipsPage })));
const TeamListsPage = lazy(() => import('./pages/TeamListsPage').then((module) => ({ default: module.TeamListsPage })));
const TrendsPage = lazy(() => import('./pages/TrendsPage').then((module) => ({ default: module.TrendsPage })));
const RecordPage = lazy(() => import('./pages/RecordPage').then((module) => ({ default: module.RecordPage })));

const PAGE_CHUNKS = [
  () => import('./pages/FollowingPage'),
  () => import('./pages/InboxPage'),
  () => import('./pages/ListsPage'),
  () => import('./pages/LivePage'),
  () => import('./pages/MatchPage'),
  () => import('./pages/MorePage'),
  () => import('./pages/ProPage'),
  () => import('./pages/BookedPage'),
  () => import('./pages/CodesPage'),
  () => import('./pages/CodeHubPage'),
  () => import('./pages/PicksPage'),
  () => import('./pages/RankingsPage'),
  () => import('./pages/SettingsPage'),
  () => import('./pages/SlipsPage'),
  () => import('./pages/TeamListsPage'),
  () => import('./pages/TrendsPage'),
  () => import('./pages/RecordPage'),
];

/** Warm every screen chunk once the first board is up, so a tab tap never waits on the network. */
function prefetchScreens() {
  const run = () => {
    for (const load of PAGE_CHUNKS) void load().catch(() => {});
  };
  const idle = (window as Window & { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number }).requestIdleCallback;
  // Wait for the first board's requests, then use idle time.
  window.setTimeout(() => (idle ? idle(run, { timeout: 4000 }) : run()), 3000);
}

function PageWait() {
  return <BoardSkeleton label="Loading" rows={3} />;
}

/** /codes stays the live route. /strategies redirects there and keeps the query string. */
function StrategiesAlias() {
  const { strategy } = useParams();
  const { search } = useLocation();
  return <Navigate to={`${strategy ? `/codes/${strategy}` : '/codes'}${search}`} replace />;
}

const titles: Record<string, string> = {
  '/': 'Today',
  '/live': 'Live',
  '/picks': 'Picks',
  '/codes': 'Strategies',
  '/strategies': 'Strategies',
  '/code-hub': 'Code Hub',
  '/trends': 'Trends',
  '/slips': 'Slips',
  '/slips/teams': 'Teams',
  '/slips/booked': 'Booked & tracking',
  '/record': 'Record',
  '/record/codes': 'Codes record',
  '/rankings': 'Rankings',
  '/lists': 'Lists',
  '/more': 'More',
  '/pro': 'Pro',
  '/following': 'Following',
  '/inbox': 'Alerts',
  '/settings': 'Settings',
};

function screenTitle(pathname: string, search: string): string {
  if (pathname.startsWith('/codes/') || pathname.startsWith('/strategies/')) {
    const names: Record<string, string> = {
      classic: playCodeLabel('Banker Classic'),
      gold: playCodeLabel('Banker Gold'),
      shield: playCodeLabel('Banker Shield'),
      capped: playCodeLabel('Banker Capped'),
      ladder: playCodeLabel('Banker Ladder'),
      under45: 'Under 4.5 Goals',
      under45plus: 'Under 4.5 Goals 1.29+',
      outsidebox: 'Shots Outside Box',
      bothagree: 'Both teams agree',
      leaguestats: 'League Stats',
      fortress: 'Fortress home',
      lategoals: 'Late goals',
      youth: 'Women’s & youth',
      safety: 'Safety slip',
      bounce: 'Bounce-back',
      congestion: 'Fixture congestion',
      sleepers: 'Defensive sleepers',
      dnb: 'Draw no bet',
      h2h: 'Head to head',
      movers: 'Market movers',
      nowin: 'No win',
      totalgoals: 'Total goals',
      under25: 'Under 2.5 filter',
      perfect: 'Perfect record',
      home2plus: 'Home win or 2+',
      similar: 'Similar opponents',
      handicap: 'Handicap balance',
      nerdytips: isPlayStoreBuild() ? 'Expert 50' : 'NerdyTips 50',
      nerdyladder: isPlayStoreBuild() ? 'Expert Ladder' : 'NerdyTips Ladder',
      nerdytreble: isPlayStoreBuild() ? 'Expert Treble' : 'NerdyTips Treble',
      nerdyasc: isPlayStoreBuild() ? 'Expert Ascending' : 'NerdyTips Ascending',
      nerdydesc: isPlayStoreBuild() ? 'Expert Descending' : 'NerdyTips Descending',
      nerdyconf: isPlayStoreBuild() ? 'Expert Confidence' : 'NerdyTips Confidence',
      nerdycombo: isPlayStoreBuild() ? 'Expert Combos' : 'NerdyTips Combos',
      sure80: '80% Sure',
      sure100: '100-odds Sure',
      ultimate: 'Ultimate',
      oneup: '1UP early',
      tablepedigree: 'Table Pedigree',
      venuegoals: 'Venue Goals',
    };
    const codeId = pathname.split('/')[2] || '';
    return names[codeId] || ntMarketTitle(codeId, isPlayStoreBuild()) || 'Strategies';
  }
  if (pathname === '/record/picks') {
    const day = new URLSearchParams(search).get('day');
    return day ? longDay(day) : 'Graded picks';
  }
  return titles[pathname] ?? 'Betspapa';
}

type OpenTarget = { route?: string; matchId?: string; trendId?: string };

export function App() {
  const location = useLocation();
  const navigate = useNavigate();
  const { matches } = useStore();
  const match = location.pathname.startsWith('/match/')
    ? matches.find((item) => location.pathname === `/match/${item.id}`)
    : undefined;
  // One line in the bar on every screen: the scoreboard below already names both sides in full.
  const title = match ? `${match.home.shortName} v ${match.away.shortName}` : screenTitle(location.pathname, location.search);
  useSlipAlert();
  useSlipBellAlerts();
  const kept = ['/', '/picks', '/trends', '/slips', '/following'];
  const [seen, setSeen] = useState<string[]>(() => [location.pathname]);
  // A purchase, a restore or a renewal changes what is locked. Remount the screens so none keeps its old lock.
  const [proEpoch, setProEpoch] = useState(0);
  useEffect(() => {
    const redraw = () => setProEpoch((value) => value + 1);
    window.addEventListener(PRO_CHANGED_EVENT, redraw);
    void refreshEntitlement();
    const resume = () => {
      if (document.visibilityState === 'visible') void refreshEntitlement();
    };
    document.addEventListener('visibilitychange', resume);
    return () => {
      window.removeEventListener(PRO_CHANGED_EVENT, redraw);
      document.removeEventListener('visibilitychange', resume);
    };
  }, []);
  useEffect(() => {
    setSeen((current) => (current.includes(location.pathname) ? current : [...current, location.pathname]));
  }, [location.pathname]);

  const matchMeta = match ? { home: match.home.shortName, away: match.away.shortName, competition: match.competition.name } : undefined;
  useEffect(() => {
    applyPageMeta(pageMeta(location.pathname, title, matchMeta));
  }, [location.pathname, title]);

  useEffect(() => {
    if (!isNativeApp()) return;
    let alive = true;
    let handle: PluginListenerHandle | undefined;
    const Watch = registerPlugin<{
      pendingOpen(): Promise<OpenTarget>;
      addListener(eventName: 'open', listener: (open: OpenTarget) => void): Promise<PluginListenerHandle>;
    }>('Watch');
    const follow = (open: OpenTarget | null | undefined) => {
      if (!alive || !open) return;
      // An in-app path (iOS betspapa://open?route=/codes links). Only our own routes, never an outside URL.
      if (open.route && /^\/[a-z0-9/_-]*$/i.test(open.route) && !open.matchId) {
        navigate(open.route);
        return;
      }
      if (open.route === 'slip') {
        navigate(open.trendId ? `/slips?slip=${encodeURIComponent(open.trendId)}` : '/slips');
        return;
      }
      if (open.matchId) {
        const trend = open.trendId ? `?trend=${encodeURIComponent(open.trendId)}` : '';
        navigate(`/match/${open.matchId}${trend}`);
        return;
      }
      if (open.route === 'codes' || open.route === 'strategies') {
        navigate(open.trendId ? `/codes/${open.trendId}` : '/codes');
        return;
      }
      if (open.route === 'picks') {
        navigate('/picks');
        return;
      }
      if (open.route === 'today') {
        navigate('/');
        return;
      }
      if (open.route === 'trend') {
        navigate(open.trendId ? `/trends?trend=${encodeURIComponent(open.trendId)}` : '/trends');
      }
    };
    void (async () => {
      handle = await Watch.addListener('open', follow);
      try {
        follow(await Watch.pendingOpen());
      } catch {
        /* the card still opens the app */
      }
    })();
    return () => {
      alive = false;
      void handle?.remove();
    };
  }, [navigate]);

  useEffect(() => {
    prefetchScreens();
    const splash = document.getElementById('boot-splash');
    if (!splash) return;
    splash.classList.add('is-gone');
    const timer = window.setTimeout(() => splash.remove(), 450);
    return () => window.clearTimeout(timer);
  }, []);

  return (
    <AlertSetupProvider>
      <LineupProvider>
      <TeamMarkProvider>
      <div className={isPlayStoreBuild() ? 'shell is-play' : 'shell'}>
        <SideNav />
        <div className="center">
          <TopBar title={title} />
          <main className="main" key={proEpoch}>
            {seen.includes('/') && (
              <div hidden={location.pathname !== '/'}>
                <TodayPage />
              </div>
            )}
            {seen.includes('/picks') && (
              <div hidden={location.pathname !== '/picks'}>
                <Suspense fallback={<PageWait />}>
                  <PicksPage />
                </Suspense>
              </div>
            )}
            {seen.includes('/trends') && (
              <div hidden={location.pathname !== '/trends'}>
                <Suspense fallback={<PageWait />}>
                  <TrendsPage />
                </Suspense>
              </div>
            )}
            {seen.includes('/slips') && (
              <div hidden={location.pathname !== '/slips'}>
                <Suspense fallback={<PageWait />}>
                  <SlipsPage />
                </Suspense>
              </div>
            )}
            {seen.includes('/following') && (
              <div hidden={location.pathname !== '/following'}>
                <Suspense fallback={<PageWait />}>
                  <FollowingPage />
                </Suspense>
              </div>
            )}
            {!kept.includes(location.pathname) && (
            <Suspense fallback={<PageWait />}>
            <Routes>
              <Route path="/live" element={<LivePage />} />
              <Route path="/record" element={<RecordPage />} />
              <Route path="/record/picks" element={<RecordPage />} />
              <Route path="/record/codes" element={<RecordPage />} />
              <Route path="/rankings" element={<RankingsPage />} />
              <Route path="/lists" element={<ListsPage />} />
              <Route path="/more" element={<MorePage />} />
              <Route path="/pro" element={<ProPage />} />
              <Route path="/inbox" element={<InboxPage />} />
              <Route path="/settings" element={<SettingsPage />} />
              <Route path="/slips/booked" element={<BookedPage />} />
              <Route path="/slips/teams" element={<TeamListsPage />} />
              <Route path="/codes" element={<CodesPage />} />
              <Route path="/strategies" element={<StrategiesAlias />} />
              <Route path="/code-hub" element={<CodeHubPage />} />
              <Route path="/codes/:strategy" element={<CodesPage />} />
              <Route path="/strategies/:strategy" element={<StrategiesAlias />} />
              <Route path="/match/:id" element={<MatchPage />} />
            </Routes>
            </Suspense>
            )}
          </main>
        </div>
        <Rail />
        <TabBar />
        <Toasts />
      </div>
      </TeamMarkProvider>
      </LineupProvider>
    </AlertSetupProvider>
  );
}
