import { decodeEntities } from './util.mjs';

export function findTranscriptUrl(episodeHtml) {
  const m =
    episodeHtml.match(/href="(?:https?:\/\/www\.npr\.org)?(\/transcripts\/[a-z0-9-]+)"/i) ||
    episodeHtml.match(/"(?:https?:\/\/www\.npr\.org)?(\/transcripts\/[a-z0-9-]+)"/i);
  if (!m) return null;
  return 'https://www.npr.org' + m[1].replace(/\/$/, '');
}

// Slice out <div class="transcript storytext" ...>...</div> with balanced-div matching,
// because the transcript can contain nested divs.
function sliceTranscriptDiv(html) {
  const openRe = /<div[^>]*class="[^"]*\btranscript\b[^"]*"[^>]*>/i;
  const om = openRe.exec(html);
  if (!om) return null;
  let i = om.index + om[0].length;
  let depth = 1;
  const tagRe = /<div\b[^>]*>|<\/div>/gi;
  tagRe.lastIndex = i;
  let t;
  while ((t = tagRe.exec(html))) {
    if (t[0][1] === '/') depth--;
    else depth++;
    if (depth === 0) return html.slice(i, t.index);
  }
  return html.slice(i);
}

export function transcriptToText(html) {
  const frag = sliceTranscriptDiv(html);
  if (!frag) return null;
  let s = frag
    .replace(/<(?:br|\/p|\/h\d|\/li|\/blockquote|\/div)\s*\/?>/gi, '\n')
    .replace(/<li[^>]*>/gi, '\n- ')
    .replace(/<[^>]+>/g, '');
  s = decodeEntities(s);
  return s;
}

export function cleanTranscript(raw) {
  if (!raw) return '';
  let t = raw;

  // Strip stage directions like (SOUNDBITE OF MUSIC)
  t = t.replace(/\((?:SOUNDBITE|LAUGHTER|APPLAUSE)[^)]*\)/gi, ' ');

  // Drop boilerplate blocks that NPR appends to transcript pages
  t = t.split(/\n?\s*Copyright ©/i)[0];
  t = t.replace(/\n\s*Sponsor Message\s*\n/gi, '\n');
  t = t.replace(/Accuracy and availability of transcripts[\s\S]*$/i, '');
  t = t.replace(/^\s*Transcript\s*$/im, '');

  // Speaker labels were inline <strong> tags; re-break sentences before them,
  // e.g. "...shutdown.LEILA FADEL, HOST:" -> newline before "LEILA FADEL, HOST:"
  t = t.replace(
    /(?<=[.!?…])(?=\s*[A-Z][A-Z'’.\- ]{1,40},\s*(?:HOST|CO-HOST|HOSTS|BYLINE|NPR\s+[A-Z' ]+):?)/g,
    '\n'
  );

  t = t.replace(/[ \t]+/g, ' ');
  t = t.replace(/\n{3,}/g, '\n\n');

  // Drop NPR promo / pledge-drive sentences that slip into episode transcripts.
  const PROMO_RE =
    /npr\.org|plus\.npr|official rules|giving tuesday|gift of any amount|support for npr|npr sponsor|npr app|up first newsletter|lucky winner|our headquarters/i;
  t = t
    .split(/(?<=[.!?…])\s+/)
    .filter((s) => !PROMO_RE.test(s))
    .join(' ');

  return t.trim();
}
