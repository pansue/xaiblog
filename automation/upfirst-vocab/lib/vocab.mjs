import { PHRASE_BLACKLIST } from './phrase-blacklist.mjs';
import { escapeHtml } from './util.mjs';

const STOPWORDS = new Set(
  `a an the this that these those his her its their our your my he she it they we you i who whom which what
  when where why how not no so if then than too very can could will would shall should may might must have has
  had do does did is are was were be been being and or but for nor on at by with from as into over after before
  about up down out off just also now one two three all any some more most other each every such only own same
  get got go went gone say said says make made take took taken come came coming give gave given know knew known
  think thought look looked want wanted use used find found tell told ask asked seem seemed feel felt try tried
  leave left call called put keep kept let begin began run ran show showed hear heard play played move moved
  live lived believe believed hold held bring brought happen happened write wrote sit sat stand stood lose lost
  pay paid meet met include included continue continued set learn learned change changed lead led understand
  watch watched follow followed stop stopped create created speak spoke spend spent grow grew open opened walk
  walked win won offer offered remember remembered love loved consider appeared buy bought wait waited serve died
  send sent expect build built stay stayed fall fell cut reach reached kill remained`
    .split(/\s+/)
    .filter(Boolean)
);

// Function words only — light verbs stay contentful so idioms like
// "call into question" still count as phrase material.
const PHRASE_STOP = new Set(
  `a an the of to in on at by for with from into over after before up down out off and or but nor so as if than
  that this these those is are was were be been being it its he she they we you i his her their our your not no
  do does did have has had can could will would shall should may might just now then very too also more most some
  any all one such own same other`
    .split(/\s+/)
    .filter(Boolean)
);

const EXAM_TAGS = new Set(['zk', 'gk', 'cet4', 'cet6', 'ky', 'ielts', 'toefl']);
const CJK = /[\u4e00-\u9fff]/;
const JUNK_GLOSS_RE = /^(?:\[(?:网络|计|医|化|机|电|物|数|动|植)\]|abbr\.)/i;
const INFLECTION_GLOSS_RE = /的(?:过去式|过去分词|复数|现在分词|第三人称单数|比较级|最高级)/;
const PREPS = new Set(
  `in on at by for with from of into onto over under about against through across upon off out up down
  away back apart along around behind beyond within without toward towards despite per via`
    .split(/\s+/)
    .filter(Boolean)
);
// Second slot of an idiomatic two-word phrase: phrasal-verb particles.
const PARTICLES = new Set(
  `away back up down out off over through along around about across by in on to with from into upon beyond`
    .split(/\s+/)
    .filter(Boolean)
);
// Phrases starting with these are usually dangling grammar, not idioms.
const BAD_FIRST = new Set(
  `to be been being do does did have has had is are was were it its he she they we you i his her their our
  your my this that these those not no so if then than too very just also more most some any all one two
  three such own same other and or but of will would can could should may might must`
    .split(/\s+/)
    .filter(Boolean)
);
const VERB_GLOSS_RE = /(?:^|[\/\s,;])(?:vt|vi|v)\./i;
const ONOMATOPOEIA_RE = /咯吱|拟声|啪嗒|哗啦|沙沙|嘎吱|嗡嗡|砰砰|噼啪/;

function rankEff(e) {
  const ranks = [e.bnc || 0, e.frq || 0].filter((x) => x > 0);
  return ranks.length ? Math.min(...ranks) : 0;
}

function hyphenPartsAllCommon(word, dict) {
  const AFFIX = new Set([
    'anti', 'non', 'pre', 'post', 'pro', 'co', 're', 'un', 'multi', 'semi',
    'micro', 'macro', 'mega', 'ultra', 'hyper', 'auto', 'self', 'cross',
    'inter', 'intra', 'well', 'ill', 'long', 'short', 'high', 'low', 'new',
    'old', 'half', 'full', 'mid', 'over', 'under', 'in', 'on', 'off',
  ]);
  const parts = word.split('-').filter(Boolean);
  if (parts.length < 2) return false;
  return parts.every((p) => {
    if (AFFIX.has(p)) return true;
    const e = dict.get(p);
    if (!e) return false;
    const eff = rankEff(e);
    return (e.collins || 0) >= 3 || e.oxford || (eff > 0 && eff < 12000);
  });
}

