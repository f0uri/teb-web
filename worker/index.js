/* TEB API — Cloudflare Worker (not deployed yet: waiting for a Workers token)
 *
 * STATUS, tested locally against live InnerTube on 20 Dec 2026:
 *   /api/home    OK  — 80 items from 4 topics merged, returns a continuation token
 *   /api/search  OK  — 20 items, and page 2 via ?cursor= returns the next 20
 *   /api/video   PARTIAL — title, channel, views, published work; related list is
 *                collected (10) but titles come back empty, needs one more pass
 *   /api/shorts  BROKEN — the reel_watch_sequence response nests the items in a
 *                shape this parser does not read yet; returns 0 items
 * Deploy with `wrangler deploy` (or the Workers API) once a token exists, then
 * point the app at it by replacing the Piped calls in app.js.
 */

const KEY = 'AIzaSyAO_FJ2SlqU8Q4STEHLGCilw_Y9_11qcW8';
const ORIGIN = 'https://www.youtube.com';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
  'Access-Control-Allow-Headers': 'content-type',
  'Access-Control-Max-Age': '86400'
};

function ctx(hl, gl) {
  return {
    client: {
      clientName: 'WEB',
      clientVersion: '2.20241201.00.00',
      hl: hl || 'ar',
      gl: gl || 'MA',
      originalUrl: 'https://www.youtube.com/',
      platform: 'DESKTOP'
    }
  };
}

async function innertube(path, body) {
  const r = await fetch(ORIGIN + '/youtubei/v1/' + path + '?key=' + KEY + '&prettyPrint=false', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'User-Agent': UA,
      'Accept-Language': 'ar,en;q=0.8',
      'Origin': ORIGIN,
      'Referer': ORIGIN + '/'
    },
    body: JSON.stringify(body)
  });
  if (!r.ok) throw new Error('innertube ' + r.status);
  return r.json();
}

/* ---------- parsing ---------- */

function txt(node) {
  if (!node) return '';
  if (typeof node.simpleText === 'string') return node.simpleText;
  if (Array.isArray(node.runs)) return node.runs.map(function (r) { return r.text || ''; }).join('');
  return '';
}

function seconds(s) {
  if (!s) return -1;
  const p = String(s).split(':').map(Number);
  if (p.some(isNaN)) return -1;
  if (p.length === 3) return p[0] * 3600 + p[1] * 60 + p[2];
  if (p.length === 2) return p[0] * 60 + p[1];
  return -1;
}

function walk(node, out) {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) {
    for (const v of node) walk(v, out);
    return out;
  }
  if (node.videoRenderer) out.push({ kind: 'v', d: node.videoRenderer });
  if (node.compactVideoRenderer) out.push({ kind: 'v', d: node.compactVideoRenderer });
  if (node.reelItemWatchResponse) out.push({ kind: 'ri', d: node.reelItemWatchResponse });
  if (node.reelItemRenderer) out.push({ kind: 'r', d: node.reelItemRenderer });
  if (node.shortsLockupViewModel) out.push({ kind: 's', d: node.shortsLockupViewModel });
  if (node.lockupViewModel) out.push({ kind: 'l', d: node.lockupViewModel });
  for (const k in node) {
    if (k === 'videoRenderer' || k === 'reelItemRenderer' || k === 'shortsLockupViewModel') continue;
    walk(node[k], out);
  }
  return out;
}

function fromVideoRenderer(d) {
  if (!d || !d.videoId) return null;
  const badge = (d.badges || []).map(function (b) { return b.metadataBadgeRenderer && b.metadataBadgeRenderer.label; }).join(' ');
  const overlay = (d.thumbnailOverlays || []).map(function (o) {
    return o.thumbnailOverlayTimeStatusRenderer ? o.thumbnailOverlayTimeStatusRenderer.style : '';
  }).join(' ');
  const thumbs = (d.thumbnail && d.thumbnail.thumbnails) || [];
  const thumb = thumbs.length ? thumbs[Math.min(2, thumbs.length - 1)].url : '';
  return {
    id: d.videoId,
    title: txt(d.title),
    channel: txt(d.ownerText) || txt(d.longBylineText),
    channelId: (d.ownerText && d.ownerText.runs && d.ownerText.runs[0] && d.ownerText.runs[0].navigationEndpoint &&
      d.ownerText.runs[0].navigationEndpoint.browseEndpoint &&
      d.ownerText.runs[0].navigationEndpoint.browseEndpoint.browseId) || '',
    views: txt(d.viewCountText) || txt(d.shortViewCountText),
    published: txt(d.publishedTimeText),
    duration: seconds(txt(d.lengthText)),
    live: badge.indexOf('LIVE') >= 0 || overlay.indexOf('LIVE') >= 0,
    thumb: thumb,
    short: overlay.indexOf('SHORTS') >= 0
  };
}

function fromReel(d) {
  if (!d || !d.videoId) return null;
  const thumbs = (d.thumbnail && d.thumbnail.thumbnails) || [];
  const thumb = thumbs.length ? thumbs[thumbs.length - 1].url : '';
  return {
    id: d.videoId,
    title: txt(d.headline) || txt(d.title),
    channel: '',
    channelId: '',
    views: txt(d.viewCountText),
    published: '',
    duration: -1,
    live: false,
    thumb: thumb,
    short: true
  };
}

