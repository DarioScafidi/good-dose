#!/usr/bin/env node
// Good Dose: costruisce feed.json dai feed Atom pubblici di YouTube.
// Node 20+, zero dipendenze.
//
//   node scripts/build-feed.mjs                     (rete)
//   node scripts/build-feed.mjs --fixture <cartella> (legge i feed da file)
//   opzioni: --channels <file> --out <file> --now <data ISO>
//
// Strada principale: il feed del canale (channel_id=UC…); il tipo si decide dal
// link della voce (/shorts/ID → "short", /watch?v=ID → "video").
// In più, facoltativo: la playlist UUSH… (solo Shorts) per trovare altri Shorts;
// se dà errore o è vuota si ignora in silenzio.
// In modalità fixture i file si chiamano come il canale o la playlist:
//   UC….xml, UUSH….xml  (file mancante = 404 simulato)

import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DAYS = 21;
const MAX_SHORTS = 8;
const MAX_VIDEOS = 4;
const MAX_ITEMS = 500;
const CONCURRENCY = 4;
const TIMEOUT_MS = 15000;
const UA = 'Mozilla/5.0 (compatible; GoodDoseFeed/1.0)';
const FEED_URL = 'https://www.youtube.com/feeds/videos.xml';

const args = process.argv.slice(2);
const arg = (name) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : null;
};
const fixtureDir = arg('--fixture') ? path.resolve(arg('--fixture')) : null;
const channelsPath = path.resolve(arg('--channels') || path.join(ROOT, 'channels.json'));
const outPath = path.resolve(arg('--out') || path.join(ROOT, 'feed.json'));
const NOW = arg('--now') ? Date.parse(arg('--now')) : Date.now(); // --now solo per i test

const CHANNEL_RE = /^UC[A-Za-z0-9_-]{22}$/;
const VIDEO_RE = /^[A-Za-z0-9_-]{11}$/;
const TOPICS = new Set(['tech', 'innovazione', 'politica', 'geopolitica', 'crescita']);

// ---------- Atom ----------
function decodeEntities(s) {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => safeCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => safeCodePoint(parseInt(d, 10)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}
function safeCodePoint(n) {
  try { return String.fromCodePoint(n); } catch { return ''; }
}
const pick = (block, re) => {
  const m = block.match(re);
  return m ? decodeEntities(m[1]).trim() : '';
};

export function parseAtom(xml) {
  if (typeof xml !== 'string' || !/<feed[\s>]/.test(xml)) throw new Error('non è un feed Atom');
  const out = [];
  for (const m of xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)) {
    const e = m[1];
    const id = pick(e, /<yt:videoId>([^<]+)<\/yt:videoId>/);
    if (!VIDEO_RE.test(id)) continue;
    const published = pick(e, /<published>([^<]+)<\/published>/);
    const t = Date.parse(published);
    if (Number.isNaN(t)) continue;
    const title = pick(e, /<title>([\s\S]*?)<\/title>/).replace(/\s+/g, ' ').slice(0, 300);
    const link = pick(e, /<link[^>]*\brel="alternate"[^>]*\bhref="([^"]+)"/) || pick(e, /<link[^>]*\bhref="([^"]+)"[^>]*\brel="alternate"/);
    const kind = /^https?:\/\/(?:www\.|m\.)?youtube\.com\/shorts\//.test(link) ? 'short' : 'video';
    const item = { id, title, kind, published: new Date(t).toISOString() };
    // statistiche (se il feed le porta): <media:statistics views="…"/>, <media:starRating count="…"/>
    const views = pick(e, /<media:statistics\b[^>]*\bviews="(\d+)"/);
    const likes = pick(e, /<media:starRating\b[^>]*\bcount="(\d+)"/);
    if (views) item.views = Number(views);
    if (likes) item.likes = Number(likes);
    out.push(item);
  }
  return out;
}

// ---------- rete / fixture ----------
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function getText(query, fileKey) {
  if (fixtureDir) {
    try {
      return await readFile(path.join(fixtureDir, `${fileKey}.xml`), 'utf8');
    } catch {
      throw new Error('404 (fixture assente)');
    }
  }
  let lastErr;
  for (let attempt = 0; attempt < 2; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
    try {
      const res = await fetch(`${FEED_URL}?${query}`, {
        headers: { 'User-Agent': UA, Accept: 'application/atom+xml,application/xml,text/xml' },
        signal: ctrl.signal,
      });
      if (!res.ok) {
        lastErr = new Error(`HTTP ${res.status}`);
        if (res.status === 404) break; // playlist inesistente: inutile riprovare
      } else {
        return await res.text();
      }
    } catch (err) {
      lastErr = err.name === 'AbortError' ? new Error('timeout') : err;
    } finally {
      clearTimeout(timer);
    }
    if (attempt === 0) await sleep(1500);
  }
  throw lastErr;
}

async function tryFeed(query, key) {
  try {
    return { ok: true, entries: parseAtom(await getText(query, key)) };
  } catch (err) {
    return { ok: false, error: String(err.message || err) };
  }
}

