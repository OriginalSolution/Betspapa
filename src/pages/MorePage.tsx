import { Link } from 'react-router-dom';
import { playTierPhrase } from '../lib/pickCodes';
import { proUiOn } from '../lib/proFlag';
import { codeHubVisible } from '../lib/codeHubGate';
import { isPlayStoreBuild } from '../lib/storeBuild';

function moreDetail(detail: string): string {
  if (!isPlayStoreBuild()) return detail;
  if (detail === 'Rates above 80% are tipped') return 'Rates at 8/10+ are tipped';
  return playTierPhrase(detail);
}

const links = [
  { to: '/record', title: 'Record', detail: moreDetail('Every 80%+ pick, graded from the full-time score') },
  { to: '/live', title: 'Live', detail: 'In-play scores' },
  { to: '/trends', title: 'Trends', detail: moreDetail('Rates above 80% are tipped') },
  { to: '/rankings', title: 'Rankings', detail: 'Week, month, and year' },
  { to: '/following', title: 'Following', detail: 'Starred matches and teams' },
  { to: '/lists', title: 'Lists', detail: 'Blacklist and greenlist' },
  { to: '/settings', title: 'Settings', detail: 'Alerts, cheer, and VAR' },
];

export function MorePage() {
  const rows = codeHubVisible()
    ? [{ to: '/code-hub', title: 'Code Hub', detail: 'Crowd picks from public SportyBet codes' }, ...links]
    : links;
  return (
    <div className="stack">
      <nav className="more-list" aria-label="More">
        {rows.map((link) => (
          <Link key={link.to} to={link.to}>
            <strong>{link.title}</strong>
            <span>{link.detail}</span>
          </Link>
        ))}
        {proUiOn() && (
          <Link to="/pro">
            <strong>Betspapa Pro</strong>
            <span>Subscribe in the Android app. No purchase on the website.</span>
          </Link>
        )}
        <a href="https://betspapa.com/privacy/" target="_blank" rel="noopener noreferrer">
          <strong>Privacy policy</strong>
          <span>What alerts send and how to delete it</span>
        </a>
        <a href="https://betspapa.com/data-deletion/" target="_blank" rel="noopener noreferrer">
          <strong>Delete my data</strong>
          <span>What is stored and how to remove it</span>
        </a>
      </nav>
    </div>
  );
}