function fromLockup(d) {
  if (!d || !d.contentId) return null;
  if (d.contentType && d.contentType !== 'LOCKUP_CONTENT_TYPE_VIDEO') return null;
  const md = (d.metadata && d.metadata.lockupMetadataViewModel) || {};
  const title = (md.title && md.title.content) || '';
  const parts = [];
  (((md.metadata || {}).metadataRows) || []).forEach(function (r) {
    ((r.metadataParts) || []).forEach(function (p) {
      if (p.text && p.text.content) parts.push(p.text.content);
    });
  });
  const clean = function (x) {
    return String(x || '').split(' - ')[0].replace(/\u062a\u0634\u063a\u064a\u0644 \u0641\u064a\u062f\u064a\u0648 Shorts/g, '').trim();
  };
  const srcs = ((((d.contentImage || {}).thumbnailViewModel || {}).image) || {}).sources || [];
  const thumb = srcs.length ? srcs[srcs.length - 1].url : '';
  let duration = -1;
  const overlays = JSON.stringify(((d.contentImage || {}).thumbnailViewModel || {}).overlays || '');
  const m = /"(\d{1,2}:\d{2}(?::\d{2})?)"/.exec(overlays);
  if (m) duration = seconds(m[1]);
  return {
    id: d.contentId,
    title: title,
    channel: clean(parts[0]),
    channelId: findChannelId(d),
    views: clean(parts[1]),
    published: clean(parts[2]),
    duration: duration,
    live: false,
    thumb: thumb,
    short: false
  };
}

function fromReelItem(d) {
  const ep = d.reelWatchEndpoint || (d.playerResponse && null);
  const header = d.reelPlayerHeaderRenderer || {};
  const id = (ep && ep.videoId) || (d.playerResponse && d.playerResponse.videoDetails && d.playerResponse.videoDetails.videoId) || '';
  if (!id) return null;
  const thumbs = (ep && ep.thumbnail && ep.thumbnail.thumbnails) || [];
  return {
    id: id,
    title: txt(header.reelTitleText) || (d.playerResponse && d.playerResponse.videoDetails && d.playerResponse.videoDetails.title) || '',
    channel: txt(header.channelTitleText) || '',
    channelId: '',
    views: txt(header.viewCountText),
    published: '',
    duration: -1,
    live: false,
    thumb: thumbs.length ? thumbs[thumbs.length - 1].url : '',
    short: true
  };
}

function fromShortsLockup(d) {
  const ep = (d.onTap && d.onTap.innertubeCommand && d.onTap.innertubeCommand.reelWatchEndpoint) || {};
  const id = (ep.videoId) || (d.entityId || '').replace('shorts-shelf-item-', '');
  if (!id) return null;
  const thumbs = (ep.thumbnail && ep.thumbnail.thumbnails) || [];
  const thumb = thumbs.length ? thumbs[thumbs.length - 1].url : '';
  const acc = d.accessibilityText || '';
  const bits = acc.split(/\u060C|,/).map(function (x) { return x.trim(); }).filter(Boolean);
  let title = bits.length ? bits[0] : '';
  let views = '';
  for (let i = 1; i < bits.length; i++) {
    if (/مشاهدة|views/.test(bits[i])) { views = bits[i]; break; }
  }
  title = title.replace(/\s*[-–]\s*$/, '');
  views = String(views || '').split(' - ')[0].replace(/\u062a\u0634\u063a\u064a\u0644 \u0641\u064a\u062f\u064a\u0648 Shorts/g, '').trim();
  title = String(title || '').split(' - ')[0].trim();
  return {
    id: id,
    title: title,
    channel: '',
    channelId: '',
    views: views,
    published: '',
    duration: -1,
    live: false,
    thumb: thumb,
    short: true
  };
}

function collect(json) {
  const seen = Object.create(null);
  const items = [];
  walk(json, []).forEach(function (n) {
    let v = null;
    if (n.kind === 'v') v = fromVideoRenderer(n.d);
    else if (n.kind === 'l') v = fromLockup(n.d);
    else if (n.kind === 'ri') v = fromReelItem(n.d);
    else if (n.kind === 'r') v = fromReel(n.d);
    else if (n.kind === 's') v = fromShortsLockup(n.d);
    if (!v || seen[v.id]) return;
    seen[v.id] = 1;
    items.push(v);
  });
  return items;
}

function findToken(json) {
  let token = '';
  (function dig(n) {
    if (token || !n || typeof n !== 'object') return;
    if (n.continuationCommand && n.continuationCommand.token) { token = n.continuationCommand.token; return; }
    for (const k in n) dig(n[k]);
  })(json);
  return token;
}

/* ---------- feed building ---------- */

const TOPICS = [
  'أغاني عربية', 'ألعاب', 'تقنية', 'رياضة', 'قرآن كريم',
  'وصفات طبخ', 'كوميديا', 'أفلام', 'وثائقيات', 'تعلم البرمجة'
];

function searchBody(q, continuation, hl, gl, params) {
  const b = { context: ctx(hl, gl) };
  if (continuation) b.continuation = continuation;
  else { b.query = q; b.params = params || 'EgIQAQ%3D%3D'; } // default: videos only
  return b;
}

