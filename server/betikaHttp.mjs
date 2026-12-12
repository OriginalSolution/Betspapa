/**
 * Betika share booking.
 *
 * Cloudflare answers curl (and Node fetch) with an HTML 403 "Attention Required" page.
 * requestJson used to treat that as an empty object, so the engine only logged
 * "no real code yet from betika". Node's https client (OpenSSL) is accepted and
 * returns a real share code. If that call is still challenged, the same request
 * is tried once through the VPS WARP SOCKS proxy. Other desks stay on curl.
 */
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import tls from 'node:tls';

export const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124 Safari/537.36';
/** Sheba's warp-proxy. Read-only client use; never start or reconfigure it. */
export const DEFAULT_BETIKA_SOCKS = 'socks5h://127.0.0.1:41080';

let socksUntil = 0;

export function resetBetikaRoute() {
  socksUntil = 0;
}

export function isBetikaShare(urlString) {
  try {
    const url = new URL(urlString);
    return /(^|\.)betika\.com(\.gh)?$/i.test(url.hostname) && url.pathname.includes('/v2/share/');
  } catch {
    return false;
  }
}

export function betikaSocks(env = process.env) {
  const raw = env.BETIKA_SOCKS;
  if (raw === '0' || raw === 'off' || raw === 'false') return '';
  const proxy = raw == null || String(raw).trim() === '' ? DEFAULT_BETIKA_SOCKS : String(raw).trim();
  return /^socks5h?:\/\//i.test(proxy) ? proxy.replace(/^socks5:\/\//i, 'socks5h://') : '';
}

export function parseJsonBody(text) {
  const trimmed = String(text || '').trim();
  if (!trimmed || !/^[{\[]/.test(trimmed)) return null;
  try {
    return JSON.parse(trimmed);
  } catch {
    return null;
  }
}

export function betikaChallenged(result) {
  if (!result || !result.status) return true;
  if (result.status === 403 || result.status === 429 || result.status === 503) return true;
  return !result.json;
}

export function betikaLogLine(method, url, result, via) {
  let path = url;
  try {
    path = new URL(url).pathname;
  } catch {
    /* keep the raw url */
  }
  const code = result?.json && typeof result.json.code === 'string' ? result.json.code : '';
  const text = String(result?.text || '').replace(/\s+/g, ' ').trim().slice(0, 160);
  const status = result?.status || 0;
  const detail = status >= 400 || !result?.json ? text : '';
  return `[betika] ${method} ${path} ${status}${via ? ` via ${via}` : ''}${code ? ` code ${code}` : ''}${detail ? ` ${detail}` : ''}`.trim();
}

function headerMap(headers, body) {
  const out = { Accept: 'application/json', 'User-Agent': UA };
  for (const [key, value] of Object.entries(headers || {})) {
    if (value == null) continue;
    const name = key.toLowerCase();
    if (name === 'origin' || name === 'referer' || name === 'referrer') continue;
    out[key] = value;
  }
  if (body !== undefined && !Object.keys(out).some((key) => key.toLowerCase() === 'content-type')) out['Content-Type'] = 'application/json';
  return out;
}

function httpsText(method, urlString, { body, headers, timeout = 25, socket } = {}) {
  const url = new URL(urlString);
  const payload = body === undefined ? null : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
  const headerList = headerMap(headers, body);
  if (payload) headerList['Content-Length'] = String(payload.length);
  const transport = socket ? http : https;
  return new Promise((resolve) => {
    const req = transport.request({
      hostname: url.hostname,
      port: url.port || 443,
      path: `${url.pathname}${url.search}`,
      method,
      headers: headerList,
      servername: url.hostname,
      timeout: Number(timeout) * 1000,
      createConnection: socket ? () => socket : undefined,
    }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve({ status: res.statusCode || 0, text, json: parseJsonBody(text) });
      });
    });
    const fail = (error) => resolve({ status: 0, text: error instanceof Error ? error.message : 'request failed', json: null });
    req.on('timeout', () => {
      req.destroy();
      fail(new Error('timeout'));
    });
    req.on('error', fail);
    if (payload) req.end(payload);
    else req.end();
  });
}

