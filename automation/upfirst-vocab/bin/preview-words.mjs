import fs from 'node:fs';
import path from 'node:path';
import { Dict } from '../lib/dict.mjs';
import { cleanTranscript } from '../lib/transcript.mjs';
import { extractPhrases, extractWords, splitSentences, tokenize } from '../lib/vocab.mjs';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const file = process.argv[2];
const top = Number(process.argv[3] || 60);
if (!file) {
  console.error('usage: node bin/preview-words.mjs <transcript.txt> [top]');
  process.exit(1);
}

const text = cleanTranscript(fs.readFileSync(path.resolve(file), 'utf8'));
const dict = new Dict(path.join(ROOT, 'vendor', 'dict.sqlite'));
const tokens = tokenize(text);
const sentences = splitSentences(text);
console.log(`tokens=${tokens.length} sentences=${sentences.length}`);

const words = extractWords({ text, tokens, sentences, dict, seen: {}, limit: top });
console.log(`\n=== WORDS (${words.length}) ===`);
for (const [i, w] of words.entries()) {
  const e = w.base;
  console.log(
    `${String(i + 1).padStart(2)}. ${w.entry.word}${w.entry.word !== e.word ? ` (← ${e.word})` : ''} | ${w.level} | col=${e.collins} | bnc=${e.bnc} frq=${e.frq} | tag=${e.tag ?? '-'} | n=${w.count} | sc=${w.score.toFixed(1)} | ${String(w.entry.translation).replace(/\n/g, ' / ').slice(0, 46)}`
  );
  console.log(`    ex: ${w.sentence.slice(0, 130)}`);
}

const phrases = extractPhrases({ text, tokens, sentences, dict, seen: {}, limit: 30 });
console.log(`\n=== PHRASES (${phrases.length}) ===`);
for (const p of phrases) {
  console.log(`${p.phrase} | sc=${p.score.toFixed(1)} | ${String(p.entry.translation).replace(/\n/g, ' / ').slice(0, 50)}`);
  console.log(`    ex: ${p.sentence.slice(0, 120)}`);
}