async function home(cursor, env, hl, gl, seed) {
  if (cursor) {
    const j = await innertube('search', searchBody(null, cursor, hl, gl));
    return { items: collect(j), next: findToken(j) };
  }
  // first page: a few topics in parallel, interleaved, so the feed has body.
  // the seed rotates which topics, so a refresh is not the same feed again
  const rot = Math.abs(seed || 0) % TOPICS.length;
  const ordered = TOPICS.slice(rot).concat(TOPICS.slice(0, rot));
  const picks = ordered.slice(0, 4);
  const pages = await Promise.all(picks.map(function (q) {
    return innertube('search', searchBody(q, null, hl, gl)).then(function (j) {
      return { items: collect(j), token: findToken(j) };
    }).catch(function () { return { items: [], token: '' }; });
  }));
  const out = [];
  const seen = Object.create(null);
  const max = Math.max.apply(null, pages.map(function (p) { return p.items.length; }).concat([0]));
  for (let i = 0; i < max; i++) {
    pages.forEach(function (p) {
      const v = p.items[i];
      if (v && !seen[v.id]) { seen[v.id] = 1; out.push(v); }
    });
  }
  return { items: out, next: pages[0] ? pages[0].token : '', tokens: pages.map(function (p) { return p.token; }) };
}

async function search(q, cursor, hl, gl, params) {
  const j = await innertube('search', searchBody(q, cursor, hl, gl, params));
  return { items: collect(j), next: findToken(j) };
}

const SHORTS_Q = ['#shorts', 'شورتس', 'تيك توك', 'funny shorts', 'satisfying', 'ميمز عربية', 'shorts dance', 'shorts cooking'];

async function shorts(cursor, hl, gl) {
  const start = Math.max(0, parseInt(cursor, 10) || 0);
  const batch = SHORTS_Q.slice(start, start + 2);
  if (!batch.length) return { items: [], next: '' };
  const pages = await Promise.all(batch.map(function (q) {
    return innertube('search', { context: ctx(hl, gl), query: q }).catch(function () { return null; });
  }));
  const out = [];
  const seen = Object.create(null);
  pages.forEach(function (j) {
    if (!j) return;
    collect(j).forEach(function (v) {
      if (!v || !v.short || seen[v.id]) return;
      seen[v.id] = 1;
      out.push(v);
    });
  });
  const next = start + 2 < SHORTS_Q.length ? String(start + 2) : '';
  return { items: out, next: next };
}

async function video(id, hl, gl) {
  const j = await innertube('next', { context: ctx(hl, gl), videoId: id });
  let title = '', views = '', published = '', channel = '', channelId = '', avatar = '', likes = '';
  const results = j.contents && j.contents.twoColumnWatchNextResults && j.contents.twoColumnWatchNextResults.results;
  const primary = results && results.results && results.results.contents || [];
  primary.forEach(function (c) {
    if (c.videoPrimaryInfoRenderer) {
      title = txt(c.videoPrimaryInfoRenderer.title);
      const vc = c.videoPrimaryInfoRenderer.viewCount && c.videoPrimaryInfoRenderer.viewCount.videoViewCountRenderer;
      if (vc) { views = txt(vc.viewCount); published = txt(vc.publishDate) || txt(c.videoPrimaryInfoRenderer.dateText); }
    }
    if (c.videoSecondaryInfoRenderer) {
      const owner = c.videoSecondaryInfoRenderer.owner;
      if (owner && owner.videoOwnerRenderer) {
        channel = txt(owner.videoOwnerRenderer.title);
        const th = owner.videoOwnerRenderer.thumbnail && owner.videoOwnerRenderer.thumbnail.thumbnails;
        avatar = th && th.length ? th[0].url : '';
        const nav = owner.videoOwnerRenderer.navigationEndpoint;
        channelId = (nav && nav.browseEndpoint && nav.browseEndpoint.browseId) || '';
      }
      const likeBtn = (c.videoSecondaryInfoRenderer.actions || [])
        .map(function (a) { return a.likeButtonRenderer; })
        .filter(Boolean)[0];
      if (likeBtn) likes = txt(likeBtn.likeCountText);
    }
  });
  const related = collect(j).filter(function (v) { return v.id !== id; });
  return { id: id, title: title, views: views, published: published, channel: channel, channelId: channelId, avatar: avatar, likes: likes, related: related.slice(0, 20) };
}


/* ---------- channel, comments, uploads, search filters ---------- */

function findChannelId(node) {
  let out = '';
  (function dig(n) {
    if (out || !n || typeof n !== 'object') return;
    if (n.browseEndpoint && n.browseEndpoint.browseId && /^UC[\w-]{20,}$/.test(n.browseEndpoint.browseId)) {
      out = n.browseEndpoint.browseId;
      return;
    }
    for (const k in n) dig(n[k]);
  })(node);
  return out;
}

function channelIdOf(item) {
  return item && item.channelId ? item.channelId : '';
}

