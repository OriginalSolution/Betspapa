/** Server-side bookmaker client. Curl sends no browser Origin, same as the Android native client. */
import { spawn } from 'node:child_process';
import { betikaJson, isBetikaShare } from './betikaHttp.mjs';
import { curlFeedGate, reportCurl, socksFor } from './sportyProxy.mjs';

export const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124 Safari/537.36';

export async function requestJson(method, url, { body, headers = {}, timeout = 25 } = {}) {
  if (isBetikaShare(url)) return betikaJson(method, url, { body, headers, timeout });
  const gated = await curlFeedGate(method, url);
  if (gated) return gated;
  const headerList = { Accept: 'application/json', ...headers };
  if (body !== undefined) headerList['Content-Type'] = 'application/json';
  const args = ['-sS', '-m', String(timeout), '-A', UA, '-X', method];
  for (const [key, value] of Object.entries(headerList)) {
    if (value != null && key.toLowerCase() !== 'origin' && key.toLowerCase() !== 'referer' && key.toLowerCase() !== 'referrer') {
      args.push('-H', `${key}: ${value}`);
    }
  }
  const socks = socksFor(url);
  if (socks) args.push('-x', socks.replace(/^socks5:\/\//i, 'socks5h://'));
  args.push(url);
  if (body !== undefined) args.push('-d', JSON.stringify(body));
  return new Promise((resolve) => {
    const done0 = resolve;
    resolve = (value) => { reportCurl(method, url, value); done0(value); };
    const child = spawn('curl', args, { stdio: ['ignore', 'pipe', 'pipe'] });
    const chunks = [];
    let done = false;
    child.stdout.on('data', (buf) => {
      chunks.push(buf);
    });
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(killTimer);
      const text = Buffer.concat(chunks).toString('utf8').trim();
      chunks.length = 0;
      if (!text || !/^[{\[]/.test(text)) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(text));
      } catch {
        resolve({});
      }
    };
    const killTimer = setTimeout(() => {
      child.kill('SIGKILL');
      finish();
    }, (Number(timeout) + 2) * 1000);
    child.on('close', finish);
    child.on('error', finish);
  });
}
