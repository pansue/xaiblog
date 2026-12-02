import { escapeHtml } from './util.mjs';
import { highlight } from './vocab.mjs';

const CSS = `
:root{
  --bg:#f4efe6; --card:#fffdf8; --ink:#23262b; --muted:#8a8275;
  --accent:#b3362b; --line:#e4dccc; --badge-bg:#f1eadb; --badge-ink:#6b6252;
}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{
  margin:0; background:var(--bg); color:var(--ink);
  font-family:-apple-system,BlinkMacSystemFont,"SF Pro Text","PingFang SC","Hiragino Sans GB","Microsoft YaHei",sans-serif;
  line-height:1.6;
}
.wrap{max-width:1080px;margin:0 auto;padding:28px 20px 64px}
.hero{padding:18px 4px 22px;border-bottom:2px solid var(--ink)}
.kicker{font-size:12px;letter-spacing:.22em;text-transform:uppercase;color:var(--accent);font-weight:600}
.hero h1{font-family:"Iowan Old Style",Georgia,"Times New Roman",serif;font-size:clamp(30px,5vw,44px);margin:10px 0 6px;font-weight:700;letter-spacing:.01em}
.hero .episode{margin:0;color:var(--muted);font-size:14.5px}
.hero .episode a{color:var(--ink);text-decoration:none;border-bottom:1px solid var(--line)}
.hero .episode a:hover{border-bottom-color:var(--accent);color:var(--accent)}
.hero .meta{margin:8px 0 0;font-size:13px;color:var(--muted)}
h2.section{font-family:"Iowan Old Style",Georgia,serif;font-size:24px;margin:38px 0 4px;font-weight:700}
h2.section .count{font-size:14px;color:var(--accent);font-weight:600;margin-left:8px;font-family:inherit}
.section-sub{color:var(--muted);font-size:13px;margin:0 0 16px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(330px,1fr));gap:16px}
.card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:18px 18px 16px;box-shadow:0 1px 0 rgba(35,38,43,.04)}
.card-head{display:flex;align-items:baseline;gap:10px;flex-wrap:wrap}
.idx{font-size:12px;color:var(--muted);font-variant-numeric:tabular-nums;border:1px solid var(--line);border-radius:999px;padding:1px 8px}
.word{font-family:"Iowan Old Style",Georgia,"Times New Roman",serif;font-size:24px;font-weight:700;margin:0;line-height:1.25;word-break:break-word}
.ipa{color:var(--muted);font-size:13.5px;font-family:Georgia,serif}
.badges{margin:8px 0 10px;display:flex;gap:6px;flex-wrap:wrap}
.badge{font-size:11px;letter-spacing:.06em;background:var(--badge-bg);color:var(--badge-ink);border-radius:999px;padding:2px 9px;font-weight:600}
.badge.level{background:#f7e3df;color:var(--accent)}
.defs{margin:0 0 12px}
.defs p{margin:2px 0;font-size:14.5px}
.defs .pos{color:var(--accent);font-weight:600;font-style:italic;margin-right:2px}
.ex{margin:0;padding-top:10px;border-top:1px dashed var(--line);font-family:"Iowan Old Style",Georgia,serif;font-size:15px;line-height:1.7;color:#3a3e45}
.ex .hl{color:var(--accent);font-weight:700;font-style:normal}
.list{display:flex;flex-direction:column;gap:12px}
.pcard{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:16px 18px}
.pcard .head{display:flex;align-items:baseline;gap:10px;flex-wrap:wrap}
.phrase{font-family:"Iowan Old Style",Georgia,serif;font-size:19px;font-weight:700;margin:0}
.pcard .defs p{font-size:14px}
.pcard .ex{font-size:14.5px}
footer{margin-top:48px;padding-top:16px;border-top:1px solid var(--line);color:var(--muted);font-size:12.5px;display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap}
footer a{color:var(--muted)}
.empty{color:var(--muted);font-size:14px;padding:12px 0}
@media (max-width:600px){ .wrap{padding:18px 14px 48px} .card{padding:15px} }
@media print{
  body{background:#fff}
  .card,.pcard{box-shadow:none;break-inside:avoid}
  .grid{grid-template-columns:1fr 1fr}
}
`;