async function channel(id, name, cursor, hl, gl) {
  let cid = id || '';
  if (!cid && name) {
    const sr = await innertube('search', { context: ctx(hl, gl), query: name });
    let found = '';
    (function dig(n) {
      if (found || !n || typeof n !== 'object') return;
      if (n.channelRenderer && n.channelRenderer.channelId) { found = n.channelRenderer.channelId; return; }
      for (const k in n) dig(n[k]);
    })(sr);
    cid = found;
  }
  if (!cid) return { error: 'channel not found' };

  const j = await innertube('browse', cursor
    ? { context: ctx(hl, gl), continuation: cursor }
    : { context: ctx(hl, gl), browseId: cid, params: 'EgZ2aWRlb3PyBgQKAjoA' });

  let header = { id: cid, title: '', handle: '', subs: '', avatar: '', banner: '', description: '' };
  if (!cursor) {
    const meta = j.metadata && j.metadata.channelMetadataRenderer;
    if (meta) {
      header.title = meta.title || '';
      header.description = (meta.description || '').slice(0, 300);
      const th = meta.avatar && meta.avatar.thumbnails;
      header.avatar = th && th.length ? th[th.length - 1].url : '';
      const bn = meta.banner && meta.banner.thumbnails;
      header.banner = bn && bn.length ? bn[bn.length - 1].url : '';
    }
    (function dig(n) {
      if (!n || typeof n !== 'object') return;
      if (n.pageHeaderViewModel && !header.subs) {
        const rows = (((n.pageHeaderViewModel.metadata || {}).contentMetadataViewModel || {}).metadataRows) || [];
        rows.forEach(function (r) {
          ((r.metadataParts) || []).forEach(function (pt) {
            const t = pt.text && pt.text.content;
            if (t && /\u0645\u0634\u062a\u0631\u0643|subscriber/i.test(t)) header.subs = t;
            if (t && t.charAt(0) === '@') header.handle = t;
          });
        });
      }
      for (const k in n) dig(n[k]);
    })(j);
  }

  const items = collect(j).filter(function (v) { return v.id !== cid; });
  items.forEach(function (v) { if (!v.channelId) v.channelId = cid; });
  return { channel: header, items: items, next: findToken(j) };
}

function findCommentsToken(json) {
  let best = '', fallback = '';
  (function dig(n, path) {
    if (!n || typeof n !== 'object') return;
    if (n.continuationCommand && n.continuationCommand.token) {
      if (/comment/i.test(path) && !best) best = n.continuationCommand.token;
      if (/engagementPanel/i.test(path) && !fallback) fallback = n.continuationCommand.token;
    }
    for (const k in n) dig(n[k], path + '.' + k);
  })(json, '');
  return best || fallback;
}

function pickText(node, key) {
  let out = '';
  (function dig(n) {
    if (out || !n || typeof n !== 'object') return;
    if (n[key]) {
      const t = n[key];
      if (typeof t.simpleText === 'string') { out = t.simpleText; return; }
      if (Array.isArray(t.runs)) { out = t.runs.map(function (r) { return r.text || ''; }).join(''); return; }
      if (typeof t.content === 'string') { out = t.content; return; }
    }
    for (const k in n) dig(n[k]);
  })(node);
  return out;
}

function parseComments(json) {
  const out = [];
  const seen = Object.create(null);
  (function dig(n) {
    if (!n || typeof n !== 'object') return;
    if (Array.isArray(n)) { n.forEach(dig); return; }
    if (n.commentEntityPayload) {
      const e = n.commentEntityPayload;
      const author = (e.author && e.author.displayName) || '';
      const text = (e.properties && e.properties.content && e.properties.content.content) || '';
      const when = (e.properties && e.properties.publishedTime && e.properties.publishedTime.content) || '';
      const likes = (e.toolbar && (e.toolbar.likeCountNotliked || e.toolbar.likeCountLiked)) || '';
      const avatar = (e.author && e.author.avatarThumbnailUrl) || '';
      const key = author + '|' + text.slice(0, 40);
      if (text && !seen[key]) {
        seen[key] = 1;
        out.push({ author: author, text: String(text).slice(0, 1200), likes: String(likes || ''), when: String(when || ''), avatar: avatar });
      }
    } else if (n.commentThreadRenderer) {
      const c = n.commentThreadRenderer;
      const author = pickText(c, 'authorText');
      const text = pickText(c, 'contentText');
      const likes = pickText(c, 'voteCount') || pickText(c, 'likeCountNotliked');
      const when = pickText(c, 'publishedTimeText');
      const key = author + '|' + text.slice(0, 40);
      if (text && !seen[key]) {
        seen[key] = 1;
        out.push({ author: author || '', text: text.slice(0, 1200), likes: likes || '', when: when || '', avatar: '' });
      }
    }
    for (const k in n) dig(n[k]);
  })(json);
  return out;
}

async function comments(id, cursor, hl, gl) {
  let token = cursor || '';
  if (!token) {
    const nx = await innertube('next', { context: ctx(hl, gl), videoId: id });
    token = findCommentsToken(nx);
    if (!token) return { items: [], next: '', count: '' };
  }
  const j = await innertube('next', { context: ctx(hl, gl), continuation: token });
  const items = parseComments(j);
  const next = findToken(j);
  return { items: items, next: next, count: '' };
}

