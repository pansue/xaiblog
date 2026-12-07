import { execFile } from 'node:child_process';

function curl(url, { timeoutSec = 40, proxy = null } = {}) {
  const args = ['-sS', '-L', '--max-time', String(timeoutSec)];
  if (proxy) args.push('-x', proxy);
  args.push(url);
  return new Promise((resolve, reject) => {
    execFile('curl', args, { maxBuffer: 64 * 1024 * 1024 }, (err, stdout) => {
      if (err) reject(err);
      else resolve(stdout);
    });
  });
}

export async function fetchText(url, { timeoutSec = 40 } = {}) {
  const proxies = [null];
  if (process.env.UFV_FALLBACK_PROXY) proxies.push(process.env.UFV_FALLBACK_PROXY);
  let lastErr = null;
  for (const proxy of proxies) {
    try {
      const body = await curl(url, { timeoutSec, proxy });
      if (body && body.length > 0) return body;
      lastErr = new Error(`empty response from ${url}`);
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr ?? new Error(`fetch failed: ${url}`);
}

export function log(...args) {
  const ts = new Date().toISOString();
  console.log(`[${ts}]`, ...args);
}

export function decodeEntities(s) {
  return s
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&nbsp;/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&apos;|&#39;|&rsquo;|&lsquo;/g, "'")
    .replace(/&ldquo;|&rdquo;/g, '"')
    .replace(/&mdash;/g, '—')
    .replace(/&ndash;/g, '–')
    .replace(/&hellip;/g, '…')
    .replace(/&copy;/g, '©')
    .replace(/&reg;/g, '®')
    .replace(/&trade;/g, '™')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

export function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function todayLocalISO(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

// NPR dates Up First episodes by their US (America/New_York) publication
// date, as shown on https://www.npr.org/podcasts/510318/up-first/ .
// Posts must use that episode date, not the run date: at the 21:30 Shanghai
// run the newest episode's transcript is usually not up yet, so the run
// falls back to the previous day's episode (see HANDOVER.md).
const EPISODE_TZ = 'America/New_York';

function partsInTz(d, timeZone) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(d);
  return Object.fromEntries(parts.map((p) => [p.type, p.value]));
}

export function episodeDateISO(pubDate) {
  const d = new Date(pubDate);
  if (Number.isNaN(d.getTime())) throw new Error(`unparseable episode pubDate: ${pubDate}`);
  const p = partsInTz(d, EPISODE_TZ);
  return `${p.year}-${p.month}-${p.day}`;
}

export function formatEpisodePubDate(pubDate) {
  const d = new Date(pubDate);
  if (Number.isNaN(d.getTime())) throw new Error(`unparseable episode pubDate: ${pubDate}`);
  const p = partsInTz(d, EPISODE_TZ);
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute} ET`;
}
