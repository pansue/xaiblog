import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { log } from '../lib/util.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const rawPath = process.argv[2] ? path.resolve(process.argv[2]) : path.join(ROOT, 'vendor', 'stardict.db');
const outPath = process.argv[3] ? path.resolve(process.argv[3]) : path.join(ROOT, 'vendor', 'dict.sqlite');

if (!fs.existsSync(rawPath)) {
  console.error(`raw dictionary not found: ${rawPath}`);
  process.exit(1);
}

const CJK = /[\u4e00-\u9fff]/;
const WORD_RE = /^[a-z][a-z' -]{1,40}$/;
const PURE_NAME_RE = /^\[(?:人名|地名|组织|机构|公司|品牌|产品)\]/;

if (fs.existsSync(outPath)) fs.rmSync(outPath);

const raw = new DatabaseSync(rawPath, { readOnly: true });
const out = new DatabaseSync(outPath);
out.exec(`
  CREATE TABLE entries(
    word TEXT PRIMARY KEY,
    lemma TEXT NOT NULL,
    phonetic TEXT,
    translation TEXT NOT NULL,
    tag TEXT,
    collins INTEGER DEFAULT 0,
    oxford INTEGER DEFAULT 0,
    bnc INTEGER DEFAULT 0,
    frq INTEGER DEFAULT 0
  ) WITHOUT ROWID;
  CREATE TABLE lemmas(form TEXT PRIMARY KEY, lemma TEXT NOT NULL) WITHOUT ROWID;
`);

const insEntry = out.prepare(
  'INSERT OR IGNORE INTO entries(word, lemma, phonetic, translation, tag, collins, oxford, bnc, frq) VALUES (?,?,?,?,?,?,?,?,?)'
);
const insLemma = out.prepare('INSERT OR IGNORE INTO lemmas(form, lemma) VALUES (?,?)');

const LEMMA_KEYS = new Set(['p', 'd', 'i', '3', 's', 'r', 't']);

function parseExchange(exchange) {
  const fields = new Map();
  for (const part of String(exchange || '').split('/')) {
    const idx = part.indexOf(':');
    if (idx <= 0) continue;
    fields.set(part.slice(0, idx), part.slice(idx + 1).trim().toLowerCase().replace(/[’]/g, "'"));
  }
  return fields;
}

function inflectionsOf(exchange) {
  const out = new Set();
  for (const [k, v] of parseExchange(exchange)) {
    if (LEMMA_KEYS.has(k) && /^[a-z][a-z'-]{1,40}$/.test(v)) out.add(v);
  }
  return out;
}

// ECDICT is community-maintained and occasionally wrong (e.g. "also" claims
// lemma "conjurer"). Verify every inflection claim against the other side's
// own exchange data before trusting it.
const rawGet = raw.prepare('SELECT word, exchange FROM stardict WHERE word = ?');

let scanned = 0;
let kept = 0;
let committedAt = 0;

out.exec('BEGIN');
const rows = raw
  .prepare('SELECT word, phonetic, translation, tag, collins, oxford, bnc, frq, exchange FROM stardict')
  .iterate();

for (const row of rows) {
  scanned++;
  const word = String(row.word ?? '')
    .trim()
    .toLowerCase()
    .replace(/[’]/g, "'");
  if (!WORD_RE.test(word)) continue;
  const parts = word.split(' ');
  if (parts.length > 4) continue;
  if (parts.length === 1 && word.length < 2) continue;

  const translation = String(row.translation ?? '').trim().slice(0, 600);
  if (!translation || !CJK.test(translation) || PURE_NAME_RE.test(translation)) continue;

  const exchange = String(row.exchange ?? '');
  const fields = parseExchange(exchange);
  let lemma = word;

  // word -> base form ("went" -> "go"), validated against go's own exchange.
  const claimedBase = fields.get('0');
  if (claimedBase && claimedBase !== word && /^[a-z][a-z' -]{0,40}$/.test(claimedBase)) {
    const baseRow = rawGet.get(claimedBase);
    if (baseRow && inflectionsOf(baseRow.exchange).has(word)) {
      lemma = claimedBase;
      insLemma.run(word, claimedBase);
    }
  }

  // inflection -> word ("went" from go's p:went), validated the same way.
  for (const [k, v] of fields) {
    if (!LEMMA_KEYS.has(k) || v === word) continue;
    if (!/^[a-z][a-z'-]{1,40}$/.test(v)) continue;
    const vRow = rawGet.get(v);
    if (vRow) {
      const lv = parseExchange(vRow.exchange).get('0');
      if (lv !== word) continue;
    }
    insLemma.run(v, word);
  }

  insEntry.run(
    word,
    lemma,
    String(row.phonetic ?? '').trim() || null,
    translation,
    String(row.tag ?? '').trim() || null,
    Number(row.collins) || 0,
    Number(row.oxford) || 0,
    Number(row.bnc) || 0,
    Number(row.frq) || 0
  );
  kept++;

  if (kept - committedAt >= 100_000) {
    out.exec('COMMIT');
    out.exec('BEGIN');
    committedAt = kept;
    log(`progress: scanned ${scanned.toLocaleString()}, kept ${kept.toLocaleString()}`);
  }
}
out.exec('COMMIT');

const lemmaRows = out.prepare('SELECT count(*) c FROM lemmas').get().c;
log(`done. scanned ${scanned.toLocaleString()} rows, kept ${kept.toLocaleString()} entries, ${lemmaRows.toLocaleString()} lemma mappings`);
log(`output: ${outPath} (${(fs.statSync(outPath).size / 1024 / 1024).toFixed(1)} MB)`);

for (const w of ['machismo', 'beleaguered', 'shutdown', 'went', 'controversies']) {
  const e = out.prepare('SELECT word, lemma, collins, bnc, frq, substr(translation,1,30) t FROM entries WHERE word = ?').get(w);
  const l = out.prepare('SELECT lemma FROM lemmas WHERE form = ?').get(w);
  log(`check ${w}:`, JSON.stringify(e ?? null), 'lemmaMap:', l?.lemma ?? '-');
}
