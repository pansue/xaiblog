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
import { episodeDateISO, fetchText, formatEpisodePubDate, log, todayLocalISO } from '../lib/util.mjs';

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

  const history = loadJson(HISTORY_PATH, []);

  log('fetching RSS...');
  const xml = await fetchText(RSS_URL);
  const items = parseRss(xml).sort((a, b) => Date.parse(b.pubDate) - Date.parse(a.pubDate));
  if (!items.length) throw new Error('RSS feed returned no items');

  // Pick the newest unpublished episode with a usable transcript. At the
  // 21:30 Shanghai run that is usually the previous US day's episode,
  // because the newest episode's transcript is not up yet. The post is
  // dated by the episode (America/New_York, as on npr.org), never by the
  // run date, so the date stays aligned with the official site however
  // late the transcript lands.
  //
  // Already-published and date-occupied episodes are skipped BEFORE
  // picking, and the scan continues to older episodes. The old logic
  // picked the newest usable episode first and then bailed out if it was
  // already published, so if two transcripts landed before the same run
  // (e.g. Dec 7 and Dec 8 both appearing before the Dec 9 run), the
  // newer one would publish and the older one would be skipped forever,
  // leaving a permanent gap. Continuing the scan lets the next run catch
  // the older episode up. Candidates are bounded to within 3 days of the
  // newest episode so this catch-up never backfills old gaps (Yu's
  // 2026-12-07 call: keep existing URLs, fix future posts only).
  const blogDir = process.env.UFV_BLOG_DIR ?? '/root/xaiblog';
  const candidates = items.slice(0, CFG.lookback);
  const newestDate = episodeDateISO(candidates[0].pubDate);
  const floorDate = new Date(`${newestDate}T00:00:00Z`);
  floorDate.setUTCDate(floorDate.getUTCDate() - 3);
  const floorISO = floorDate.toISOString().slice(0, 10);

  let picked = null;
  let attempted = 0;
  for (const item of candidates) {
    // --date= remains a manual label override for testing only; normal
    // runs always use the episode's NPR date.
    const candDate = dateArg || episodeDateISO(item.pubDate);
    if (!dateArg && candDate < floorISO) {
      log(`skipping episode "${item.title.slice(0, 60)}": NPR date ${candDate} is outside the catch-up window (before ${floorISO}); not backfilling`);
      break;
    }
    const alreadyCand = history.find((h) => h.episodeGuid === item.guid);
    if (alreadyCand && !force) {
      log(`episode already published for ${alreadyCand.date} ("${alreadyCand.episodeTitle}"); checking older episodes for anything unpublished`);
      continue;
    }
    const occupiedCand = history.find((h) => h.date === candDate && h.episodeGuid !== item.guid);
    const candPostPath = path.join(blogDir, 'src', 'content', 'blog', `upfirst-vocab-${candDate}.md`);
    const candOutFile = path.join(OUT_DIR, `${candDate}.html`);
    if (occupiedCand || (!alreadyCand && (fs.existsSync(candPostPath) || fs.existsSync(candOutFile)))) {
      log(
        `episode date ${candDate} already used by a different episode` +
          (occupiedCand ? ` ("${occupiedCand.episodeTitle}")` : '') +
          `; keeping the existing post and skipping "${item.title}"; checking older episodes`
      );
      continue;
    }
    try {
      const res = await fetchEpisode(item, { retries: attempted === 0 ? CFG.retries : 0 });
      attempted++;
      picked = { item, ...res };
      break;
    } catch (e) {
      attempted++;
      log(`skipping episode "${item.title.slice(0, 60)}": ${e.message}`);
    }
  }
  if (!picked) {
    log('nothing new to generate: no unpublished episode with a usable transcript in the catch-up window');
    return;
  }

  const episodeDate = dateArg || episodeDateISO(picked.item.pubDate);
  const outFile = path.join(OUT_DIR, `${episodeDate}.html`);
  const postPath = path.join(blogDir, 'src', 'content', 'blog', `upfirst-vocab-${episodeDate}.md`);

  const already = history.find((h) => h.episodeGuid === picked.item.guid);
  if (already && (!force || already.date !== episodeDate)) {
    log(
      `episode already published for ${already.date} ("${already.episodeTitle}"); nothing new to generate` +
        (force ? ' (--force only regenerates the same episode under its published date)' : '; use --force to regenerate')
    );
    return;
  }

  // Protect existing posts/URLs: posts published before 2026-12-07 were
  // labelled with the run date, one day after their episode. If this
  // episode's date is already taken by a different episode, skip this
  // episode instead of overwriting that post. This is what happens to the
  // 2026-12-06 episode, whose date is held by the 2026-12-05 episode post.
  const occupied = history.find((h) => h.date === episodeDate && h.episodeGuid !== picked.item.guid);
  if (occupied || (!already && (fs.existsSync(postPath) || fs.existsSync(outFile)))) {
    log(
      `episode date ${episodeDate} already used by a different episode` +
        (occupied ? ` ("${occupied.episodeTitle}")` : '') +
        `; keeping the existing post and skipping "${picked.item.title}"`
    );
    return;
  }

  log(`episode: ${picked.item.title} (NPR date ${episodeDate})`);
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
      for (const [k, d] of Object.entries(map)) if (d === episodeDate) delete map[k];
    }
  }

  const words = extractWords({ text: picked.text, tokens, sentences, dict, seen, limit: CFG.wordsPerDay, today: episodeDate });
  const phrases = extractPhrases({ text: picked.text, tokens, sentences, dict, seen, limit: CFG.phrasesPerDay });
  log(`selected ${words.length} words, ${phrases.length} phrases`);

  const episode = {
    title: picked.item.title.replace(/\s*:\s*NPR\s*$/i, ''),
    url: picked.item.link,
    pubDate: formatEpisodePubDate(picked.item.pubDate),
  };
  const generatedAt = new Date().toLocaleString('zh-CN', { hour12: false });

  const html = renderDaily({
    date: episodeDate,
    episode,
    words,
    phrases,
    wordCount: picked.wordCount,
    generatedAt,
  });
  fs.writeFileSync(outFile, html);
  fs.copyFileSync(outFile, path.join(OUT_DIR, 'latest.html'));

  fs.writeFileSync(path.join(TR_DIR, `${episodeDate}.txt`), picked.text);
  pruneTranscripts();

  const entry = {
    date: episodeDate,
    file: `${episodeDate}.html`,
    episodeTitle: episode.title,
    episodeUrl: episode.url,
    episodeGuid: picked.item.guid,
    words: words.length,
    phrases: phrases.length,
    generatedAt,
  };
  const idx = history.findIndex((h) => h.episodeGuid === picked.item.guid);
  if (idx >= 0) history[idx] = entry;
  else history.push(entry);
  writeJson(HISTORY_PATH, history);
  fs.writeFileSync(path.join(OUT_DIR, 'index.html'), renderIndex(history));

  for (const w of words) if (!w.isReview) seen.words[w.entry.word] = episodeDate;
  for (const p of phrases) if (!p.isReview) seen.phrases[p.phrase] = episodeDate;
  pruneSeen(seen);
  writeJson(SEEN_PATH, seen);

  if (blogDir && fs.existsSync(path.join(blogDir, '.git'))) {
    try {
      const post = renderPostHtml({ date: episodeDate, episode, words, phrases, wordCount: picked.wordCount });
      const relPath = path.join('src', 'content', 'blog', `upfirst-vocab-${episodeDate}.md`);
      publishPost({ blogDir, relPath, content: post, date: episodeDate });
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