const TOKEN_RE = /[A-Za-z][A-Za-z'’\-]*/g;
const ABBREV_RE =
  /\b(Mr|Mrs|Ms|Dr|Sen|Rep|Gov|Gen|Lt|Col|Sgt|St|Jr|Sr|No|vs|etc|Inc|Corp|Co|U\.S|U\.K|a\.m|p\.m)\./gi;

function tagSetOf(entry) {
  return new Set(String(entry.tag || '').toLowerCase().split(/[\s,]+/).filter(Boolean));
}

function effectiveRank(entry) {
  const ranks = [entry.bnc || 0, entry.frq || 0].filter((x) => x > 0);
  return ranks.length ? Math.min(...ranks) : 0;
}

export function splitSentences(text) {
  const out = [];
  for (const pm of text.matchAll(/[^\n]+/g)) {
    const para = pm[0];
    const base = pm.index;
    const masked = para.replace(ABBREV_RE, (m) => m.replace(/\./g, '\u0001'));
    const re = /[^.!?…]+[.!?…]+["'”’)\]]*|[^.!?…]+$/g;
    for (const m of masked.matchAll(re)) {
      const raw = para.slice(m.index, m.index + m[0].length);
      const trimmed = raw.trim();
      if (trimmed.length < 8) continue;
      const lead = raw.length - raw.trimStart().length;
      out.push({ start: base + m.index + lead, end: base + m.index + raw.trimEnd().length, text: trimmed });
    }
  }
  return out;
}

export function tokenize(text) {
  const tokens = [];
  for (const m of text.matchAll(TOKEN_RE)) {
    const form = m[0];
    tokens.push({
      form,
      lower: form.toLowerCase().replace(/[’]/g, "'"),
      start: m.index,
      end: m.index + form.length,
      cap: /^[A-Z]/.test(form),
    });
  }
  return tokens;
}

export function usableTranslation(translation) {
  const first = String(translation).split('\n').map((s) => s.trim()).filter(Boolean)[0] || '';
  if (!first) return false;
  if (JUNK_GLOSS_RE.test(first)) return false;
  if (INFLECTION_GLOSS_RE.test(first)) return false;
  if (ONOMATOPOEIA_RE.test(first)) return false;
  if (/等于|亦作|变体|古语|废语/.test(first)) return false;
  return true;
}

export function isAdvancedEntry(entry) {
  const w = entry.word;
  if (!w || w.length < 4 || w.length > 20 || w.includes(' ')) return false;
  const tags = tagSetOf(entry);
  for (const t of tags) if (EXAM_TAGS.has(t)) return false;
  if (entry.oxford) return false;
  const collins = entry.collins || 0;
  // Collins >=2 stars means the ~top-8k frequency band: solidly familiar at
  // IELTS 7.0. Strict mode keeps only C1+/C2 territory.
  if (collins >= 2) return false;
  const eff = effectiveRank(entry);
  if (eff > 0 && eff < 15000) return false;
  if (eff === 0 && !tags.has('gre')) return false; // unranked: only trust with GRE evidence
  return true;
}

// "spender"/"setter" are transparent derivatives of common verbs — too easy.
function isTransparentAgentNoun(word, dict) {
  const m = word.match(/^([a-z]{3,}?)(?:er|or)s?$/);
  if (!m) return false;
  const stems = [m[1]];
  if (m[1].length > 3 && m[1].at(-1) === m[1].at(-2)) stems.push(m[1].slice(0, -1));
  for (const stem of stems) {
    const e = dict.get(stem);
    if (!e) continue;
    const eff = rankEff(e);
    if ((e.collins || 0) >= 3 || e.oxford || (eff > 0 && eff < 9000)) return true;
  }
  return false;
}

// "kingmaker"/"standalone"/"lawmaker" decompose into two common words — the
// meaning is guessable, so they don't stretch an advanced learner.
function isTransparentCompound(word, dict) {
  if (word.length < 7 || !/^[a-z]+$/.test(word)) return false;
  const common = (e) => (e.collins || 0) >= 3 || e.oxford || (rankEff(e) > 0 && rankEff(e) < 10000);
  for (let i = 3; i <= word.length - 3; i++) {
    const a = dict.get(word.slice(0, i));
    if (!a || !common(a)) continue;
    const b = dict.get(word.slice(i));
    if (b && common(b)) return true;
  }
  return false;
}

function scoreEntry(entry, count) {
  const tags = tagSetOf(entry);
  const collins = entry.collins || 0;
  const eff = effectiveRank(entry);
  let s = 0;
  if (tags.has('gre')) s += 6;
  if (collins === 0) s += 8;
  else if (collins === 1) s += 4;
  if (eff === 0) s += 12;
  else if (eff >= 30000) s += 18;
  else if (eff >= 25000) s += 15;
  else if (eff >= 20000) s += 11;
  else s += 6;
  if (entry.word === entry.lemma) s += 2;
  s += Math.min(3, (count - 1) * 0.8);
  if (entry.word.length >= 8) s += 1;
  return s;
}

// Keep one representative per word family (invulnerable / invulnerability).
function stemKey(w) {
  let x = w;
  for (let i = 0; i < 3; i++) {
    const y = x.replace(/(?:ity|ness|ments?|ances?|ences?|ables?|ibles?|ically|ical|ally|al|ic|ive|ly|s)$/, '');
    if (y === x || y.length < 5) break;
    x = y;
  }
  return x;
}

function sameFamily(a, b) {
  if (a === b) return true;
  const [s, l] = a.length <= b.length ? [a, b] : [b, a];
  return s.length >= 6 && l.startsWith(s);
}

export function levelLabel(entry) {
  if (tagSetOf(entry).has('gre')) return 'GRE';
  const eff = effectiveRank(entry);
  if (eff === 0 || eff >= 18000) return 'C2';
  return 'C1+';
}

function clipAround(text, pos, before = 130, after = 170) {
  if (text.length <= before + after + 40) return text;
  let start = Math.max(0, pos - before);
  let end = Math.min(text.length, pos + after);
  if (start > 0) {
    const sp = text.indexOf(' ', start);
    if (sp !== -1 && sp < start + 30) start = sp + 1;
  }
  if (end < text.length) {
    const sp = text.lastIndexOf(' ', end);
    if (sp !== -1 && sp > end - 30) end = sp;
  }
  return `${start > 0 ? '…' : ''}${text.slice(start, end).trim()}${end < text.length ? '…' : ''}`;
}

function pickSentence(sentences, occurrenceStarts) {
  let best = null;
  for (const s of sentences) {
    if (!occurrenceStarts.some((p) => p >= s.start && p < s.end)) continue;
    const len = s.text.length;
    if (len < 30) continue;
    const score = -Math.abs(len - 150);
    if (!best || score > best.score) best = { score, sentence: s };
  }
  if (!best) return null;
  const s = best.sentence;
  const pos = occurrenceStarts.find((p) => p >= s.start && p < s.end) - s.start;
  return clipAround(s.text, pos);
}

function escapeReg(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function highlight(text, patterns) {
  if (!patterns.length) return escapeHtml(text);
  const re = new RegExp(`\\b(?:${patterns.map(escapeReg).join('|')})\\b`, 'gi');
  return escapeHtml(text).replace(re, (m) => `<strong class="hl">${m}</strong>`);
}

export function highlightMarkdown(text, patterns) {
  if (!patterns.length) return text;
  const re = new RegExp(`\\b(?:${patterns.map(escapeReg).join('|')})\\b`, 'gi');
  return text.replace(re, (m) => `**${m}**`);
}

export function extractWords({ text, tokens, sentences, dict, seen, limit, today }) {
  const lowerStats = new Map();
  for (const t of tokens) {
    if (t.lower.length < 4 || t.lower.length > 20) continue;
    if (t.lower.includes("'")) continue;
    let st = lowerStats.get(t.lower);
    if (!st) {
      st = { count: 0, hasLower: false, forms: new Set(), starts: [] };
      lowerStats.set(t.lower, st);
    }
    st.count += 1;
    st.forms.add(t.lower);
    st.starts.push(t.start);
    if (!t.cap) st.hasLower = true;
  }

  const byLemma = new Map();
  for (const [lower, st] of lowerStats) {
    if (!st.hasLower) continue; // never lowercase -> proper noun
    const r = dict.resolve(lower);
    if (!r) continue;
    const agg = byLemma.get(r.base.word) ?? { base: r.base, disp: r.disp, count: 0, forms: new Set(), starts: [] };
    agg.count += st.count;
    for (const f of st.forms) agg.forms.add(f);
    agg.starts.push(...st.starts);
    byLemma.set(r.base.word, agg);
  }

  const candidates = [];
  for (const agg of byLemma.values()) {
    if (!isAdvancedEntry(agg.base)) continue;
    if (isTransparentAgentNoun(agg.base.word, dict)) continue;
    if (isTransparentCompound(agg.base.word, dict)) continue;
    if (agg.base.word.includes('-') && hyphenPartsAllCommon(agg.base.word, dict)) continue;
    const disp = usableTranslation(agg.disp.translation) ? agg.disp : agg.base;
    if (!disp.translation || !CJK.test(disp.translation)) continue;
    if (!usableTranslation(disp.translation)) continue;
    agg.starts.sort((a, b) => a - b);
    const sentence = pickSentence(sentences, agg.starts);
    if (!sentence) continue;
    const score = scoreEntry(agg.base, agg.count);
    const level = levelLabel(agg.base);
    candidates.push({ ...agg, entry: disp, sentence, score, level });
  }

  candidates.sort((a, b) => b.score - a.score || a.entry.word.localeCompare(b.entry.word));

  // Word families already used today (from seen.json): a second run the same
  // day must not pick a sibling of a word selected earlier that day
  // (e.g. "invulnerable" after "invulnerability"). Only today's entries
  // count — a family member on a later day is a genuinely different word.
  const seenTodayFams = new Set(
    Object.entries(seen.words ?? {})
      .filter(([, d]) => d === today)
      .map(([w]) => stemKey(w))
  );
  const clashesWithPicked = (fam) => picked.some((p) => sameFamily(stemKey(p.entry.word), fam));

  const picked = [];
  const reused = [];
  for (const c of candidates) {
    if (picked.length >= limit) break;
    const fam = stemKey(c.entry.word);
    if (clashesWithPicked(fam)) continue;
    if (seen.words?.[c.entry.word]) {
      reused.push(c);
      continue;
    }
    if ([...seenTodayFams].some((f) => sameFamily(f, fam))) continue;
    picked.push(c);
  }
  for (const c of reused) {
    if (picked.length >= limit) break;
    if (clashesWithPicked(stemKey(c.entry.word))) continue;
    picked.push({ ...c, isReview: true });
  }
  return picked;
}

export function extractPhrases({ text, tokens, sentences, dict, seen, limit }) {
  const capOnly = new Set();
  {
    const stats = new Map();
    for (const t of tokens) {
      if (!t.lower) continue;
      const s = stats.get(t.lower) ?? { hasLower: false };
      if (!t.cap) s.hasLower = true;
      stats.set(t.lower, s);
    }
    for (const [lower, s] of stats) if (!s.hasLower) capOnly.add(lower);
  }

  const bySpan = [];
  const tokenSet = new Map(tokens.map((t) => [`${t.start}`, t]));
  const firstTokAt = tokens.map((t) => t);
  let ti = 0;
  for (const s of sentences) {
    while (ti < firstTokAt.length && firstTokAt[ti].start < s.start) ti++;
    const local = [];
    for (let j = ti; j < firstTokAt.length && firstTokAt[j].end <= s.end; j++) local.push(firstTokAt[j]);
    for (let i = 0; i < local.length; i++) {
      for (let n = 4; n >= 2; n--) {
        const win = local.slice(i, i + n);
        if (win.length < n) continue;
        let adjacent = true;
        for (let k = 0; k + 1 < win.length; k++) {
          if (win[k].end + 1 !== win[k + 1].start || text[win[k].end] !== ' ') {
            adjacent = false;
            break;
          }
        }
        if (!adjacent) continue;
        const phrase = win.map((t) => t.lower).join(' ');
        if (phrase.length < 6 || phrase.length > 32) continue;
        if (phrase.includes("'")) continue;
        if (PHRASE_BLACKLIST.has(phrase)) continue;
        if (win.some((t) => capOnly.has(t.lower))) continue;
        if (!win.some((t) => PREPS.has(t.lower))) continue; // keep idioms/phrasal verbs, drop bare noun compounds
        if (win[0].lower.endsWith('ing')) continue; // surface gerunds add no lesson value
        if (n === 2) {
          if (!PARTICLES.has(win[1].lower)) continue;
          if (/(?:ed|s)$/.test(win[0].lower)) continue; // surface inflections add no lesson value
          const head = dict.get(win[0].lower);
          if (!head || !VERB_GLOSS_RE.test(head.translation || '')) continue; // require verb + particle
        } else if (BAD_FIRST.has(win[0].lower)) {
          continue;
        }
        const content = win.filter((t) => !PHRASE_STOP.has(t.lower)).length;
        if (content === 0) continue;
        const entry = dict.get(phrase);
        if (!entry || !entry.translation || !CJK.test(entry.translation)) continue;
        if (!usableTranslation(entry.translation)) continue;
        const score = n * 2 + content * 7 + phrase.length * 0.05;
        bySpan.push({ phrase, entry, sentence: s.text, start: win[0].start, end: win[n - 1].end, score });
      }
    }
  }

  bySpan.sort((a, b) => b.score - a.score || b.end - b.start - (a.end - a.start));
  const chosen = [];
  const chosenPhrases = new Set();
  const seenPhrase = new Set();
  const reusedPhrases = [];
  for (const c of bySpan) {
    if (chosen.length >= limit) break;
    if (chosen.some((x) => c.start < x.end && c.end > x.start)) continue;
    if (seenPhrase.has(c.phrase)) continue;
    seenPhrase.add(c.phrase);
    if (seen.phrases?.[c.phrase]) {
      reusedPhrases.push(c);
      continue;
    }
    chosen.push(c);
  }
  for (const c of reusedPhrases) {
    if (chosen.length >= limit) break;
    if (chosen.some((x) => c.phrase === x.phrase)) continue;
    chosen.push({ ...c, isReview: true });
  }
  return chosen.sort((a, b) => b.score - a.score);
}