function defsHtml(translation) {
  const lines = String(translation)
    .split(/\n+/)
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 4);
  return `<div class="defs">${lines
    .map((l) => {
      const m = l.match(/^((?:[a-z]+\.|\[[^\]]+\])\s*)([\s\S]*)$/i);
      if (m && m[1].length <= 8) return `<p><span class="pos">${escapeHtml(m[1].trim())}</span>${escapeHtml(m[2])}</p>`;
      return `<p>${escapeHtml(l)}</p>`;
    })
    .join('')}</div>`;
}

function badgesHtml(entry, level, isReview) {
  const badges = [];
  badges.push(`<span class="badge level">${escapeHtml(level)}</span>`);
  if (entry.collins) badges.push(`<span class="badge">Collins ${'★'.repeat(entry.collins)}</span>`);
  if (String(entry.tag || '').toLowerCase().split(/[\s,]+/).includes('gre') && level !== 'GRE')
    badges.push(`<span class="badge">GRE</span>`);
  if (isReview) badges.push(`<span class="badge">复习</span>`);
  return `<div class="badges">${badges.join('')}</div>`;
}

export function renderDaily({ date, episode, words, phrases, wordCount, generatedAt }) {
  const d = new Date(`${date}T00:00:00`);
  const cn = `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`;

  const wordCards = words
    .map((w, i) => {
      const ipa = w.entry.phonetic ? `<span class="ipa">/${escapeHtml(w.entry.phonetic)}/</span>` : '';
      const patterns = [...new Set([...w.forms, w.entry.word])].filter((f) => f.length >= 3);
      return `
    <article class="card">
      <div class="card-head"><span class="idx">${String(i + 1).padStart(2, '0')}</span><h3 class="word">${escapeHtml(w.entry.word)}</h3>${ipa}</div>
      ${badgesHtml(w.entry, w.level, w.isReview)}
      ${defsHtml(w.entry.translation)}
      <p class="ex">${highlight(w.sentence, patterns)}</p>
    </article>`;
    })
    .join('');

  const phraseCards = phrases
    .map((p) => {
      return `
    <article class="pcard">
      <div class="head"><h3 class="phrase">${escapeHtml(p.phrase)}</h3>${p.isReview ? '<span class="badge">复习</span>' : ''}</div>
      ${defsHtml(p.entry.translation)}
      <p class="ex">${highlight(p.sentence, [p.phrase])}</p>
    </article>`;
    })
    .join('');

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Up First 高级词汇 · ${date}</title>
<style>${CSS}</style>
</head>
<body>
<div class="wrap">
  <header class="hero">
    <div class="kicker">NPR Up First · Daily Vocabulary</div>
    <h1>${cn} · 高级词汇</h1>
    <p class="episode"><a href="${escapeHtml(episode.url)}" target="_blank" rel="noopener">${escapeHtml(episode.title)}</a></p>
    <p class="meta">${escapeHtml(episode.pubDate)} · 文字稿约 ${wordCount.toLocaleString()} 词 · 跳过 IELTS 7.0 以内词汇与专有名词</p>
  </header>

  <h2 class="section">词汇<span class="count">${words.length}</span></h2>
  <p class="section-sub">超过雅思 7.0 难度的词（GRE / C1–C2），例句直接取自当日节目文字稿</p>
  <div class="grid">${wordCards || '<p class="empty">今日没有新的词汇候选。</p>'}</div>

  <h2 class="section">短语<span class="count">${phrases.length}</span></h2>
  <p class="section-sub">值得积累的搭配、习语与动词短语</p>
  <div class="list">${phraseCards || '<p class="empty">今日没有新的短语候选。</p>'}</div>

  <footer>
    <span>自动生成于 ${escapeHtml(generatedAt)} · 词库 ECDICT · 仅供学习</span>
    <a href="index.html">全部历史 →</a>
  </footer>
</div>
</body>
</html>`;
}

function defsHtmlUfv(translation) {
  const lines = String(translation)
    .split(/\n+/)
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 4);
  return `<div class="ufv-defs">${lines
    .map((l) => {
      const m = l.match(/^((?:[a-z]+\.|\[[^\]]+\])\s*)([\s\S]*)$/i);
      if (m && m[1].length <= 8) return `<p><span class="ufv-pos">${escapeHtml(m[1].trim())}</span>${escapeHtml(m[2])}</p>`;
      return `<p>${escapeHtml(l)}</p>`;
    })
    .join('')}</div>`;
}

export function renderPostHtml({ date, episode, words, phrases, wordCount }) {
  const meta = `NPR Up First：${episode.title} —— ${words.length} 个雅思 7.0+ 词汇，${phrases.length} 个短语`;

  const wordCards = words.map((w, i) => {
    const ipa = w.entry.phonetic ? ` <span class="ufv-ipa">/${escapeHtml(w.entry.phonetic)}/</span>` : '';
    const patterns = [...new Set([...w.forms, w.entry.word])].filter((f) => f.length >= 3);
    const badges = [`<span class="ufv-badge ufv-lvl">${escapeHtml(w.level)}</span>`];
    if (w.entry.collins) badges.push(`<span class="ufv-badge">Collins ${'★'.repeat(w.entry.collins)}</span>`);
    if (w.isReview) badges.push('<span class="ufv-badge">复习</span>');
    return `<article class="ufv-card"><div class="ufv-cardhead"><span class="ufv-idx">${String(i + 1).padStart(2, '0')}</span><h3 class="ufv-word">${escapeHtml(w.entry.word)}</h3>${ipa}</div><div class="ufv-badges">${badges.join('')}</div>${defsHtmlUfv(w.entry.translation)}<p class="ufv-ex">${highlight(w.sentence, patterns)}</p></article>`;
  });

  const phraseCards = phrases.map(
    (p) =>
      `<article class="ufv-pcard"><h3 class="ufv-phrase">${escapeHtml(p.phrase)}</h3>${defsHtmlUfv(p.entry.translation)}<p class="ufv-ex">${highlight(p.sentence, [p.phrase])}</p></article>`
  );

  return `---