async function uploads(cid) {
  const r = await fetch('https://www.youtube.com/feeds/videos.xml?channel_id=' + encodeURIComponent(cid), {
    headers: { 'User-Agent': UA }
  });
  if (!r.ok) return { items: [] };
  const xml = await r.text();
  const entries = xml.split('<entry>').slice(1);
  const items = entries.map(function (e) {
    const id = (/<yt:videoId>([^<]+)<\/yt:videoId>/.exec(e) || [])[1] || '';
    const title = (/<title>([\s\S]*?)<\/title>/.exec(e) || [])[1] || '';
    const published = (/<published>([^<]+)<\/published>/.exec(e) || [])[1] || '';
    const channel = (/<name>([\s\S]*?)<\/name>/.exec(e) || [])[1] || '';
    return {
      id: id,
      title: title.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'"),
      channel: channel.replace(/&amp;/g, '&'),
      channelId: cid,
      views: '',
      published: published ? published.slice(0, 10) : '',
      duration: -1,
      live: false,
      thumb: id ? 'https://i.ytimg.com/vi/' + id + '/mqdefault.jpg' : '',
      short: false,
      at: published ? Date.parse(published) : 0
    };
  }).filter(function (v) { return v.id; });
  return { items: items };
}

function vint(n) {
  const b = [];
  let v = n;
  while (v > 127) { b.push((v & 127) | 128); v = Math.floor(v / 128); }
  b.push(v);
  return b;
}

function searchParams(sort, date, dur) {
  const inner = [];
  if (date) inner.push(8, date);
  inner.push(16, 1);
  if (dur) inner.push(24, dur);
  const out = [];
  if (sort) out.push(8, sort);
  out.push(18, inner.length);
  const bytes = out.concat(inner);
  let bin = '';
  bytes.forEach(function (b) { bin += String.fromCharCode(b); });
  return btoa(bin);
}


/* ---------- Google OAuth (phase 2) ----------
 * The browser never sees a Google token. It gets a random session id, and the
 * refresh token lives in KV under that id. Every authenticated call re-mints an
 * access token here.
 */

const SCOPES = 'openid email profile https://www.googleapis.com/auth/youtube.force-ssl';
const APP_RETURN = 'https://f0uri.github.io/teb-web/#/auth';

function b64url(buf) {
  let s = '';
  const bytes = new Uint8Array(buf);
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function randomId(n) {
  const a = new Uint8Array(n || 24);
  crypto.getRandomValues(a);
  return b64url(a.buffer);
}

function redirect(url) {
  return new Response(null, { status: 302, headers: { Location: url } });
}

function jsonErr(code, msg) {
  return new Response(JSON.stringify({ error: msg }), {
    status: code,
    headers: Object.assign({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, CORS)
  });
}

function authConfig(env) {
  var store = null;
  if (env.AUTH) {
    store = {
      async put(k, v) { await env.AUTH.put(k, v, { expirationTtl: 60 * 60 * 24 * 30 }); },
      async get(k) { return await env.AUTH.get(k); },
      async del(k) { await env.AUTH.delete(k); }
    };
  } else if (env.SESSIONS) {
    store = {
      async put(k, v) { await env.SESSIONS.get(env.SESSIONS.idFromName(k)).fetch('https://do/put', { method: 'PUT', body: v }); },
      async get(k) { const r = await env.SESSIONS.get(env.SESSIONS.idFromName(k)).fetch('https://do/get'); return r.ok ? await r.text() : null; },
      async del(k) { await env.SESSIONS.get(env.SESSIONS.idFromName(k)).fetch('https://do/del', { method: 'DELETE' }); }
    };
  }
  return { id: env.GOOGLE_CLIENT_ID || '', secret: env.GOOGLE_CLIENT_SECRET || '', store: store };
}

export class Sessions {
  constructor(state) { this.state = state; }
  async fetch(req) {
    const u = new URL(req.url);
    if (req.method === 'PUT') {
      await this.state.storage.put('sess', await req.text());
      return new Response('ok');
    }
    if (req.method === 'DELETE') {
      await this.state.storage.deleteAll();
      return new Response('ok');
    }
    const v = await this.state.storage.get('sess');
    return v ? new Response(v) : new Response('', { status: 404 });
  }
}

async function hmac(secret, msg) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(msg));
  return b64url(sig);
}

async function makeState(secret) {
  const ts = String(Date.now());
  return ts + '.' + (await hmac(secret, 'teb-state:' + ts));
}

async function checkState(secret, state) {
  const parts = String(state || '').split('.');
  if (parts.length !== 2) return false;
  const ts = parseInt(parts[0], 10);
  if (!ts || Date.now() - ts > 60 * 60 * 1000) return false;
  const want = await hmac(secret, 'teb-state:' + ts);
  if (want.length !== parts[1].length) return false;
  let diff = 0;
  for (let i = 0; i < want.length; i++) diff |= want.charCodeAt(i) ^ parts[1].charCodeAt(i);
  return diff === 0;
}

