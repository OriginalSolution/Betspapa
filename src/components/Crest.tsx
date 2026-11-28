import { useEffect, useState, type CSSProperties } from 'react';
import type { Team } from '../types';
import { catalogCrest, loadCrestCatalog } from '../lib/crestCatalog';
import { resolveMissingCrest } from '../lib/crestLive';
import { cx } from '../lib/format';

const FILLER = new Set(['fc', 'sc', 'afc', 'cf', 'ac', 'cd', 'sk', 'fk', 'if', 'bk', 'club', 'de', 'la', 'el', 'al', 'the', 'u17', 'u19', 'u20', 'u21', 'u23', 'ii', 'b', 'nk', 'hnk', 'sv', 'vfb', 'vfl', 'tsv', 'fsv', 'ssc', 'us', 'as', 'rc', 'ud', 'sd', 'ca', 'ec', 'fbc', 'kv', 'krc']);

/** Up to two letters for a side with no badge anywhere: "Orlando Pirates FC" is OP. */
export function teamInitials(name: string): string {
  const words = (name || '').replace(/[^\p{L}\p{N}\s-]/gu, ' ').split(/[\s-]+/).filter(Boolean);
  const kept = words.filter((word) => !FILLER.has(word.toLowerCase()));
  const pick = (kept.length ? kept : words).slice(0, 2);
  return pick.map((word) => word[0]).join('').toUpperCase() || '?';
}

/** A steady dark tint per club, so the stand-in reads as that side until the badge lands. */
export function crestTint(name: string): string {
  let hash = 0;
  for (const char of name || '?') hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return `hsl(${hash % 360} 32% 26%)`;
}

/** A phone WebView can drop the first fetch. Two retries, then the stand-in stays. */
const CREST_RETRIES = 2;

export function crestSrc(url: string, attempt: number): string {
  if (!url || attempt <= 0) return url;
  const join = url.includes('?') ? '&' : '?';
  return `${url}${join}try=${attempt}`;
}

/** Badges already drawn this session. A tab switch or a re-render shows them at once, with no stand-in flash. */
const shown = new Set<string>();

export function crestShown(url: string): boolean {
  return shown.has(url);
}

/**
 * A club badge. The initials stand-in paints in the first frame, tinted per
 * club, and the real badge fades in over it once it has loaded. No grey shield.
 * Badges are our own long-cached copies, so a crest seen once shows instantly.
 */
export function Crest({
  team,
  size = 22,
  followed = false,
}: {
  team: Team;
  size?: number;
  followed?: boolean;
  /** Kept for callers. A missing badge always shows the club's initials. */
  fallback?: 'shield' | 'initials';
}) {
  const [url, setUrl] = useState(team.crest || '');
  const [attempt, setAttempt] = useState(0);
  const [broken, setBroken] = useState(false);
  const [ready, setReady] = useState(() => Boolean(team.crest && shown.has(team.crest)));
  useEffect(() => {
    setBroken(false);
    setAttempt(0);
    if (team.crest) {
      setUrl(team.crest);
      setReady(shown.has(team.crest));
      return;
    }
    setUrl('');
    setReady(false);
    let stop = false;
    void resolveMissingCrest(team.name).then((found) => {
      if (!stop && found) {
        setUrl(found);
        setReady(shown.has(found));
      }
    });
    return () => {
      stop = true;
    };
  }, [team.crest, team.name]);
  const real = Boolean(url) && !broken;
  const style: CSSProperties & Record<'--crest-tint' | '--crest-size', string> = {
    width: size,
    height: size,
    '--crest-size': `${size}px`,
    '--crest-tint': crestTint(team.name),
  };
  return (
    <span
      className={cx('crest', 'crest-box', ready && real ? 'is-real' : 'is-wait', followed && 'team-on')}
      style={style}
      data-crest={ready && real ? 'real' : real ? 'wait' : 'none'}
      aria-hidden="true"
    >
      {/* A tiny badge holds one letter so large text cannot push two out of the circle. */}
      {!(ready && real) && <span className="crest-letters">{size < 26 ? teamInitials(team.name).slice(0, 1) : teamInitials(team.name)}</span>}
      {real && (
        <img
          src={crestSrc(url, attempt)}
          alt=""
          width={size}
          height={size}
          decoding="async"
          loading="lazy"
          referrerPolicy="no-referrer"
          onLoad={(event) => {
            if (!event.currentTarget.naturalWidth) return;
            shown.add(url);
            setReady(true);
          }}
          onError={() => {
            if (attempt < CREST_RETRIES) {
              setAttempt((current) => current + 1);
              return;
            }
            void loadCrestCatalog().then((catalog) => {
              const found = catalogCrest(catalog, team);
              if (found && found !== url) {
                setAttempt(0);
                setBroken(false);
                setUrl(found);
                return;
              }
              setBroken(true);
            });
          }}
        />
      )}
    </span>
  );
}