title: ${JSON.stringify(`Up First 每日词汇 · ${date}`)}
description: ${JSON.stringify(meta)}
pubDate: ${JSON.stringify(date)}
category: "IELTS"
tags: ["English", "IELTS", "NPR Up First"]
---

<div class="ufv">
<p class="ufv-src">原文：<a href="${escapeHtml(episode.url)}" target="_blank" rel="noopener">${escapeHtml(episode.title)}</a> · ${escapeHtml(episode.pubDate)} · 文字稿约 ${wordCount.toLocaleString()} 词</p>
<h2 class="ufv-h">词汇<span>${words.length}</span></h2>
<div class="ufv-grid">${wordCards.join('')}</div>
<h2 class="ufv-h">短语<span>${phrases.length}</span></h2>
<div class="ufv-list">${phraseCards.join('')}</div>
<p class="ufv-foot">由 NPR Up First 文字稿自动提取 · 词库 ECDICT · 只保留雅思 7.0 以上（GRE / C1–C2）词汇 · 仅供学习</p>
</div>
`;
}

export function renderIndex(history) {
  const rows = [...history]
    .sort((a, b) => b.date.localeCompare(a.date))
    .map(
      (h) => `<tr>
      <td class="date"><a href="${escapeHtml(h.file)}">${escapeHtml(h.date)}</a></td>
      <td class="title">${escapeHtml(h.episodeTitle)}</td>
      <td class="nums">${h.words} 词 · ${h.phrases} 短语</td>
    </tr>`
    )
    .join('');
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Up First 高级词汇 · 历史</title>
<style>${CSS}
  table{width:100%;border-collapse:collapse;background:var(--card);border:1px solid var(--line);border-radius:12px;overflow:hidden}
  td,th{padding:12px 16px;border-bottom:1px solid var(--line);text-align:left;font-size:14.5px}
  th{font-size:12px;letter-spacing:.08em;color:var(--muted);text-transform:uppercase}
  tr:last-child td{border-bottom:none}
  td.date a{color:var(--accent);text-decoration:none;font-weight:600;font-variant-numeric:tabular-nums}
  td.title{color:var(--ink)}
  td.nums{color:var(--muted);white-space:nowrap;font-size:13px}
</style>
</head>
<body>
<div class="wrap">
  <header class="hero">
    <div class="kicker">NPR Up First · Daily Vocabulary</div>
    <h1>每日高级词汇 · 历史</h1>
    <p class="meta">每天自动从 NPR Up First 播客文字稿中提取超过雅思 7.0 难度的词汇</p>
  </header>
  <h2 class="section">全部记录<span class="count">${history.length}</span></h2>
  <table>
    <tr><th>日期</th><th>节目</th><th>数量</th></tr>
    ${rows || '<tr><td colspan="3">还没有记录</td></tr>'}
  </table>
</div>
</body>
</html>`;
}