async function authStart(url, env) {
  const cfg = authConfig(env);
  if (!cfg.id || !cfg.secret) return jsonErr(503, 'oauth not configured');
  const state = await makeState(cfg.secret);
  const redirectUri = url.origin + '/api/auth/callback';
  const u = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  u.searchParams.set('client_id', cfg.id);
  u.searchParams.set('redirect_uri', redirectUri);
  u.searchParams.set('response_type', 'code');
  u.searchParams.set('scope', SCOPES);
  u.searchParams.set('access_type', 'offline');
  u.searchParams.set('prompt', 'consent');
  u.searchParams.set('include_granted_scopes', 'true');
  u.searchParams.set('state', state);
  return redirect(u.toString());
}

async function authCallback(url, env) {
  const cfg = authConfig(env);
  if (!cfg.id || !cfg.secret) return jsonErr(503, 'oauth not configured');
  const state = url.searchParams.get('state') || '';
  const code = url.searchParams.get('code') || '';
  const err = url.searchParams.get('error') || '';

  if (err) return redirect(APP_RETURN + '?error=' + encodeURIComponent(err));
  if (!state || !code) return redirect(APP_RETURN + '?error=incomplete');
  if (!(await checkState(cfg.secret, state))) return redirect(APP_RETURN + '?error=state_expired');

  const redirectUri = url.origin + '/api/auth/callback';
  const body = new URLSearchParams({
    code: code,
    client_id: cfg.id,
    client_secret: cfg.secret,
    redirect_uri: redirectUri,
    grant_type: 'authorization_code'
  });
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString()
  });
  const tok = await r.json();
  if (!r.ok || !tok.refresh_token) {
    return redirect(APP_RETURN + '?error=' + encodeURIComponent(tok.error || 'exchange_failed'));
  }

  if (!cfg.store) return jsonErr(503, 'session store not configured');
  const sid = randomId(24);
  await cfg.store.put(sid, JSON.stringify({
    refresh: tok.refresh_token,
    scope: tok.scope || '',
    created: Date.now()
  }));

  return redirect(APP_RETURN + '?sid=' + encodeURIComponent(sid));
}

async function accessToken(cfg, sid) {
  const raw = await cfg.store.get(sid);
  if (!raw) return { error: 'no session' };
  let sess;
  try { sess = JSON.parse(raw); } catch (e) { return { error: 'bad session' }; }
  const body = new URLSearchParams({
    client_id: cfg.id,
    client_secret: cfg.secret,
    refresh_token: sess.refresh,
    grant_type: 'refresh_token'
  });
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString()
  });
  const j = await r.json();
  if (!r.ok || !j.access_token) return { error: j.error || 'refresh_failed' };
  return { token: j.access_token, sess: sess };
}