async function fetchChannel(ch) {
  const byId = new Map();
  const errors = [];
  let ok = false;

  // 1) strada principale: feed del canale, tipo dal link della voce
  const main = await tryFeed(`channel_id=${ch.id}`, ch.id);
  if (main.ok) {
    ok = true;
    for (const e of main.entries) byId.set(e.id, e);
  } else errors.push(`canale: ${main.error}`);

  // 2) facoltativo: playlist dei soli Shorts (UUSH…), errori ignorati
  if (ch.shorts !== false) {
    const pl = `UUSH${ch.id.slice(2)}`;
    const extra = await tryFeed(`playlist_id=${pl}`, pl);
    if (extra.ok && extra.entries.length) {
      ok = true;
      for (const e of extra.entries) byId.set(e.id, { ...(byId.get(e.id) || e), kind: 'short' });
    }
  }
  return { ok, items: [...byId.values()], errors };
}

async function pool(list, n, fn) {
  const results = new Array(list.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(n, list.length) }, async () => {
    while (next < list.length) {
      const i = next++;
      results[i] = await fn(list[i], i);
    }
  });
  await Promise.all(workers);
  return results;
}

// ---------- main ----------
async function readJson(p, fallback) {
  try { return JSON.parse(await readFile(p, 'utf8')); } catch { return fallback; }
}

async function main() {
  const cfg = await readJson(channelsPath, null);
  const channels = (cfg && Array.isArray(cfg.channels) ? cfg.channels : []).filter((c) => {
    const ok = c && CHANNEL_RE.test(c.id || '');
    if (!ok) console.warn(`! canale ignorato (id non valido): ${c && (c.name || c.id)}`);
    return ok;
  });
  if (!channels.length) {
    console.warn('! Nessun canale valido in channels.json: feed non modificato.');
    return;
  }

  const old = await readJson(outPath, { generated: null, items: [] });
  const oldItems = Array.isArray(old.items) ? old.items : [];
  const known = new Set(oldItems.map((i) => i.id));
  const byChannel = new Map(channels.map((c) => [c.id, c]));

  const results = await pool(channels, CONCURRENCY, fetchChannel);

  const merged = new Map();
  // prima i vecchi (solo dei canali ancora presenti), poi i nuovi sovrascrivono
  for (const it of oldItems) {
    if (it && VIDEO_RE.test(it.id) && byChannel.has(it.channelId)) merged.set(it.id, it);
  }
  let okCount = 0;
  const failed = [];
  results.forEach((r, i) => {
    const ch = channels[i];
    if (!r.ok) {
      failed.push(`${ch.name}: ${r.errors.join('; ')}`);
      return;
    }
    okCount++;
    for (const e of r.items) {
      const prev = merged.get(e.id);
      // se un id compare sia come short sia come video, vince "short"
      const kind = prev && prev.kind === 'short' && e.kind === 'video' && prev.channelId === ch.id ? 'short' : e.kind;
      merged.set(e.id, {
        id: e.id,
        kind,
        title: e.title,
        channel: ch.name,
        channelId: ch.id,
        topic: TOPICS.has(ch.topic) ? ch.topic : 'tech',
        lang: ch.lang === 'en' ? 'en' : 'it',
        published: e.published,
        ...(Number.isFinite(e.views) ? { views: e.views } : prev && Number.isFinite(prev.views) ? { views: prev.views } : {}),
        ...(Number.isFinite(e.likes) ? { likes: e.likes } : prev && Number.isFinite(prev.likes) ? { likes: prev.likes } : {}),
      });
    }
  });

  if (okCount === 0) {
    console.warn(`! Tutti i ${channels.length} canali sono falliti: feed.json non modificato.`);
    for (const f of failed) console.warn(`  - ${f}`);
    return;
  }

  // aggiorna nome/tema dei vecchi elementi se channels.json è cambiato
  for (const it of merged.values()) {
    const ch = byChannel.get(it.channelId);
    if (ch) {
      it.channel = ch.name;
      if (TOPICS.has(ch.topic)) it.topic = ch.topic;
    }
  }

  const cutoff = NOW - DAYS * 86400e3;
  const sorted = [...merged.values()]
    .filter((it) => Date.parse(it.published) >= cutoff)
    .sort((a, b) => Date.parse(b.published) - Date.parse(a.published));

  const counts = new Map();
  const items = [];
  for (const it of sorted) {
    const k = `${it.channelId}|${it.kind}`;
    const n = counts.get(k) || 0;
    if (n >= (it.kind === 'short' ? MAX_SHORTS : MAX_VIDEOS)) continue;
    counts.set(k, n + 1);
    items.push(it);
    if (items.length >= MAX_ITEMS) break;
  }

  const added = items.filter((i) => !known.has(i.id)).length;
  console.log(`Canali ok: ${okCount}/${channels.length}, falliti: ${failed.length}`);
  for (const f of failed) console.log(`  - ${f}`);
  console.log(`Elementi: ${items.length} (nuovi: ${added}; short: ${items.filter((i) => i.kind === 'short').length})`);

  if (JSON.stringify(items) === JSON.stringify(oldItems)) {
    console.log('feed.json invariato.');
    return;
  }
  const out = { generated: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'), items };
  await writeFile(outPath, JSON.stringify(out, null, 1) + '\n');
  console.log(`Scritto ${path.relative(process.cwd(), outPath) || outPath}.`);
}

main().catch((err) => {
  // un errore imprevisto non deve far fallire il workflow né toccare il feed
  console.warn('! Errore imprevisto, feed.json non modificato:', err && err.stack ? err.stack : err);
  process.exitCode = 0;
});
