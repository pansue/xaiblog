#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import { Dict } from '../lib/dict.mjs';
import { parseRss } from '../lib/rss.mjs';
import { cleanTranscript, findTranscriptUrl, transcriptToText } from '../lib/transcript.mjs';
import { renderDaily, renderIndex, renderPostHtml } from '../lib/render.mjs';
import { publishPost } from '../lib/publish.mjs';
import { extractPhrases, extractWords, splitSentences, tokenize } from '../lib/vocab.mjs';
import { fetchText, log, todayLocalISO } from '../lib/util.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RSS_URL = 'https://feeds.npr.org/510318/podcast.xml';

const argv = process.argv.slice(2);
const force = argv.includes('--force');
const dateArg = argv.find((a) => a.startsWith('--date='))?.split('=')[1];

const CFG = {
  wordsPerDay: Number(process.env.UFV_WORDS || 20),
  phrasesPerDay: Number(process.env.UFV_PHRASES || 6),
  lookback: Number(process.env.UFV_LOOKBACK || 8),
  retries: Number(process.env.UFV_RETRIES ?? 2),
  retryDelayMs: Number(process.env.UFV_RETRY_DELAY_MS || 60_000),
};

const OUT_DIR = path.join(ROOT, 'output');
const STATE_DIR = path.join(ROOT, 'state');
const TR_DIR = path.join(STATE_DIR, 'transcripts');
const SEEN_PATH = path.join(STATE_DIR, 'seen.json');
const HISTORY_PATH = path.join(STATE_DIR, 'history.json');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// The dictionary ships gzipped in the repo (vendor/dict.sqlite.gz) because the
// raw SQLite file is ~240 MB. Extract it once on first run in a fresh checkout.
async function ensureDict(dictPath) {
  if (fs.existsSync(dictPath)) return;
  const gz = `${dictPath}.gz`;
  if (!fs.existsSync(gz)) throw new Error(`dictionary missing: ${dictPath} (and no ${gz} to extract)`);
  log(`extracting dictionary: ${gz} -> ${dictPath} (first run only)`);
  await pipeline(fs.createReadStream(gz), zlib.createGunzip(), fs.createWriteStream(dictPath));
}

function loadJson(p, fallback) {
  try {
    return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJson(p, v) {
  fs.writeFileSync(p, JSON.stringify(v, null, 2));
}

function pruneSeen(seen, maxAgeDays = 120) {
  const cutoff = todayLocalISO(new Date(Date.now() - maxAgeDays * 86_400_000));
  for (const key of ['words', 'phrases']) {
    const map = seen[key] ?? (seen[key] = {});
    for (const [k, d] of Object.entries(map)) if (d < cutoff) delete map[k];
  }
}

function pruneTranscripts(keep = 30) {
  const files = fs
    .readdirSync(TR_DIR)
    .filter((f) => f.endsWith('.txt'))
    .sort();
  for (const f of files.slice(0, Math.max(0, files.length - keep))) fs.rmSync(path.join(TR_DIR, f));
}

async function fetchEpisode(item, { retries }) {
  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const page = await fetchText(item.link);
      const transcriptUrl = findTranscriptUrl(page);
      if (!transcriptUrl) throw new Error('transcript link not found on episode page');
      const trPage = await fetchText(transcriptUrl);
      const text = cleanTranscript(transcriptToText(trPage));
      const wordCount = text.split(/\s+/).filter(Boolean).length;
      if (wordCount < 600) throw new Error(`transcript too short (${wordCount} words)`);
      return { transcriptUrl, text, wordCount };
    } catch (e) {
      lastErr = e;
      if (attempt < retries) {
        log(`attempt ${attempt + 1} failed for "${item.title.slice(0, 50)}" (${e.message}), retrying...`);
        await sleep(CFG.retryDelayMs);
      }
    }
  }
  throw lastErr;
}