async function authMe(url, env) {
  const cfg = authConfig(env);
  if (!cfg.store) return jsonErr(503, 'oauth not configured');
  const sid = url.searchParams.get('sid') || '';
  if (!sid) return jsonErr(401, 'no session');
  const raw = await cfg.store.get(sid);
  if (!raw) return jsonErr(401, 'no session');
  let sess = null;
  try { sess = JSON.parse(raw); } catch (e) { return jsonErr(401, 'no session'); }
  if (sess.prof && Date.now() - (sess.profAt || 0) < 10 * 60 * 1000) {
    return new Response(JSON.stringify(sess.prof), {
      headers: Object.assign({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, CORS)
    });
  }
  const t = await accessToken(cfg, sid);
  if (!t.token) return jsonErr(401, t.error);
  const r = await fetch('https://www.googleapis.com/youtube/v3/channels?part=snippet,statistics&mine=true', {
    headers: { Authorization: 'Bearer ' + t.token }
  });
  const j = await r.json();
  const item = (j.items && j.items[0]) || null;
  const out = item
    ? {
        signedIn: true,
        channelId: item.id,
        title: (item.snippet && item.snippet.title) || '',
        avatar: (item.snippet && item.snippet.thumbnails && item.snippet.thumbnails.default && item.snippet.thumbnails.default.url) || '',
        subs: (item.statistics && item.statistics.subscriberCount) || ''
      }
    : { signedIn: false };
  sess.prof = out;
  sess.profAt = Date.now();
  await cfg.store.put(sid, JSON.stringify(sess));
  return new Response(JSON.stringify(out), {
    headers: Object.assign({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, CORS)
  });
}

async function authLogout(url, env) {
  const cfg = authConfig(env);
  if (!cfg.store) return jsonErr(503, 'oauth not configured');
  const sid = url.searchParams.get('sid') || '';
  if (!sid) return jsonErr(401, 'no session');
  const raw = await cfg.store.get(sid);
  if (raw) {
    try {
      const sess = JSON.parse(raw);
      await fetch('https://oauth2.googleapis.com/revoke?token=' + encodeURIComponent(sess.refresh), { method: 'POST' });
    } catch (e) {}
    await cfg.store.del(sid);
  }
  return new Response(JSON.stringify({ ok: true }), {
    headers: Object.assign({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, CORS)
  });
}


/* ---------- signed-in YouTube Data API ---------- */

async function ytApi(cfg, sid, path, opts) {
  const t = await accessToken(cfg, sid);
  if (!t.token) return { error: t.error || 'no token' };
  const r = await fetch('https://www.googleapis.com/youtube/v3/' + path, Object.assign({
    headers: Object.assign({ Authorization: 'Bearer ' + t.token }, (opts && opts.headers) || {})
  }, opts || {}));
  const text = await r.text();
  let j = null;
  try { j = text ? JSON.parse(text) : {}; } catch (e) { j = { raw: text }; }
  if (!r.ok) return { error: (j.error && j.error.message) || ('api ' + r.status) };
  return { data: j };
}

function channelFromSub(item) {
  const sn = item.snippet || {};
  const th = sn.thumbnails || {};
  const av = (th.default && th.default.url) || (th.medium && th.medium.url) || '';
  return { id: sn.resourceId ? sn.resourceId.channelId : (sn.channelId || ''), title: sn.title || '', avatar: av, at: Date.parse(sn.publishedAt || '') || 0 };
}

async function mySubscriptions(cfg, sid) {
  const r = await ytApi(cfg, sid, 'subscriptions?part=snippet&mine=true&maxResults=50&order=alphabetical');
  if (r.error) return { error: r.error };
  const subsItems = (r.data.items || []).map(channelFromSub);
  return { items: subsItems, total: (r.data.pageInfo && r.data.pageInfo.totalResults != null) ? r.data.pageInfo.totalResults : subsItems.length };
}

async function myPlaylists(cfg, sid) {
  const r = await ytApi(cfg, sid, 'playlists?part=snippet,contentDetails&mine=true&maxResults=50');
  if (r.error) return { error: r.error };
  const items = (r.data.items || []).map(function (p) {
    const th = (p.snippet.thumbnails || {});
    return {
      id: p.id,
      title: p.snippet.title || '',
      count: (p.contentDetails && p.contentDetails.itemCount) || 0,
      thumb: (th.medium && th.medium.url) || (th.default && th.default.url) || ''
    };
  });
  return { items: items };
}

async function playlistItems(cfg, sid, pid) {
  const r = await ytApi(cfg, sid, 'playlistItems?part=snippet,contentDetails&playlistId=' + encodeURIComponent(pid) + '&maxResults=50');
  if (r.error) return { error: r.error };
  const items = (r.data.items || []).map(function (it) {
    const sn = it.snippet || {};
    const vid = (sn.resourceId && sn.resourceId.videoId) || '';
    const th = sn.thumbnails || {};
    return {
      id: vid,
      title: sn.title || '',
      channel: sn.videoOwnerChannelTitle || '',
      channelId: sn.videoOwnerChannelId || '',
      views: '',
      published: '',
      duration: -1,
      live: false,
      thumb: (th.medium && th.medium.url) || (th.default && th.default.url) || ('https://i.ytimg.com/vi/' + vid + '/mqdefault.jpg'),
      short: false
    };
  }).filter(function (v) { return v.id; });
  return { items: items };
}

async function rate(cfg, sid, video, rating) {
  const r = await ytApi(cfg, sid, 'videos/rate?id=' + encodeURIComponent(video) + '&rating=' + encodeURIComponent(rating), { method: 'POST' });
  if (r.error) return { error: r.error };
  return { ok: true, rating: rating };
}

async function postComment(cfg, sid, video, text) {
  const body = JSON.stringify({ snippet: { videoId: video, topLevelComment: { snippet: { textOriginal: text } } } });
  const r = await ytApi(cfg, sid, 'commentThreads?part=snippet', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: body
  });
  if (r.error) return { error: r.error };
  return { ok: true };
}

async function setSubscription(cfg, sid, channel, on) {
  if (on) {
    const body = JSON.stringify({ snippet: { resourceId: { kind: 'youtube#channel', channelId: channel } } });
    const r = await ytApi(cfg, sid, 'subscriptions?part=snippet', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: body });
    if (r.error) return { error: r.error };
    return { ok: true, subscribed: true };
  }
  const list = await ytApi(cfg, sid, 'subscriptions?part=id&mine=true&forChannelId=' + encodeURIComponent(channel));
  if (list.error) return { error: list.error };
  const first = (list.data.items || [])[0];
  if (!first) return { ok: true, subscribed: false };
  const del = await ytApi(cfg, sid, 'subscriptions?id=' + encodeURIComponent(first.id), { method: 'DELETE' });
  if (del.error) return { error: del.error };
  return { ok: true, subscribed: false };
}

/* ---------- http ---------- */

function json(data, maxAge, noStore) {
  return new Response(JSON.stringify(data), {
    headers: Object.assign({
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': noStore ? 'no-store, max-age=0' : 'public, max-age=' + (maxAge || 300) + ', s-maxage=' + (maxAge || 300),
      'x-teb-cache': 'miss'
    }, CORS)
  });
}

function cacheStore() {
  try {
    return (typeof caches !== 'undefined' && caches.default) ? caches.default : null;
  } catch (e) { return null; }
}

async function cached(req, ctx2, data, maxAge, noStore) {
  const res = json(data, maxAge, noStore);
  const store = cacheStore();
  if (!noStore && maxAge > 0 && store) {
    try {
      const p = store.put(req, res.clone());
      if (p && p.catch) p.catch(function () {});
      if (ctx2 && ctx2.waitUntil) ctx2.waitUntil(p);
    } catch (e) {}
  }
  return res;
}

export default {
  async fetch(req, env, ctx2) {
    const url = new URL(req.url);
    if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });

    const noStore = url.searchParams.has('r');
    const store = cacheStore();
    if (store && req.method === 'GET' && !noStore && url.pathname !== '/api/health') {
      try {
        const hit = await store.match(req);
        if (hit) {
          const out = new Response(hit.body, { status: 200, headers: new Headers(hit.headers) });
          out.headers.set('x-teb-cache', 'hit');
          return out;
        }
      } catch (e) {}
    }

    const hl = url.searchParams.get('hl') || 'ar';
    const gl = url.searchParams.get('gl') || 'MA';
    const cursor = url.searchParams.get('cursor') || '';
    const nocache = url.searchParams.has('r');
    const seed = parseInt(url.searchParams.get('seed') || '0', 10) || 0;
    const path = url.pathname.replace(/\/+$/, '');

    try {
      if (path === '/api/home') return cached(req, ctx2, await home(cursor, env, hl, gl, seed), 300, nocache);
      if (path === '/api/search') {
        const q = url.searchParams.get('q') || '';
        if (!q) return json({ items: [], next: '' });
        const sort = parseInt(url.searchParams.get('sort') || '0', 10) || 0;
        const date = parseInt(url.searchParams.get('date') || '0', 10) || 0;
        const dur = parseInt(url.searchParams.get('dur') || '0', 10) || 0;
        const params = (sort || date || dur) ? searchParams(sort, date, dur) : '';
        return cached(req, ctx2, await search(q, cursor, hl, gl, params), 600, nocache);
      }
      if (path === '/api/channel') {
        const cid = url.searchParams.get('id') || '';
        const cname = url.searchParams.get('name') || '';
        if (!cid && !cname) return json({ error: 'no channel' }, 0);
        return cached(req, ctx2, await channel(cid, cname, cursor, hl, gl), 900, nocache);
      }
      if (path === '/api/comments') {
        const vid = url.searchParams.get('id') || '';
        if (!/^[A-Za-z0-9_-]{6,}$/.test(vid)) return json({ items: [], next: '' }, 0);
        return cached(req, ctx2, await comments(vid, cursor, hl, gl), 600, nocache);
      }
      if (path === '/api/uploads') {
        const uc = url.searchParams.get('channel') || '';
        if (!/^UC[\w-]{20,}$/.test(uc)) return json({ items: [] }, 0);
        return cached(req, ctx2, await uploads(uc), 600, nocache);
      }
      if (path === '/api/shorts') return cached(req, ctx2, await shorts(cursor, hl, gl), 300, nocache);
      if (path === '/api/related') {
        const rid = url.searchParams.get('id') || '';
        if (!/^[A-Za-z0-9_-]{6,}$/.test(rid)) return json({ items: [] }, 0);
        const jr = await innertube('next', { context: ctx(hl, gl), videoId: rid });
        const rel = collect(jr).filter(function (v) { return v.id !== rid; }).slice(0, 20);
        return cached(req, ctx2, { items: rel }, 1800, nocache);
      }
      if (path === '/api/video') {
        const id = url.searchParams.get('id') || '';
        if (!/^[A-Za-z0-9_-]{6,}$/.test(id)) return json({ error: 'bad id' }, 0);
        return cached(req, ctx2, await video(id, hl, gl), 1800, nocache);
      }
      if (path === '/api/health') return json({ ok: true, at: new Date().toISOString() }, 0);
      if (path === '/api/auth/start') return authStart(url, env);
      if (path === '/api/auth/callback') return authCallback(url, env);
      if (path === '/api/auth/me') return authMe(url, env);
      if (path === '/api/auth/logout') return authLogout(url, env);
      if (path.indexOf('/api/me/') === 0) {
        const cfg = authConfig(env);
        if (!cfg.store) return jsonErr(503, 'oauth not configured');
        const sid = url.searchParams.get('sid') || '';
        if (!sid) return jsonErr(401, 'no session');
        const sub = path.slice('/api/me/'.length);
        if (sub === 'subscriptions') return cached(req, ctx2, await mySubscriptions(cfg, sid), 300, true);
        if (sub === 'playlists') return cached(req, ctx2, await myPlaylists(cfg, sid), 300, true);
        if (sub === 'playlist') return cached(req, ctx2, await playlistItems(cfg, sid, url.searchParams.get('id') || ''), 120, true);
        if (sub === 'like' && req.method === 'POST') return cached(req, ctx2, await rate(cfg, sid, url.searchParams.get('video') || '', url.searchParams.get('rating') || 'like'), 0, true);
        if (sub === 'comment' && req.method === 'POST') return cached(req, ctx2, await postComment(cfg, sid, url.searchParams.get('video') || '', url.searchParams.get('text') || ''), 0, true);
        if (sub === 'subscribe' && req.method === 'POST') return cached(req, ctx2, await setSubscription(cfg, sid, url.searchParams.get('channel') || '', url.searchParams.get('on') === '1'), 0, true);
        return jsonErr(404, 'unknown');
      }
      return json({ error: 'not found' }, 0);
    } catch (e) {
      return new Response(JSON.stringify({ error: String(e && e.message || e) }), {
        status: 502,
        headers: Object.assign({ 'Content-Type': 'application/json' }, CORS)
      });
    }
  }
};
