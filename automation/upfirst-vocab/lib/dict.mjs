import { DatabaseSync } from 'node:sqlite';

const SUFFIX_RULES = [
  // [suffix, replacement candidates]
  [/ies$/, (w) => [w.slice(0, -3) + 'y']],
  [/ied$/, (w) => [w.slice(0, -3) + 'y']],
  [/ing$/, (w) => {
    const b = w.slice(0, -3);
    const out = [b, b + 'e'];
    if (b.length > 3 && b.at(-1) === b.at(-2)) out.push(b.slice(0, -1));
    return out;
  }],
  [/ed$/, (w) => {
    const b = w.slice(0, -2);
    const out = [b, b + 'e'];
    if (b.length > 3 && b.at(-1) === b.at(-2)) out.push(b.slice(0, -1));
    return out;
  }],
  [/ly$/, (w) => {
    const b = w.slice(0, -2);
    const out = [b, b + 'e'];
    if (b.endsWith('il')) out.push(b + 'e');
    return out;
  }],
  [/ily$/, (w) => [w.slice(0, -3) + 'y']],
  [/est$/, (w) => [w.slice(0, -3), w.slice(0, -2)]],
  [/er$/, (w) => [w.slice(0, -2), w.slice(0, -1)]],
  [/es$/, (w) => [w.slice(0, -2), w.slice(0, -1)]],
  [/s$/, (w) => [w.slice(0, -1)]],
];

const PURE_INFLECTION_RE = /的(?:过去式|过去分词|复数|现在分词|第三人称单数|比较级|最高级)/;

// ECDICT phonetics mix several source conventions, and some characters are
// encoding corruption that renders as garbage on the blog (turbocharge
// showed /'t\\:bәjtʃɑ:dʒ/). Map them back to IPA: \\: is a mangled ɜ:,
// ^ is ɡ, є is e, and әj / aj are әʊ / aʊ (schwa+yod and a+yod never
// occur in English). If anything non-IPA remains, drop the phonetic
// rather than display junk.
const PHONETIC_FIXES = [
  [/\\\\\s*:\s*/g, 'ɜ:'],
  [/\^/g, 'ɡ'],
  [/є/g, 'e'],
  [/ε/g, 'ɛ'],
  [/ˊ/g, "'"],
  [/әj/g, 'әʊ'],
  [/aj/g, 'aʊ'],
];
const PHONETIC_OK_RE = /^[a-zA-Zəәɪæɔʃʌɑŋʒʊɒːɡθɜɛðɚɝɵˈˌ' :.,;()/-]+$/;

export function normalizePhonetic(ph) {
  if (!ph) return ph;
  let out = ph;
  for (const [re, rep] of PHONETIC_FIXES) out = out.replace(re, rep);
  return PHONETIC_OK_RE.test(out) ? out : null;
}

function entryCommonish(e) {
  if (!e) return false;
  if ((e.collins || 0) >= 3) return true;
  if (e.oxford) return true;
  const ranks = [e.bnc || 0, e.frq || 0].filter((x) => x > 0);
  const eff = ranks.length ? Math.min(...ranks) : Infinity;
  return eff !== Infinity && eff < 12000;
}

export class Dict {
  constructor(dbPath) {
    this.db = new DatabaseSync(dbPath, { readOnly: true });
    this.stmtWord = this.db.prepare('SELECT * FROM entries WHERE word = ?');
    this.stmtLemma = this.db.prepare('SELECT lemma FROM lemmas WHERE form = ?');
  }

  get(word) {
    const e = this.stmtWord.get(String(word).toLowerCase()) ?? null;
    if (e) e.phonetic = normalizePhonetic(e.phonetic);
    return e;
  }

  // Returns { base, disp }:
  //   base — the lemma entry that carries level metrics (frequency/tags)
  //   disp — the entry to display: the inflected form itself when ECDICT has a
  //          real gloss for it ("whopping a. 巨大的"), else the base word
  resolve(tokenLower) {
    const t = tokenLower.replace(/[’]/g, "'");
    const direct = this.get(t);
    if (direct) {
      // Only redirect to a lemma when the surface form itself is not a common
      // word — ECDICT sometimes claims odd bases ("always -> alway").
      if (direct.lemma && direct.lemma !== direct.word && !entryCommonish(direct)) {
        const base = this.get(direct.lemma);
        if (base) {
          const pure = PURE_INFLECTION_RE.test(direct.translation || '');
          return { base, disp: pure ? base : direct };
        }
      }
      return { base: direct, disp: direct };
    }
    const lm = this.stmtLemma.get(t)?.lemma;
    if (lm) {
      const e = this.get(lm);
      if (e) return { base: e, disp: e };
    }
    for (const [re, fn] of SUFFIX_RULES) {
      if (!re.test(t)) continue;
      for (const cand of fn(t)) {
        if (cand.length < 2 || cand === t) continue;
        const e = this.get(cand);
        if (e) return { base: e, disp: e };
      }
    }
    return null;
  }
}
