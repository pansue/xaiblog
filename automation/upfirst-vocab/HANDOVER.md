# Up First Daily Vocabulary — Handover Document

Audience: **muse** (successor AI operator) and the human owner.
Purpose: take over, operate, and if needed re-deploy this automation on a new (US) VM.
Version of record: 2026-12-02. Author: Qoder session with user `pansue`.

---

## 1. What the automation does

Twice a day on a US Eastern clock (**02:30 and 08:30 America/New_York**, see §6) it:

1. Downloads the NPR *Up First* RSS feed: `https://feeds.npr.org/510318/podcast.xml`.
2. Picks the newest episode that has a usable transcript (checks up to 8 recent episodes).
3. Fetches the episode page, finds the `/transcripts/...` link, extracts and cleans the transcript text.
4. Selects **words above IELTS 7.0** (GRE / C1–C2 territory) and **phrases** (collocations / phrasal verbs / idioms) using a local ECDICT dictionary.
5. Renders two outputs, dated by the **episode's NPR date** (America/New_York), not the run date:
   - a local archive page `output/YYYY-MM-DD.html` (+ `output/index.html` history table);
   - a blog post `src/content/blog/upfirst-vocab-YYYY-MM-DD.md` in the **pansue/xaiblog** repo, category **IELTS**, whose body is **styled HTML cards** (not plain markdown).
6. Commits and pushes the post to GitHub `main`; Cloudflare Pages auto-builds and deploys the blog.

Optionally (current setup only), the owner's Mac pulls `output/` at 21:50 for offline reading.

