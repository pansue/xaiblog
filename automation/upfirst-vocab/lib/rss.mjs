import { decodeEntities } from './util.mjs';

function tag(block, name) {
  const m = block.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'i'));
  return m ? decodeEntities(m[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').trim()) : null;
}

export function parseRss(xml) {
  const items = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/gi)].map((m) => {
    const block = m[1];
    return {
      title: tag(block, 'title') ?? '',
      link: tag(block, 'link') ?? '',
      pubDate: tag(block, 'pubDate') ?? '',
      guid: tag(block, 'guid') ?? '',
      durationSec: (() => {
        const d = tag(block, 'itunes:duration');
        if (!d) return null;
        if (/^\d+$/.test(d)) return parseInt(d, 10);
        const parts = d.split(':').map(Number);
        return parts.reduce((acc, v) => acc * 60 + v, 0);
      })(),
    };
  });
  return items.filter((i) => i.link);
}
