/**
 * Read-only App Store Connect app list. Never creates an app, never uploads a build,
 * never submits for review, and never prints the API key or the token.
 *
 * Env (GitHub Actions secrets): ASC_KEY_ID, ASC_ISSUER_ID, ASC_KEY_P8_BASE64
 */
import { pathToFileURL } from 'node:url';
import { es256Jwt, readP8 } from '../server/appleJwt.mjs';

const BUNDLE_ID = 'com.betspapa.scores';

export function summarizeApps(apps) {
  const rows = (Array.isArray(apps) ? apps : []).map((app) => ({
    name: String(app?.name || app?.attributes?.name || ''),
    bundleId: String(app?.bundleId || app?.attributes?.bundleId || ''),
    sku: String(app?.sku || app?.attributes?.sku || ''),
  }));
  const betspapa = rows.find((row) => row.bundleId === BUNDLE_ID || /^betspapa$/i.test(row.name)) || null;
  return { count: rows.length, rows, betspapa };
}

export function formatSummary(summary) {
  const lines = [`apps: ${summary.count}`];
  for (const row of summary.rows) lines.push(`- ${row.name} | ${row.bundleId} | ${row.sku}`);
  lines.push(summary.betspapa ? `betspapa record: yes (${summary.betspapa.bundleId || summary.betspapa.name})` : 'betspapa record: no');
  return lines.join('\n');
}

function tokenFor(env, nowSec = Math.floor(Date.now() / 1000)) {
  const key = readP8(env.ASC_KEY_P8_BASE64);
  const keyId = String(env.ASC_KEY_ID || '').trim();
  const issuer = String(env.ASC_ISSUER_ID || '').trim();
  if (!key || !keyId || !issuer) return null;
  return es256Jwt(key, { kid: keyId, typ: 'JWT' }, {
    iss: issuer,
    iat: nowSec,
    exp: nowSec + 19 * 60,
    aud: 'appstoreconnect-v1',
  });
}

async function listApps(fetchImpl, bearer) {
  const apps = [];
  let url = 'https://api.appstoreconnect.apple.com/v1/apps?limit=200';
  for (let page = 0; url && page < 10; page += 1) {
    const response = await fetchImpl(url, { headers: { Authorization: `Bearer ${bearer}`, Accept: 'application/json' } });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      const err = Array.isArray(body.errors) ? body.errors[0] : null;
      const code = err?.code || '';
      const title = err?.title || '';
      throw new Error(`App Store Connect list failed: HTTP ${response.status} ${code} ${title}`.trim());
    }
    if (Array.isArray(body.data)) apps.push(...body.data);
    url = body.links?.next || '';
  }
  return apps;
}

export async function main(env = process.env, fetchImpl = fetch) {
  const missing = ['ASC_KEY_ID', 'ASC_ISSUER_ID', 'ASC_KEY_P8_BASE64'].filter((name) => !String(env[name] || '').trim());
  if (missing.length) {
    console.error(`Missing ${missing.join(', ')}; App Store Connect was not queried.`);
    return 2;
  }
  const bearer = tokenFor(env);
  if (!bearer) {
    console.error('The App Store Connect key could not be read. App Store Connect was not queried.');
    return 2;
  }
  const summary = summarizeApps(await listApps(fetchImpl, bearer));
  console.log(formatSummary(summary));
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then((code) => process.exit(code)).catch((error) => {
    console.error(error instanceof Error ? error.message : 'App Store Connect list failed.');
    process.exit(1);
  });
}