The deliverable the user actually reads: `https://xaiblog-eo6.pages.dev/blog/upfirst-vocab-YYYY-MM-DD/` (custom domain `blog.xaipan.net` also works, but is blocked by the owner's corporate network — that is a client-side network issue, not a site problem).

---

## 2. Where everything lives (current state)

| Thing | Location |
|---|---|
| Project (code, dict, state, outputs) | `/root/upfirst-vocab` on `devsg1acsint01` — the running instance until migration |
| **Canonical source in git** | `automation/upfirst-vocab/` inside the **pansue/xaiblog** repo (code, dictionary `.gz`, state seed, this document) |
| Clean source snapshot (2026-12-02) | owner's Mac: `~/Documents/Qoder/2026-12-01/4c1ffdb4/handover-snapshot/upfirst-vocab/` |
| Blog repo | `/root/xaiblog` on the same server, remote `git@github.com:pansue/xaiblog.git`, branch `main` |
| Blog production URL | `https://xaiblog-eo6.pages.dev` (Cloudflare Pages project) |
| GitHub identity (repo-local) | `pansue` / `xai.panyu@gmail.com`; SSH key `/root/.ssh/gh_pansue` via `core.sshCommand` |
| Local archive | `output/` on the server; mirrored to the Mac by a 21:50 launchd job |
| State | `state/history.json`, `state/seen.json`, `state/transcripts/` |
| Dictionary | `vendor/dict.sqlite.gz` in git (~85 MB), auto-extracted to `vendor/dict.sqlite` (~240 MB) on first run |

Since 2026-12-02 the generator lives **inside the blog repo** at `automation/upfirst-vocab/`, so a clone of `pansue/xaiblog` is a complete handover. The standalone copy at `/root/upfirst-vocab` on the old server remains the running instance until the US VM takes over; at handover time the two are identical.

Nothing depends on the Singapore server except the cron job and the SSH key material. Migration = clone the blog repo, set up a key, add cron.

---

## 3. Repository layout

In the blog repo, everything below sits under `automation/upfirst-vocab/`; the standalone server copy has the same layout at its root.

```
upfirst-vocab/
├── bin/
│   ├── daily.mjs              # orchestrator (the only entry point that matters)
│   ├── build-dict.mjs         # rebuilds vendor/dict.sqlite from ECDICT stardict.db
│   ├── preview-words.mjs      # offline tuning: node bin/preview-words.mjs <transcript.txt> [topN]
│   ├── install-schedule.sh    # launchd installer (macOS-only, not used in prod)
│   └── sync-from-remote.mjs   # owner's Mac: rsync output/ from the server
├── lib/
│   ├── rss.mjs                # minimal RSS parser (title/link/pubDate/guid)
│   ├── transcript.mjs         # episode page -> /transcripts URL -> cleaned text
│   ├── dict.mjs               # ECDICT access + lemma resolution (node:sqlite)
│   ├── vocab.mjs              # ALL selection logic (words + phrases)  ← core
│   ├── phrase-blacklist.mjs   # hand-curated phrase blacklist
│   ├── render.mjs             # output/YYYY-MM-DD.html, index.html, blog post HTML
│   ├── publish.mjs            # git add/commit/pull --rebase/push in the blog repo
│   └── util.mjs               # curl fetch, logging, HTML escaping, local date
├── vendor/
│   ├── dict.sqlite.gz         # tracked in git (~85 MB); auto-extracted on first run
│   ├── dict.sqlite            # 240 MB runtime artifact (gitignored)
│   └── ECDICT-LICENSE         # MIT license of the bundled data
├── state/                     # history.json, seen.json (committed seed), transcripts/*.txt (last 30)
├── output/                    # daily HTML pages + index.html + latest.html (gitignored, generated)
├── logs/cron.log              # production log (gitignored)
├── package.json
└── HANDOVER.md                # this file
```

Committed vs generated: `state/seen.json` and `state/history.json` are committed once as a seed; a running instance updates them daily (they may show as modified in `git status` — expected, and `publishPost` only ever commits the post file). Everything under `output/`, `logs/`, `state/transcripts/`, and `vendor/dict.sqlite` is gitignored.

Runtime: **Node 24** (needs `node:sqlite` — Node ≥ 22.5 required). Current server uses `/opt/node24/bin/node` (v24.23.0). No npm dependencies at all — plain Node ESM + system `curl`.

---

## 4. Selection rules (the core IP — do not loosen casually)

### 4.1 Words (`extractWords` in `lib/vocab.mjs`)

Eligibility gate, in order:

1. Token must appear at least once in lowercase (tokens that are always capitalized are treated as proper nouns and skipped).
2. Resolvable in ECDICT (`Dict.resolve` handles lemma/inflection mapping; display form is the inflected entry only when it has a real gloss, otherwise the lemma).
3. Word length 4–20, no spaces.
4. **Exclude** any exam tag: `zk gk cet4 cet6 ky ielts toefl`.
5. **Exclude** Oxford-3000 words.
6. **Exclude** Collins ≥ 2 (≈ top-8k frequency; solidly familiar at IELTS 7.0).
7. Effective rank = `min(bnc, frq)` over positive values:
   - if eff > 0 and eff < 15,000 → reject;
   - if eff == 0 (unranked) → accept **only** with a `gre` tag.
8. Reject transparent agent nouns (`-er/-or`) whose stem is common (Collins ≥ 3 / Oxford / eff < 9,000) — e.g. *spender, setter*.
9. Reject transparent closed compounds that split into two common words (*kingmaker, lawmaker*).
10. Reject hyphenated words whose parts are all common (`well-known`, `long-term`).
11. Gloss must be usable: contains CJK; reject junk prefixes (`[网络]`, `abbr.`), pure-inflection glosses (的过去式…), onomatopoeia, and 等于/亦作/变体/古语/废语 entries.

Scoring (higher = picked first):

```
+6  has 'gre' tag                     +8  Collins == 0      (+4 if == 1)
+12 eff == 0
+18 eff >= 30,000   +15 eff >= 25,000   +11 eff >= 20,000   +6 otherwise
+2  word == lemma (no inflection)
+min(3, (count-1) * 0.8)              # frequency in today's transcript
+1  length >= 8
```

Dedupe & limit:

- Max **20 words/day** (`UFV_WORDS`).
- One representative per **word family**: `stemKey` strips `ity|ness|ment(s)|ance(s)|ence(s)|able(s)|ible(s)|ically|ical|ally|al|ic|ive|ly|s` up to 3× (min length 5); `sameFamily` also merges prefix-related pairs. So *invulnerable / invulnerability* cannot both appear the same day. Since 2026-12-03 the check also covers families already in `seen` dated today, so a second run the same day cannot add a sibling of an earlier pick.
- Words already in `seen.json` are skipped and only reused (marked **复习**) if fewer than 20 new words exist.

Level label shown in the UI: `gre` tag → **GRE**; eff 0 or ≥ 18,000 → **C2**; otherwise **C1+**.

### 4.2 Phrases (`extractPhrases`)

- Candidate n-grams: n = 2–4, tokens adjacent with exactly one space, length 6–32, no apostrophes.
- Reject if in `PHRASE_BLACKLIST`, contains an always-capitalized token, or contains no preposition/particle (`PREPS` set) — this keeps idioms and phrasal verbs, not bare noun compounds.
- Reject if first token ends in `-ing` (surface gerunds teach nothing).
- n = 2: second word must be a particle (`PARTICLES`); first word must not end in `-ed`/`-s`; head word must have a verb gloss in ECDICT.
- n = 3–4: first token must not be a function word (`BAD_FIRST`).
- Must exist as an entry in ECDICT with a CJK, usable translation.
- Score = `2n + 7 × contentWords + 0.05 × length`; greedy non-overlapping selection; max **6 phrases/day** (`UFV_PHRASES`); repeats go to a **复习** pool.

### 4.3 Example sentences

For each pick, choose the transcript sentence containing it whose length is closest to 150 chars (min 30), then clip around the occurrence (~130 before / ~170 after, word-boundary safe). The selected word/phrase is highlighted (`<strong class="hl">`) in the rendered example.

Any change to these thresholds should be validated with `bin/preview-words.mjs` against 2–3 transcripts before shipping.

---

## 5. Configuration

Environment variables (all optional; defaults in `bin/daily.mjs`):

| Var | Default | Meaning |
|---|---|---|
| `UFV_WORDS` | 20 | max new words per day |
| `UFV_PHRASES` | 6 | max new phrases per day |
| `UFV_LOOKBACK` | 8 | how many recent episodes to try |
| `UFV_RETRIES` | 2 | retries for the newest episode only |
| `UFV_RETRY_DELAY_MS` | 60000 | delay between retries |
| `UFV_BLOG_DIR` | `/root/xaiblog` | blog repo path; skipped if `.git` absent |
| `UFV_FALLBACK_PROXY` | unset | optional HTTP proxy for `fetchText` (unused today; NPR works direct from SG/US) |
| `UFV_REMOTE` | `root@devsg1acsint01` | Mac pull: server |
| `UFV_SSH_KEY` | `~/.ssh/id_rsa` | Mac pull: key |
| `UFV_REMOTE_DIR` | `/root/upfirst-vocab` | Mac pull: project dir |

CLI flags:

- `--force` — rebuild the picked episode's page even if it is already published under its episode date; also clears that date's `seen` entries so words may repeat. It never relabels an episode under a different date and never overwrites a post held by a different episode.
- `--date=YYYY-MM-DD` — manual label override for testing only; normal runs date the post by the episode's NPR date (America/New_York). Do NOT use for backfilling old dates; it would relabel the latest episode with an old date.

---

## 6. Scheduling

Current production schedule (Muse scheduled tasks on this VM, set 2026-12-08 at the owner's request): **two runs a day in America/New_York time**, because NPR publishes on a US Eastern clock and transcripts land many hours after the episode.

- Early run **02:30 ET** (`upfirst-daily-vocab-early`) = 15:30 Shanghai in winter, ~20 hours after a weekday episode (~06:00 ET), when its transcript is usually up.
- Fallback run **08:30 ET** (`upfirst-daily-vocab`) = 21:30 Shanghai in winter, ~26 hours after. Whichever publishes first wins; the other skips as already published. In US daylight time both shift one hour earlier in Shanghai automatically — that is the point of anchoring to ET instead of UTC/Shanghai.

Why not earlier in the US day: historical evidence (RSS pubDates + run logs, Dec 2026) shows transcripts are **not** up 2–6 hours after an episode (every 21:30 Shanghai / 08:30 ET run found the newest episode's transcript link missing), still not up 13.7 hours after the Dec 7 episode (checked 19:51 ET), and up by 18.3 hours (Dec 6 Sunday episode), 19.7 hours (Dec 1 episode), 22.6 hours (Dec 5 Saturday episode), and 26.6 hours (Dec 2 episode). A single early run would risk missing an episode permanently when its transcript is late, hence the 08:30 ET fallback.

Historical entry (root crontab on `devsg1acsint01`, cronie; standalone copy, superseded): `CRON_TZ=Asia/Shanghai` + `30 21 * * *`.
- The job is safe to run multiple times per day. **Date rule (fixed 2026-12-07):** the post/output/history date is the episode's NPR date in America/New_York, matching https://www.npr.org/podcasts/510318/up-first/ — never the run date. At 21:30 Shanghai the newest episode is in the RSS feed but its transcript is usually not up yet, so the run falls back to the previous US day's episode; before this fix that episode was mislabelled with the run date, one day late (blog Dec 6 = NPR Dec 5, etc.). Skip logic: already-published episodes (guid in `history.json`) and date-occupied episodes (episode date held by a different episode's post) are skipped before picking, and the scan continues to older episodes within a 3-day catch-up window, so a late transcript can still be caught up by a later run without backfilling old gaps. The date-occupied guard deliberately skips the 2026-12-06 episode, because the legacy 2026-12-06 post (the Dec 5 episode) keeps its URL per the owner's decision. Note: the 2026-12-07 episode's transcript had still not appeared by 2026-12-09 (~39 hours after airing), while the Dec 8 episode's transcript was up; some episodes may never get a transcript, leaving a gap that is NPR's, not the job's.
- Log: `logs/cron.log`, one short block per run, ending with `done -> …/output/YYYY-MM-DD.html`.

Mac pull job (optional, only for the owner's offline copy): launchd agent `com.dpan.upfirst-vocab-pull`, 21:50 local, runs `/opt/homebrew/bin/node bin/sync-from-remote.mjs`. Install with `bin/install-pull-schedule.sh`. To point it at the new VM, change `UFV_REMOTE` (or edit the script) and reinstall. The old generation agent `com.dpan.upfirst-vocab` is disabled and should stay disabled (generation happens only on the server).

---

## 7. Blog publishing contract (do not break)

- File: `/root/xaiblog/src/content/blog/upfirst-vocab-YYYY-MM-DD.md`.
- Front matter (validated by `src/content.config.ts`):
  ```yaml
  title: "Up First 每日词汇 · YYYY-MM-DD"
  description: "NPR Up First：<episode title> —— N 个雅思 7.0+ 词汇，M 个短语"
  pubDate: "YYYY-MM-DD"
  category: "IELTS"
  tags: ["English", "IELTS", "NPR Up First"]
  ```
- Body: a single raw-HTML block, `<div class="ufv"> … </div>`.
  **Critical:** there must be **no blank lines anywhere inside the HTML block** — CommonMark ends an HTML block at a blank line, and the rest would be parsed as markdown and mangle the layout. `renderPostHtml` already guarantees this; preserve that property if you edit the renderer.
- Styles: `src/styles/global.css` contains a block starting with `/* ==== Up First daily vocabulary posts ==== */`, scoped under `.ufv` (committed as `374e5b3`). If you re-create the blog repo, this block must exist or the cards render unstyled. Do not delete it.
- Astro renders raw HTML in `.md` files by default (verified with `astro build`; post HTML appears intact in `dist/`).
- `publish.mjs` does: write file → `git add` (file only) → commit (`Add Up First vocabulary for <date>`) → `git pull --rebase --autostash origin main` (failure is logged, not fatal) → `git push origin HEAD:main`. A new push triggers Cloudflare Pages automatically (build ~1–2 min). Only the post file is ever staged, so the embedded generator under `automation/` is never committed by daily runs.
- Filename is `.md` even though the body is HTML — keep it; the content collection expects `.md`/`.mdx`.

Git auth on the server:

```
# /root/xaiblog/.git/config (repo-local)
core.sshcommand = ssh -i /root/.ssh/gh_pansue -o IdentitiesOnly=yes
user.name  = pansue
user.email = xai.panyu@gmail.com
```

`gh_pansue` is a copy of the owner's personal key (`~/.ssh/ypan` on the Mac), fingerprint `SHA256:Qb5aIPBYuUdFhi7whfhcb/nBJQRcM0bb/dCrlbnKLVk`. It has account-wide GitHub access. For the new host, **prefer a repo-scoped deploy key with write access** (`ssh-keygen -t ed25519`, add under repo Settings → Deploy keys, `Allow write access`) and set `core.sshCommand` accordingly; only reuse `gh_pansue` if the owner explicitly wants that.

---

## 8. Runbook

```bash
# normal run (also what cron does)
cd /root/upfirst-vocab && /opt/node24/bin/node bin/daily.mjs

# rebuild today's page and republish the post (clears today's seen entries)
/opt/node24/bin/node bin/daily.mjs --force

# inspect selections offline against any transcript
/opt/node24/bin/node bin/preview-words.mjs state/transcripts/YYYY-MM-DD.txt 60

# rebuild the dictionary from ECDICT (only if vendor/dict.sqlite is lost)
/opt/node24/bin/node bin/build-dict.mjs /path/to/stardict.db vendor/dict.sqlite
```

Verify a run:

1. `tail -n 20 logs/cron.log` → `selected N words, M phrases`, `blog: pushed …` or `already committed`, `done -> …`.
2. `ls -l output/$(date +%F).html` and open `output/latest.html`.
3. `git -C /root/xaiblog log --oneline -1` shows the day's commit.
4. Optional server-side build check: `cd /root/xaiblog && npm ci && npm run build` → `12 page(s) built`; page HTML contains `class="ufv-card"` 4+ times.
5. Public check: `curl -s https://xaiblog-eo6.pages.dev/blog/category/ielts/ | grep upfirst-vocab` (Cloudflare deploy takes 1–2 min after push).

State semantics:

- `state/seen.json` — `{words: {word: date}, phrases: {phrase: date}}`; prevents repeats across days; entries older than 120 days are pruned. Reviews are shown only when the day's new candidates run short.
- `state/history.json` — one entry per date (file, episode title/URL/guid, counts). Used by the skip logic and to render `output/index.html`.
- `state/transcripts/<date>.txt` — cleaned transcripts, last 30 kept.
- Losing `seen.json` means words will repeat across days; losing `history.json` means today's page may be regenerated unnecessarily (harmless).

---

## 9. Dictionary — which one, and how to get it

**Upstream:** **ECDICT — "Free English to Chinese Dictionary Database"** by skywind3000 (Linwei), https://github.com/skywind3000/ECDICT. MIT licensed. The release used here is **1.0.28**, asset **`ecdict-sqlite-28.zip`** (SQLite format, ~3.4 M entries, includes phonetics). The upstream repo master also carries the full database as `stardict.7z` (~51 MB).

**What ships in this repo:** `vendor/dict.sqlite.gz` (80.86 MB) — the exact artifact built on 2026-12-01 from the 1.0.28 SQLite database.

- sha256: `a92398ff6163d5450473366fd7bf8ffd7cde65d637b54415ddd70e2b62d1b991`
- Contents after compaction: 3,009,832 single-word entries, 152,668 lemma mappings, 7,504 GRE-tagged entries
- First run auto-extracts it to `vendor/dict.sqlite` (~240 MB, gitignored) with a streaming gunzip; allow ~350 MB free disk

**Option A — use what ships (recommended):** nothing to download. The first `bin/daily.mjs` run extracts the dictionary automatically (`ensureDict`). This is reproducible and matches every selection ever published.

**Option B — obtain or rebuild from upstream** (only needed to refresh the data):

```bash
# 1. official SQLite release (zip contains stardict.db, ~207 MB download)
curl -L -o /tmp/ecdict-sqlite-28.zip \
  https://github.com/skywind3000/ECDICT/releases/download/1.0.28/ecdict-sqlite-28.zip
unzip -o /tmp/ecdict-sqlite-28.zip -d /tmp/ecdict

# 2. compact it into the runtime DB (~1 minute, needs the repo's build-dict.mjs)
cd /root/xaiblog/automation/upfirst-vocab
node bin/build-dict.mjs /tmp/ecdict/stardict.db vendor/dict.sqlite

# 3. re-gzip only if you intend to commit the update
gzip -9 -k vendor/dict.sqlite          # writes vendor/dict.sqlite.gz
```

Alternative upstream source: `stardict.7z` in the ECDICT repo master — extract the `.db` inside with 7-Zip and pass its path to `build-dict.mjs` the same way.

**Pinned data vs. upstream drift:** ECDICT is a living dataset. A newer dump can shift BNC/FRQ ranks, Collins stars, Oxford flags, and GRE tags — which changes which words pass the IELTS 7.0+ gates. Treat a dictionary update as a deliberate policy change: re-validate with `bin/preview-words.mjs` on a few transcripts and expect different selections. The committed `.gz` is pinned on purpose.

**Schema the code relies on** (`bin/build-dict.mjs` reads ECDICT's `stardict` table; `lib/dict.mjs` reads the compacted ones):

- `entries(word, lemma, phonetic, translation, tag, collins, oxford, bnc, frq)` — single words, CJK glosses only
- `lemmas(form, lemma)` — inflection → base mappings, validated in both directions against ECDICT `exchange` data

MIT attribution for the bundled data is in `vendor/ECDICT-LICENSE`.

---

## 10. Migration to the new US VM (muse) — step by step

1. **Node 24** (must be ≥ 22.5 for `node:sqlite`). Example (Debian/Ubuntu):
   ```bash
   curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash -
   sudo apt-get install -y nodejs
   node -v   # v24.x
   ```
   (No `npm install` is needed for this project — zero dependencies.)

2. **SSH key for GitHub** (choose one):
   - recommended: new deploy key on the `pansue/xaiblog` repo with write access;
   - or copy `/root/.ssh/gh_pansue` from the old server (owner authorized this earlier).
   ```bash
   chmod 600 /root/.ssh/<key>
   ssh -i /root/.ssh/<key> -o IdentitiesOnly=yes -T git@github.com   # "Hi pansue!"
   ```

3. **Clone the blog repo — it contains the entire generator**:
   ```bash
   git clone git@github.com:pansue/xaiblog.git /root/xaiblog
   cd /root/xaiblog
   git config core.sshCommand "ssh -i /root/.ssh/<key> -o IdentitiesOnly=yes"
   git config user.name "pansue"
   git config user.email "xai.panyu@gmail.com"
   ls automation/upfirst-vocab/           # bin lib state vendor HANDOVER.md
   grep -n "Up First daily vocabulary posts" src/styles/global.css   # must exist
   ```

4. **First run** (sanity check, safe to repeat; auto-extracts the dictionary):
   ```bash
   cd /root/xaiblog/automation/upfirst-vocab
   UFV_BLOG_DIR=/root/xaiblog node bin/daily.mjs
   ```
   If today's post is already on origin, the push step reports nothing to push — expected. If content differs, it creates a new commit and Cloudflare redeploys.

5. **Install cron** (UTC VM, Shanghai = UTC+8, no DST):
   ```
   30 13 * * * cd /root/xaiblog/automation/upfirst-vocab && UFV_BLOG_DIR=/root/xaiblog /usr/bin/node bin/daily.mjs >> logs/cron.log 2>&1
   ```
   Adjust the node path to `command -v node`. If the box runs cronie and you prefer `CRON_TZ=Asia/Shanghai` + `30 21 * * *`, that is equivalent. Omit `UFV_BLOG_DIR` if the repo is at `/root/xaiblog`.

6. **Verify the next scheduled run**: log line with `done ->`, new `output/<date>.html`, blog commit, pages.dev page in the IELTS category.

7. **Decommission the old job** (only after a green run on the new VM):
   ```bash
   # on devsg1acsint01
   crontab -l | sed '/BEGIN upfirst-vocab/,/END upfirst-vocab/d' | crontab -
   ```

8. **Owner's Mac (optional)**: point `UFV_REMOTE` at the new VM (edit `bin/sync-from-remote.mjs` default or the launchd plist env) and reinstall with `bin/install-pull-schedule.sh`; otherwise disable the pull agent.

Fallback if GitHub is unreachable from the new host: the owner's Mac holds a byte-identical snapshot at `~/Documents/Qoder/2026-12-01/4c1ffdb4/handover-snapshot/upfirst-vocab/` (includes `vendor/dict.sqlite` and `state/`), which can be rsynced instead.

### Muse VM notes (2026-12-02, verified on the replica)

- No system `crontab` on this VM. The daily runs are Muse scheduled tasks at 02:30 and 08:30 America/New_York (15:30 and 21:30 Asia/Shanghai in winter; see §6), running `UFV_BLOG_DIR=/home/hatch/workspace/xaiblog /usr/bin/node bin/daily.mjs >> logs/cron.log 2>&1` from `~/workspace/xaiblog/automation/upfirst-vocab/`.
- **Git push over SSH does not work from this VM.** Outbound SSH is blocked at the network level (the egress proxy resets connections to `github.com:22` and `ssh.github.com:443`), and the `hatch-git` wrapper strips `core.sshCommand` from `.git/config`, so a deploy key cannot be wired in that way either. Do not spend time retrying SSH.
- The daily job therefore pushes the post **via a fine-grained GitHub token** (owner's decision 2026-12-09, after the GitHub connector path proved to need fresh approval on every publish): a PAT scoped to only `pansue/xaiblog` with Contents read/write, stored as the `custom.github-xaiblog` connection, never in a file or chat. After `daily.mjs` commits the post locally, the job runs `python3 ~/workspace/custom-connectors/custom.github-xaiblog/bin/push_files.py push --message "Add Up First vocabulary for <date>" --source-dir /home/hatch/workspace/xaiblog src/content/blog/upfirst-vocab-<date>.md`, which creates one commit on `main` through the GitHub Git Data API and verifies the ref. No approval card. The local commit is reconciled by a later `git pull --rebase --autostash` (identical content → dropped as empty) or by resetting local `main` to `origin/main` while preserving the state files. If the token expires, the helper fails with 401/403 and the job must report it; renewal is a new token entered through a secure form.
- `UFV_BLOG_DIR` must be set explicitly here: the repo lives at `/home/hatch/workspace/xaiblog`, not `/root/xaiblog`.
- First replica run (2026-12-02, `--force`): green — same episode, same 4 words / 6 phrases as the committed Dec 2 post, byte-identical output, `blog: post already committed, nothing to push`.
- 2026-12-03: fixed same-day family repeats (see §4, §12). Validated with `preview-words` (unchanged base ranking) and a seen-state replay of the Dec 2 evening run (now yields the same 4 words, no `invulnerable`).

---

## 11. Invariants — things not to do

- Do not put blank lines inside the `<div class="ufv">` HTML block in the post (markdown would take over).
- Do not use `--date=` to backfill history; regeneration always uses the newest feed episode.
- Do not delete `state/seen.json` casually (daily repeats) or `history.json` (skip logic degrades).
- Do not remove the `.ufv` CSS block from `global.css`.
- Do not commit `vendor/dict.sqlite` (240 MB) — only the tracked `vendor/dict.sqlite.gz` ships in git. Never commit SSH keys.
- Do not relax the selection gates (§4) without previewing against real transcripts; the owner explicitly asked for **strict IELTS 7.0+** and rejected easier words twice.
- Do not run two generation runs concurrently (possible if you add a second cron time and it overlaps a slow run). The code has no lock; runs take ~20–60 s, so schedule times ≥ 1 h apart.

---

## 12. Known failure modes

| Symptom | Cause / fix |
|---|---|
| `transcript link not found on episode page` | NPR markup change or an episode without transcript; the run skips to older episodes (lookback 8). If all fail, inspect `findTranscriptUrl`/`sliceTranscriptDiv` in `lib/transcript.mjs` against the live page. |
| `transcript too short (N words)` | NPR page change or blocked region; verify with curl and the browser UA in `lib/util.mjs`. |
| `blog publish failed: …` (non-fatal) | Git auth/network. Test `ssh -T git@github.com` with the configured key; check `core.sshCommand`; re-run `--force`. |
| Blog post not visible after push | Wait 1–2 min for Cloudflare Pages; check the deploy status in the Cloudflare dashboard; check `git -C /root/xaiblog log origin/main -1`. |
| Duplicate words on consecutive days | `seen.json` lost or not carried over in migration. Restore from the snapshot. |
| Same word family twice in one day's post (e.g. `invulnerable` + `invulnerability`) | A second run the same day could pick a sibling of an earlier pick (family check was per-run only). Fixed 2026-12-03 in `lib/vocab.mjs` (family check against today's `seen` entries) and `bin/daily.mjs` (skip when the picked episode is today's published one). |
| `node:sqlite` import error | Node < 22.5. Install Node 24. |
| Page exists but cron "did nothing" | Episode-aware skip: today's page already built from the newest episode. Use `--force` to rebuild deliberately. |
| `git pull --rebase` conflict in publish | Logged, then push is attempted anyway and will fail; resolve manually in `/root/xaiblog` (`git status`, rebase), then re-run the daily job. |
| `git push` fails: `ssh: Connection reset by 198.19.0.1 port 3128` | SSH egress is blocked on the Muse VM (see §10 notes). Push via the token helper above; do not retry SSH, and do not fall back to the GitHub connector (it needs fresh approval every publish). |
| Old site unreachable (`blog.xaipan.net`) | Corporate network TLS filtering at the owner's office; pages.dev alias works. Not a server issue. |

---

## 13. Current status snapshot (2026-12-02)

- Blog commits on `main`: `374e5b3` (styles for vocab posts), `561fb50` (2026-12-02 post, HTML body), plus a handover commit adding `automation/upfirst-vocab/` (generator code, `dict.sqlite.gz`, state seed, this document).
- Latest post: 4 words (invulnerability, juggernaut, incompatibility, populism), 6 phrases; live at `https://xaiblog-eo6.pages.dev/blog/upfirst-vocab-2026-12-02/` (verified: 4 `ufv-card` blocks in the deployed HTML).
- 2026-12-01 post is still the legacy plain-markdown style; leave it (regenerating with `--date=2026-12-01` would attach the wrong episode).
- `state/seen.json`: 8 words / 12 phrases; `history.json` covers 2026-12-01 and 2026-12-02.
- Server: `devsg1acsint01`, RHEL 9.9, Node 24.23.0 at `/opt/node24`, cron as in §6.
- Old generation launchd agent on the Mac is disabled; only the 21:50 pull agent may be active.

**Acceptance for the new deployment:** three consecutive scheduled runs produce (a) `output/<date>.html`, (b) a blog commit for the date, (c) a live page under `/blog/upfirst-vocab-<date>/` in the IELTS category, with no same-family/duplicate words across days and no manual intervention.