async function main() {
  for (const d of [OUT_DIR, STATE_DIR, TR_DIR]) fs.mkdirSync(d, { recursive: true });

  const today = dateArg || todayLocalISO();
  const outFile = path.join(OUT_DIR, `${today}.html`);
  const history = loadJson(HISTORY_PATH, []);

  log('fetching RSS...');
  const xml = await fetchText(RSS_URL);
  const items = parseRss(xml).sort((a, b) => Date.parse(b.pubDate) - Date.parse(a.pubDate));
  if (!items.length) throw new Error('RSS feed returned no items');

  if (!force && fs.existsSync(outFile)) {
    const entry = history.find((h) => h.date === today);
    if (entry && entry.episodeGuid === items[0].guid) {
      log(`today's page already generated from the latest episode (${outFile}); use --force to regenerate`);
      return;
    }
    if (entry) log("a newer episode is available; regenerating today's page");
  }

  let picked = null;
  for (const [idx, item] of items.slice(0, CFG.lookback).entries()) {
    try {
      const res = await fetchEpisode(item, { retries: idx === 0 ? CFG.retries : 0 });
      picked = { item, ...res };
      break;
    } catch (e) {
      log(`skipping episode "${item.title.slice(0, 60)}": ${e.message}`);
    }
  }
  if (!picked) throw new Error('no episode with a usable transcript found in recent feed');

  // The newest feed item may be unusable (transcript not up yet) and the run
  // falls back to an older episode. If that episode is the one already
  // published for today, there is nothing new to generate.
  if (!force && fs.existsSync(outFile)) {
    const entry = history.find((h) => h.date === today);
    if (entry && entry.episodeGuid === picked.item.guid) {
      log(`today's page already generated from this episode (${outFile}); use --force to regenerate`);
      return;
    }
  }

  log(`episode: ${picked.item.title}`);
  log(`transcript: ${picked.transcriptUrl} (${picked.wordCount} words)`);

  const dictPath = path.join(ROOT, 'vendor', 'dict.sqlite');
  await ensureDict(dictPath);
  const dict = new Dict(dictPath);
  const tokens = tokenize(picked.text);
  const sentences = splitSentences(picked.text);
  const seen = loadJson(SEEN_PATH, { words: {}, phrases: {} });
  if (force) {
    for (const map of [seen.words, seen.phrases]) {
      if (!map) continue;
      for (const [k, d] of Object.entries(map)) if (d === today) delete map[k];
    }
  }

  const words = extractWords({ text: picked.text, tokens, sentences, dict, seen, limit: CFG.wordsPerDay, today });
  const phrases = extractPhrases({ text: picked.text, tokens, sentences, dict, seen, limit: CFG.phrasesPerDay });
  log(`selected ${words.length} words, ${phrases.length} phrases`);

  const pub = new Date(picked.item.pubDate);
  const pad = (n) => String(n).padStart(2, '0');
  const episode = {
    title: picked.item.title.replace(/\s*:\s*NPR\s*$/i, ''),
    url: picked.item.link,
    pubDate: `${pub.getFullYear()}-${pad(pub.getMonth() + 1)}-${pad(pub.getDate())} ${pad(pub.getHours())}:${pad(pub.getMinutes())}`,
  };
  const generatedAt = new Date().toLocaleString('zh-CN', { hour12: false });

  const html = renderDaily({
    date: today,
    episode,
    words,
    phrases,
    wordCount: picked.wordCount,
    generatedAt,
  });
  fs.writeFileSync(outFile, html);
  fs.copyFileSync(outFile, path.join(OUT_DIR, 'latest.html'));

  fs.writeFileSync(path.join(TR_DIR, `${today}.txt`), picked.text);
  pruneTranscripts();

  const entry = {
    date: today,
    file: `${today}.html`,
    episodeTitle: episode.title,
    episodeUrl: episode.url,
    episodeGuid: picked.item.guid,
    words: words.length,
    phrases: phrases.length,
    generatedAt,
  };
  const idx = history.findIndex((h) => h.date === today);
  if (idx >= 0) history[idx] = entry;
  else history.push(entry);
  writeJson(HISTORY_PATH, history);
  fs.writeFileSync(path.join(OUT_DIR, 'index.html'), renderIndex(history));

  for (const w of words) if (!w.isReview) seen.words[w.entry.word] = today;
  for (const p of phrases) if (!p.isReview) seen.phrases[p.phrase] = today;
  pruneSeen(seen);
  writeJson(SEEN_PATH, seen);

  const blogDir = process.env.UFV_BLOG_DIR ?? '/root/xaiblog';
  if (blogDir && fs.existsSync(path.join(blogDir, '.git'))) {
    try {
      const post = renderPostHtml({ date: today, episode, words, phrases, wordCount: picked.wordCount });
      const relPath = path.join('src', 'content', 'blog', `upfirst-vocab-${today}.md`);
      publishPost({ blogDir, relPath, content: post, date: today });
    } catch (e) {
      log(`blog publish failed: ${e.message}`);
    }
  }

  log(`done -> ${outFile}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