/** Open a TCP connection through a SOCKS5 proxy (no auth) to host:port. */
export function socksConnect(proxyUrl, host, port, timeoutMs = 8000) {
  const proxy = new URL(proxyUrl);
  return new Promise((resolve, reject) => {
    const socket = net.connect(Number(proxy.port || 1080), proxy.hostname);
    let stage = 'greet';
    let buf = Buffer.alloc(0);
    const fail = (error) => {
      socket.destroy();
      reject(error instanceof Error ? error : new Error(String(error)));
    };
    const timer = setTimeout(() => fail(new Error('socks timeout')), timeoutMs);
    socket.on('error', fail);
    socket.on('connect', () => socket.write(Buffer.from([0x05, 0x01, 0x00])));
    socket.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      if (stage === 'greet') {
        if (buf.length < 2) return;
        if (buf[0] !== 0x05 || buf[1] !== 0x00) return fail(new Error('socks auth refused'));
        stage = 'connect';
        buf = buf.subarray(2);
        const name = Buffer.from(host);
        const dest = Buffer.alloc(2);
        dest.writeUInt16BE(Number(port));
        socket.write(Buffer.concat([Buffer.from([0x05, 0x01, 0x00, 0x03, name.length]), name, dest]));
      }
      if (stage === 'connect') {
        if (buf.length < 5) return;
        if (buf[1] !== 0x00) return fail(new Error(`socks connect failed (${buf[1]})`));
        const atyp = buf[3];
        let need = 4;
        if (atyp === 0x01) need += 4 + 2;
        else if (atyp === 0x03) need += 1 + (buf[4] || 0) + 2;
        else if (atyp === 0x04) need += 16 + 2;
        else return fail(new Error('socks address type'));
        if (buf.length < need) return;
        clearTimeout(timer);
        socket.removeAllListeners('data');
        socket.removeAllListeners('error');
        resolve(socket);
      }
    });
  });
}

async function sendViaSocks(method, urlString, options) {
  const url = new URL(urlString);
  let raw;
  try {
    raw = await socksConnect(options.socks, url.hostname, Number(url.port || 443), Math.min(8000, Number(options.timeout || 25) * 1000));
  } catch (error) {
    return { status: 0, text: error instanceof Error ? error.message : 'socks failed', json: null };
  }
  const secure = tls.connect({ socket: raw, servername: url.hostname });
  return httpsText(method, urlString, { ...options, socket: secure });
}

async function sendDirect(method, url, options) {
  return httpsText(method, url, options);
}

/**
 * One Betika share call. Direct OpenSSL first. A Cloudflare challenge retries
 * through BETIKA_SOCKS (default 127.0.0.1:41080) and keeps using it for 10 minutes.
 */
export async function betikaJson(method, url, options = {}) {
  const send = options.send || (async (via, callOptions) => (via === 'warp' ? sendViaSocks(method, url, callOptions) : sendDirect(method, url, callOptions)));
  const log = options.log || ((line, bad) => (bad ? console.error(line) : console.log(line)));
  const proxy = options.socks === undefined ? betikaSocks(options.env) : options.socks;
  const order = socksUntil > Date.now() && proxy ? ['warp', 'direct'] : ['direct'];
  if (proxy && order[0] === 'direct') order.push('warp');
  let last = { status: 0, text: '', json: null };
  for (const via of order) {
    if (via === 'warp' && !proxy) continue;
    if (via === 'warp' && !betikaChallenged(last)) break;
    const result = await send(via, { ...options, socks: via === 'warp' ? proxy : '' });
    last = result || last;
    log(betikaLogLine(method, url, last, via), betikaChallenged(last));
    if (!betikaChallenged(last)) {
      if (via === 'direct') socksUntil = 0;
      else socksUntil = Date.now() + 10 * 60 * 1000;
      return last.json;
    }
    if (via === 'direct') socksUntil = Date.now() + 10 * 60 * 1000;
  }
  return last.json || {};
}
