'use strict';
// Critical Hit Studio backend: serves the app, stores planner data, proxies IGDB, relays live updates to OBS.
// Runs inside Electron (main.js) or on its own:  node server/server.js
const http = require('http');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');
const APP_VERSION = require('../package.json').version;
const { IgdbClient, IgdbError, imageUrl } = require('./igdb');
const { fetchVideo, fetchChannel, fetchChannelVideos, videoIdFrom, parseChannelInput, YoutubeError } = require('./youtube');
const sgdb = require('./sgdb');
const updater = require('./updater');
const { DiscordRpc } = require('./discord-rpc');
const discover = require('./discover');

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ico': 'image/x-icon'
};

function startServer(opts) {
  const dataDir = opts.dataDir;
  const publicDir = opts.publicDir || path.join(__dirname, '..', 'public');
  const preferredPort = opts.port || 8787;
  const lan = !!opts.lan;                       // false = only this computer can connect
  const host = lan ? '0.0.0.0' : '127.0.0.1';

  const mediaDir = path.join(dataDir, 'media');
  const relayImgDir = path.join(dataDir, 'relay-images');
  const backupDir = path.join(dataDir, 'backups');
  [dataDir, mediaDir, relayImgDir, backupDir].forEach((d) => fs.mkdirSync(d, { recursive: true }));

  const settingsFile = path.join(dataDir, 'settings.json');
  const plannerFile = path.join(dataDir, 'planner.json');

  // ---------- cached JSON + non-blocking atomic disk writes ----------
  const readJsonFile = (f, fallback) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return fallback; } };
  let settingsCache = null;
  let plannerCache = null;
  const writeQueues = new Map();
  function writeJsonAtomicAsync(f, obj, mode) {
    const payload = JSON.stringify(obj, null, 2);
    const prev = writeQueues.get(f) || Promise.resolve();
    const next = prev.catch(() => {}).then(async () => {
      const tmp = f + '.tmp';
      await fsp.writeFile(tmp, payload, { mode: mode || 0o644 });
      await fsp.rename(tmp, f);
    });
    writeQueues.set(f, next);
    return next;
  }
  const getSettings = () => {
    if (!settingsCache) settingsCache = readJsonFile(settingsFile, {});
    return Object.assign({}, settingsCache);
  };
  const saveSettings = (s) => {
    settingsCache = Object.assign({}, s);
    return writeJsonAtomicAsync(settingsFile, settingsCache, 0o600);
  };
  const getPlannerDoc = () => {
    if (!plannerCache) plannerCache = readJsonFile(plannerFile, { version: 1, games: [] });
    return plannerCache;
  };
  const igdb = new IgdbClient({ getCreds: () => { const s = getSettings(); return { clientId: (s.igdbClientId || '').trim(), clientSecret: (s.igdbClientSecret || '').trim() }; } });

  // ---------- relay (live sync controller -> OBS display) ----------
  const sseClients = new Set();
  function broadcast(data) {
    const line = 'data: ' + data + '\n\n';
    for (const res of sseClients) { try { res.write(line); } catch (e) { sseClients.delete(res); } }
  }

  const radarCache = new Map();
  let discoverCache = null;
  const steamNewsCache = new Map();
  const sgdbIconCache = new Map();
  const discordRpc = new DiscordRpc();
  const syncDiscordRpc = () => {
    const s = getSettings();
    discordRpc.configure({ enabled: !!s.discordRpcEnabled, clientId: s.discordClientId || '', showGame: s.discordRpcShowGame !== false });
  };
  syncDiscordRpc();
  const cleanSteamSnippet = (raw) => String(raw || '')
    .replace(/\{STEAM_CLAN_IMAGE\}[^\s\]]+/g, '')
    .replace(/\[\/?(?:h1|h2|h3|b|i|u|url|img|list|\*|quote|code|spoiler|previewyoutube|table|tr|td|th)[^\]]*\]/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 240);

  // ---------- helpers ----------
  function readBody(req, limit) {
    return new Promise((resolve, reject) => {
      const chunks = []; let n = 0;
      req.on('data', (c) => { n += c.length; if (n > limit) { reject(new Error('too large')); req.destroy(); } else chunks.push(c); });
      req.on('end', () => resolve(Buffer.concat(chunks)));
      req.on('error', reject);
    });
  }
  const sendJson = (res, code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(obj)); };
  const safeKey = (k) => /^[A-Za-z0-9_.-]{1,100}$/.test(k) && !k.includes('..');

  // Cache an IGDB image on disk so covers/banners work offline (and in OBS) afterwards
  async function cacheImage(imageId, size, name) {
    if (!imageId) return null;
    const file = path.join(mediaDir, name);
    try {
      const r = await fetch(imageUrl(imageId, size));
      if (!r.ok) throw new Error('HTTP ' + r.status);
      fs.writeFileSync(file, Buffer.from(await r.arrayBuffer()));
      return '/media/' + name;
    } catch (e) { return null; }
  }

  async function cacheAvatar(rawUrl) {
    if (!rawUrl) return '';
    let u; try { u = new URL(String(rawUrl)); } catch (e) { return ''; }
    const h = u.hostname.toLowerCase();
    const okHost = u.protocol === 'https:' && (h.endsWith('.ggpht.com') || h.endsWith('.googleusercontent.com'));
    if (!okHost) return '';
    try {
      const r = await fetch(u.href);
      if (!r.ok) return '';
      const type = (r.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
      const ext = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' }[type] || 'jpg';
      const buf = Buffer.from(await r.arrayBuffer());
      if (buf.length > 5 * 1024 * 1024) return '';
      const name = 'yt_channel_avatar.' + ext;
      fs.writeFileSync(path.join(mediaDir, name), buf);
      return '/media/' + name + '?v=' + Date.now();
    } catch (e) { return ''; }
  }

  // ---------- security: local only, same-origin only ----------
  function requestAllowed(req, port) {
    if (!lan) {
      const h = (req.headers.host || '').toLowerCase();
      if (h !== `127.0.0.1:${port}` && h !== `localhost:${port}`) return false;   // blocks DNS-rebinding tricks
    }
    const origin = req.headers.origin;
    if (origin && req.method !== 'GET' && req.method !== 'HEAD') {
      try {
        const o = new URL(origin);
        if (!lan && o.origin !== `http://127.0.0.1:${port}` && o.origin !== `http://localhost:${port}`) return false;
      } catch (e) { return false; }
    }
    return true;
  }

  function serveFile(res, file, extraHeaders, startView, req) {
    fs.stat(file, (err, st) => {
      if (err || !st.isFile()) { res.writeHead(404); return res.end('not found'); }
      const ext = path.extname(file).toLowerCase();
      const type = MIME[ext] || 'application/octet-stream';
      if (ext === '.html') {
        // pages carry {{VERSION}}, branding and linked YouTube channel tokens, filled in by the server so the top bar stays in sync
        return fs.readFile(file, 'utf8', (e, html) => {
          if (e) { res.writeHead(404); return res.end('not found'); }
          const stObj = getSettings();
          const ch = stObj.youtubeChannel || null;
          const escAttr = (v) => String(v || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
          const accent = /^#[0-9a-f]{6}$/i.test(stObj.accentColor || '') ? stObj.accentColor : '#e60000';
          const theme = ['default', 'isac', 'discord', 'oled'].includes(stObj.theme) ? stObj.theme : 'default';
          const navLayout = ['modern', 'classic'].includes(stObj.navLayout) ? stObj.navLayout : 'modern';
          const showHitList = stObj.showHitList !== false;
          const chLabel = (ch && (ch.handle || ch.title)) || '';
          const studioUrl = ch && ch.id ? 'https://studio.youtube.com/channel/' + encodeURIComponent(ch.id) : (chLabel ? 'https://studio.youtube.com/' : '');
          const chUrl = ch && ch.handle ? 'https://www.youtube.com/' + encodeURIComponent(ch.handle).replace('%40', '@') : (ch && ch.id ? 'https://www.youtube.com/channel/' + encodeURIComponent(ch.id) : '');
          const avSrc = (ch && ch.avatar && (/^(\/media\/|https:\/\/)/.test(ch.avatar))) ? ch.avatar : '';
          const initChar = (chLabel.replace(/^@/, '').charAt(0) || 'Y').toUpperCase();
          const avHtml = avSrc ? `<img src="${escAttr(avSrc)}" alt="">` : `<span class="sbar-av-init">${escAttr(initChar)}</span>`;
          const out = html
            .split('{{VERSION}}').join(APP_VERSION)
            .split('{{ACCENT}}').join(accent)
            .split('{{THEME}}').join(theme)
            .split('{{NAV_LAYOUT}}').join(navLayout)
            .split('{{START_VIEW}}').join(escAttr(startView || 'home'))
            .split('{{HITLIST_HIDE}}').join(showHitList ? '' : 'hidden')
            .split('{{CHANNEL}}').join(escAttr(chLabel))
            .split('{{STUDIO_URL}}').join(escAttr(studioUrl))
            .split('{{STUDIO_HIDE}}').join(studioUrl ? '' : 'hidden')
            .split('{{CHANNEL_URL}}').join(escAttr(chUrl))
            .split('{{CHANNEL_HIDE}}').join(chUrl ? '' : 'hidden')
            .split('{{CHANNEL_AVATAR}}').join(avHtml);
          res.writeHead(200, Object.assign({ 'Content-Type': type }, extraHeaders || {}));
          res.end(out);
        });
      }
      const etag = '"' + Math.floor(st.mtimeMs).toString(36) + '-' + st.size.toString(36) + '"';
      const cacheHdr = (ext === '.woff2' || ext === '.woff')
        ? { 'Cache-Control': 'public, max-age=31536000, immutable', ETag: etag }
        : Object.assign({ 'Cache-Control': 'no-cache', ETag: etag }, extraHeaders || {});
      if (req && req.headers && req.headers['if-none-match'] === etag) {
        res.writeHead(304, cacheHdr);
        return res.end();
      }
      res.writeHead(200, Object.assign({ 'Content-Type': type, 'Content-Length': st.size }, cacheHdr));
      fs.createReadStream(file).pipe(res);
    });
  }

  function underDir(dir, rel) {
    const full = path.normalize(path.join(dir, rel));
    return full.startsWith(path.normalize(dir + path.sep)) ? full : null;
  }

  // ---------- the HTTP server ----------
  const server = http.createServer(async (req, res) => {
    const port = server.address() && server.address().port;
    if (!requestAllowed(req, port)) { res.writeHead(403); return res.end('forbidden'); }
    const url = new URL(req.url, 'http://x');
    const p = url.pathname;
    const noStore = { 'Cache-Control': 'no-store' };

    try {
      // ----- pages -----
      if (p === '/' || p === '/planner') {
        const VALID_VIEWS = ['home', 'board', 'calendar', 'stats', 'journal', 'scripts', 'thumbnail', 'radar'];
        const qv = url.searchParams.get('view');
        const st = getSettings();
        const sp = st.startPage || 'home';
        if (p === '/' && !qv && sp === 'hitlist' && st.showHitList !== false) {
          res.writeHead(302, Object.assign({ Location: '/hitlist' }, noStore));
          return res.end();
        }
        const startView = VALID_VIEWS.includes(qv) ? qv : (VALID_VIEWS.includes(sp) ? sp : 'home');
        return serveFile(res, path.join(publicDir, 'planner.html'), noStore, startView, req);
      }
      if (p === '/mobile') return serveFile(res, path.join(publicDir, 'mobile.html'), noStore, null, req);
      if (p === '/hitlist') return serveFile(res, path.join(publicDir, 'hitlist.html'), noStore, null, req);

      if (p === '/api/info') return sendJson(res, 200, { version: APP_VERSION });
      if (p === '/api/update/check' && req.method === 'GET') {
        try { return sendJson(res, 200, await updater.checkLatest(APP_VERSION)); }
        catch (e) { return sendJson(res, 502, { error: e.message }); }
      }

      // ----- relay -----
      if (p === '/api/ping') { res.writeHead(200, { 'Content-Type': 'text/plain', ...noStore }); return res.end('chl-relay'); }
      if (p === '/api/events') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Connection': 'keep-alive', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
        res.write('retry: 1000\n\n');
        sseClients.add(res);
        const hb = setInterval(() => { try { res.write(': hb\n\n'); } catch (e) { /* ignore */ } }, 15000);
        req.on('close', () => { clearInterval(hb); sseClients.delete(res); });
        return;
      }
      if (p === '/api/send' && req.method === 'POST') {
        const body = (await readBody(req, 30 * 1024 * 1024)).toString('utf8');
        JSON.parse(body);
        broadcast(body);
        res.writeHead(204); return res.end();
      }
      if (p.startsWith('/api/img/')) {
        const key = decodeURIComponent(p.slice('/api/img/'.length));
        if (!safeKey(key)) { res.writeHead(400); return res.end('bad key'); }
        const file = path.join(relayImgDir, key);
        if (req.method === 'PUT') {
          const buf = await readBody(req, 30 * 1024 * 1024);
          fs.writeFileSync(file, buf);
          fs.writeFileSync(file + '.type', req.headers['content-type'] || 'application/octet-stream');
          res.writeHead(204); return res.end();
        }
        if (req.method === 'GET' && fs.existsSync(file)) {
          let type = 'application/octet-stream';
          try { type = fs.readFileSync(file + '.type', 'utf8'); } catch (e) { /* default */ }
          res.writeHead(200, { 'Content-Type': type, ...noStore });
          return fs.createReadStream(file).pipe(res);
        }
        res.writeHead(404); return res.end('not found');
      }

      // ----- cached IGDB media & local thumbnail uploads -----
      if (p === '/api/thumb/upload' && req.method === 'POST') {
        const type = (req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
        const ext = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' }[type];
        if (!ext) return sendJson(res, 400, { error: 'Only PNG, JPG, or WebP images are supported.' });
        const buf = await readBody(req, 10 * 1024 * 1024);
        if (!buf.length) return sendJson(res, 400, { error: 'Empty image file.' });
        const hash = crypto.createHash('sha1').update(buf).digest('hex').slice(0, 12);
        const name = `thumb_${hash}.${ext}`;
        fs.writeFileSync(path.join(mediaDir, name), buf);
        return sendJson(res, 200, { path: '/media/' + name });
      }
      if (p.startsWith('/media/')) {
        const rel = decodeURIComponent(p.slice('/media/'.length));
        const full = safeKey(rel) ? underDir(mediaDir, rel) : null;
        if (!full) { res.writeHead(400); return res.end('bad path'); }
        return serveFile(res, full, { 'Cache-Control': 'public, max-age=86400' }, null, req);
      }

      // ----- planner data -----
      if (p === '/api/planner') {
        if (req.method === 'GET') return sendJson(res, 200, getPlannerDoc());
        if (req.method === 'PUT') {
          const doc = JSON.parse((await readBody(req, 20 * 1024 * 1024)).toString('utf8'));
          if (!doc || typeof doc !== 'object' || !Array.isArray(doc.games)) return sendJson(res, 400, { error: 'Invalid planner data' });
          plannerCache = doc;
          // one backup per day of the previous state, kept for safety (async non-blocking)
          try {
            const exists = await fsp.access(plannerFile).then(() => true, () => false);
            if (exists) {
              const day = new Date().toISOString().slice(0, 10);
              const bk = path.join(backupDir, `planner-${day}.json`);
              const bkExists = await fsp.access(bk).then(() => true, () => false);
              if (!bkExists) await fsp.copyFile(plannerFile, bk);
              const all = (await fsp.readdir(backupDir)).filter((f) => f.startsWith('planner-')).sort();
              while (all.length > 30) await fsp.unlink(path.join(backupDir, all.shift()));
            }
          } catch (e) { /* backups are best effort */ }
          await writeJsonAtomicAsync(plannerFile, doc);
          return sendJson(res, 200, { ok: true });
        }
      }

      // ----- Hit List safety copy (the page keeps its live data in browser storage; this is the recoverable backup) -----
      if (p === '/api/hitlist-backup' && req.method === 'PUT') {
        const body = (await readBody(req, 30 * 1024 * 1024)).toString('utf8');
        const doc = JSON.parse(body);
        if (!doc || !Array.isArray(doc.list)) return sendJson(res, 400, { error: 'Invalid backup' });
        fs.writeFileSync(path.join(backupDir, 'hitlist-latest.json'), body);
        fs.writeFileSync(path.join(backupDir, `hitlist-${new Date().toISOString().slice(0, 10)}.json`), body);
        try {
          const all = fs.readdirSync(backupDir).filter((f) => /^hitlist-\d{4}-/.test(f)).sort();
          while (all.length > 30) fs.unlinkSync(path.join(backupDir, all.shift()));
        } catch (e) { /* best effort */ }
        res.writeHead(204); return res.end();
      }

      // ----- settings (the secret is write-only) -----
      if (p === '/api/settings') {
        const VALID_START = ['home', 'board', 'calendar', 'stats', 'journal', 'scripts', 'thumbnail', 'radar', 'hitlist'];
        if (req.method === 'GET') {
          const s = getSettings();
          return sendJson(res, 200, { igdbClientId: s.igdbClientId || '', igdbHasSecret: !!s.igdbClientSecret, igdbConfigured: !!(s.igdbClientId && s.igdbClientSecret), youtubeHasKey: !!s.youtubeApiKey, youtubeChannel: s.youtubeChannel || null, sgdbHasKey: !!s.sgdbApiKey, theme: ['default', 'isac', 'discord', 'oled'].includes(s.theme) ? s.theme : 'default', navLayout: ['modern', 'classic'].includes(s.navLayout) ? s.navLayout : 'modern', accentColor: s.accentColor || '#e60000', showHitList: s.showHitList !== false, useScores: !!s.useScores, startPage: VALID_START.includes(s.startPage) ? s.startPage : 'home', fontPreset: ['default', 'modern', 'tactical', 'editorial', 'arcade', 'mono'].includes(s.fontPreset) ? s.fontPreset : 'default', customFonts: (s.customFonts && typeof s.customFonts === 'object') ? s.customFonts : {}, vocalscrollAppPath: s.vocalscrollAppPath || '', vocalscrollUrl: s.vocalscrollUrl || 'https://vocalscroll.com', discordRpcEnabled: !!s.discordRpcEnabled, discordRpcShowGame: s.discordRpcShowGame !== false, discordRpcArtMode: ['icon', 'poster', 'logo'].includes(s.discordRpcArtMode) ? s.discordRpcArtMode : 'icon', discordClientId: s.discordClientId || '' });
        }
        if (req.method === 'PUT') {
          const b = JSON.parse((await readBody(req, 100 * 1024)).toString('utf8'));
          const s = getSettings();
          if (typeof b.igdbClientId === 'string') s.igdbClientId = b.igdbClientId.trim();
          if (typeof b.igdbClientSecret === 'string' && b.igdbClientSecret.trim()) s.igdbClientSecret = b.igdbClientSecret.trim();
          if (typeof b.youtubeApiKey === 'string' && b.youtubeApiKey.trim()) s.youtubeApiKey = b.youtubeApiKey.trim();
          if (typeof b.sgdbApiKey === 'string' && b.sgdbApiKey.trim()) s.sgdbApiKey = b.sgdbApiKey.trim();
          if (b.clearSgdb) delete s.sgdbApiKey;
          if (b.clearIgdb) { delete s.igdbClientId; delete s.igdbClientSecret; }
          if (b.clearYoutube) delete s.youtubeApiKey;
          if (b.clearYoutubeChannel) delete s.youtubeChannel;
          else if (b.youtubeChannel && typeof b.youtubeChannel === 'object') {
            const c = b.youtubeChannel;
            const parsed = parseChannelInput(c.handle || c.id || '');
            const id = /^UC[\w-]{22}$/.test(String(c.id || '')) ? String(c.id) : (parsed && parsed.id) || '';
            const rawH = String(c.handle || (parsed && parsed.handle) || '').trim().slice(0, 40);
            const handle = rawH ? (rawH.startsWith('@') ? rawH : '@' + rawH) : '';
            const title = String(c.title || '').trim().slice(0, 80);
            if (handle || id || title) {
              const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
              const av = typeof c.avatar === 'string' && /^(\/media\/|https:\/\/)/.test(c.avatar) ? c.avatar.slice(0, 400) : '';
              const up = typeof c.uploadsId === 'string' && /^[A-Za-z0-9_-]{10,60}$/.test(c.uploadsId) ? c.uploadsId : '';
              s.youtubeChannel = { id, handle, title, avatar: av, uploadsId: up, subscribers: num(c.subscribers), views: num(c.views), videos: num(c.videos), fetchedAt: num(c.fetchedAt) };
            }
          }
          if (typeof b.theme === 'string' && ['default', 'isac', 'discord', 'oled'].includes(b.theme)) s.theme = b.theme;
          if (typeof b.navLayout === 'string' && ['modern', 'classic'].includes(b.navLayout)) s.navLayout = b.navLayout;
          if (typeof b.accentColor === 'string' && /^#[0-9a-f]{6}$/i.test(b.accentColor.trim())) s.accentColor = b.accentColor.trim();
          if (typeof b.showHitList === 'boolean') s.showHitList = b.showHitList;
          if (typeof b.useScores === 'boolean') s.useScores = b.useScores;
          if (typeof b.startPage === 'string' && VALID_START.includes(b.startPage)) s.startPage = b.startPage;
          if (typeof b.fontPreset === 'string' && ['default', 'modern', 'tactical', 'editorial', 'arcade', 'mono'].includes(b.fontPreset)) s.fontPreset = b.fontPreset;
          if (b.customFonts && typeof b.customFonts === 'object') {
            const VALID_F = ['', 'orbitron', 'rajdhani', 'teko', 'segoe', 'bahnschrift', 'trebuchet', 'georgia', 'verdana', 'mono'];
            const nextF = {};
            ['head', 'body', 'title', 'badge', 'notes'].forEach((k) => {
              const v = typeof b.customFonts[k] === 'string' ? b.customFonts[k] : '';
              if (VALID_F.includes(v) && v) nextF[k] = v;
            });
            s.customFonts = nextF;
          }
          if (typeof b.vocalscrollAppPath === 'string') s.vocalscrollAppPath = b.vocalscrollAppPath.trim().slice(0, 500);
          if (typeof b.vocalscrollUrl === 'string') {
            const vu = b.vocalscrollUrl.trim().slice(0, 300);
            s.vocalscrollUrl = (!vu || /^https?:\/\//i.test(vu)) ? (vu || 'https://vocalscroll.com') : s.vocalscrollUrl;
          }
          if (typeof b.discordRpcEnabled === 'boolean') s.discordRpcEnabled = b.discordRpcEnabled;
          if (typeof b.discordRpcShowGame === 'boolean') s.discordRpcShowGame = b.discordRpcShowGame;
          if (typeof b.discordRpcArtMode === 'string' && ['icon', 'poster', 'logo'].includes(b.discordRpcArtMode)) s.discordRpcArtMode = b.discordRpcArtMode;
          if (typeof b.discordClientId === 'string') s.discordClientId = b.discordClientId.trim().slice(0, 32);
          await saveSettings(s);
          igdb.reset();
          radarCache.clear();
          syncDiscordRpc();
          return sendJson(res, 200, { ok: true, igdbConfigured: !!(s.igdbClientId && s.igdbClientSecret), discord: discordRpc.status() });
        }
      }

      // ----- Discord Rich Presence -----
      if (p === '/api/discord/status' && req.method === 'GET') {
        return sendJson(res, 200, discordRpc.status());
      }
      if (p === '/api/discord/presence' && req.method === 'POST') {
        const b = JSON.parse((await readBody(req, 16 * 1024)).toString('utf8'));
        const s = getSettings();
        const artMode = ['icon', 'poster', 'logo'].includes(s.discordRpcArtMode) ? s.discordRpcArtMode : 'icon';
        let artUrl = '';
        if (s.discordRpcShowGame !== false && artMode !== 'logo' && b.gameName) {
          if (artMode === 'icon' && s.sgdbApiKey) {
            const cKey = (b.sgdbId ? 'id:' + b.sgdbId : 'name:' + String(b.gameName).trim().toLowerCase());
            if (sgdbIconCache.has(cKey)) {
              artUrl = sgdbIconCache.get(cKey) || '';
            } else {
              artUrl = (await sgdb.bestIconUrl(b.gameName, b.sgdbId, s.sgdbApiKey)) || '';
              sgdbIconCache.set(cKey, artUrl);
            }
          }
          if (!artUrl && b.largeImage) artUrl = b.largeImage;
        }
        discordRpc.setPresence({ details: b.details, state: b.state, gameName: b.gameName, largeImage: artUrl });
        return sendJson(res, 200, discordRpc.status());
      }

      // ----- SteamGridDB (poster / banner / logo artwork) -----
      if (p === '/api/sgdb/search' && req.method === 'GET') return sendJson(res, 200, { results: await sgdb.search(url.searchParams.get('q') || '', getSettings().sgdbApiKey) });
      if (p === '/api/sgdb/assets' && req.method === 'GET') return sendJson(res, 200, { items: await sgdb.assets(url.searchParams.get('kind'), url.searchParams.get('game'), getSettings().sgdbApiKey) });
      if (p === '/api/sgdb/icon' && req.method === 'GET') {
        const s = getSettings();
        if (!s.sgdbApiKey) return sendJson(res, 200, { url: '' });
        const name = (url.searchParams.get('name') || '').trim();
        const sgdbId = parseInt(url.searchParams.get('sgdbId') || '0', 10) || 0;
        if (!name && !sgdbId) return sendJson(res, 200, { url: '' });
        const cKey = sgdbId ? 'id:' + sgdbId : 'name:' + name.toLowerCase();
        if (sgdbIconCache.has(cKey)) return sendJson(res, 200, { url: sgdbIconCache.get(cKey) || '' });
        const found = (await sgdb.bestIconUrl(name, sgdbId, s.sgdbApiKey)) || '';
        sgdbIconCache.set(cKey, found);
        return sendJson(res, 200, { url: found });
      }
      if (p === '/api/sgdb/pick' && req.method === 'POST') {
        const b = JSON.parse((await readBody(req, 100 * 1024)).toString('utf8'));
        const img = await sgdb.download(b.url, b.kind, b.game);
        fs.writeFileSync(path.join(mediaDir, img.name), img.buf);
        return sendJson(res, 200, { path: '/media/' + img.name });
      }

      // ----- YouTube (public video & channel statistics) -----
      if (p === '/api/youtube/video' && req.method === 'GET') {
        const id = videoIdFrom(url.searchParams.get('id') || url.searchParams.get('url') || '');
        if (!id) return sendJson(res, 400, { error: 'That does not look like a YouTube video link.' });
        return sendJson(res, 200, await fetchVideo(id, getSettings().youtubeApiKey));
      }
      if (p === '/api/youtube/channel' && req.method === 'GET') {
        const q = url.searchParams.get('q') || '';
        const ch = await fetchChannel(q, getSettings().youtubeApiKey);
        const cached = await cacheAvatar(ch.avatarUrl);
        ch.avatar = cached || ch.avatarUrl || '';
        delete ch.avatarUrl;
        return sendJson(res, 200, ch);
      }
      if (p === '/api/youtube/channel-videos' && req.method === 'GET') {
        const s = getSettings();
        if (!s.youtubeApiKey) return sendJson(res, 400, { error: 'Add a YouTube API key in Settings first.' });
        let ch = s.youtubeChannel;
        if (!ch || (!ch.id && !ch.handle)) return sendJson(res, 400, { error: 'Link your YouTube channel in Settings first.' });
        let uploadsId = ch.uploadsId || '';
        if (!uploadsId) {
          const fresh = await fetchChannel(ch.id || ch.handle, s.youtubeApiKey);
          uploadsId = fresh.uploadsId;
          ch.uploadsId = uploadsId;
          if (!ch.avatar && fresh.avatarUrl) ch.avatar = (await cacheAvatar(fresh.avatarUrl)) || fresh.avatarUrl;
          await saveSettings(s);
        }
        const videos = await fetchChannelVideos(uploadsId, s.youtubeApiKey, 50);
        return sendJson(res, 200, { videos });
      }

      // ----- IGDB -----
      if (p === '/api/igdb/test' && req.method === 'POST') return sendJson(res, 200, { steps: await igdb.test() });
      if (p === '/api/igdb/radar' && req.method === 'GET') {
        const force = url.searchParams.get('force') === '1';
        const rawDays = parseInt(url.searchParams.get('days') || '120', 10);
        const days = [30, 120, 365].includes(rawDays) ? rawDays : 120;
        const cached = radarCache.get(days);
        if (!force && cached && (Date.now() - cached.fetchedAt) < 15 * 60 * 1000) {
          return sendJson(res, 200, cached);
        }
        const data = await igdb.radar(days);
        radarCache.set(days, data);
        return sendJson(res, 200, data);
      }
      if (p === '/api/igdb/search' && req.method === 'GET') {
        const q = (url.searchParams.get('q') || '').trim();
        if (q.length < 2) return sendJson(res, 200, { results: [] });
        return sendJson(res, 200, { results: await igdb.search(q) });
      }
      if (p.startsWith('/api/igdb/game/') && req.method === 'GET') {
        const id = parseInt(p.slice('/api/igdb/game/'.length), 10);
        const d = await igdb.detail(id);
        const g = d.game;
        const [cover, banner] = await Promise.all([
          cacheImage(g.coverId, 't_cover_big', `igdb_${id}_cover.jpg`),
          cacheImage(g.bannerId, 't_1080p', `igdb_${id}_banner.jpg`)
        ]);
        if (g.coverId && !cover) d.warnings.push('Cover image could not be downloaded.');
        return sendJson(res, 200, { game: { ...g, cover, banner }, ttb: d.ttb, warnings: d.warnings });
      }

      // ----- Script Import (Google Docs plain-text export & local .txt/.md script files) -----
      if (p === '/api/script/gdoc' && req.method === 'GET') {
        const rawUrl = (url.searchParams.get('url') || '').trim();
        const m = /docs\.google\.com\/document\/d\/([a-zA-Z0-9_-]{10,120})/i.exec(rawUrl);
        if (!m) return sendJson(res, 400, { error: 'Not a valid Google Docs link (expected docs.google.com/document/d/...).' });
        const docId = m[1];
        try {
          const r = await fetch(`https://docs.google.com/document/d/${encodeURIComponent(docId)}/export?format=txt`, {
            headers: { 'User-Agent': 'CriticalHitStudio/3.0' },
            redirect: 'follow'
          });
          const body = await r.text();
          if (!r.ok || /accounts\.google\.com\/ServiceLogin|Sign in - Google Accounts|<html/i.test(body.slice(0, 400))) {
            return sendJson(res, 403, { error: 'This Google Doc is private. Set Share → "Anyone with the link can view", or paste your script directly into the editor.' });
          }
          return sendJson(res, 200, { docId, text: body.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n') });
        } catch (e) {
          return sendJson(res, 502, { error: 'Could not reach Google Docs: ' + e.message });
        }
      }
      if (p === '/api/script/local' && req.method === 'GET') {
        const filePath = (url.searchParams.get('path') || '').trim();
        if (!filePath || !/\.(txt|md|markdown)$/i.test(filePath)) {
          return sendJson(res, 400, { error: 'Only local .txt or .md script files can be imported directly.' });
        }
        try {
          const st = fs.statSync(filePath);
          if (!st.isFile() || st.size > 2 * 1024 * 1024) return sendJson(res, 400, { error: 'Script file is missing or larger than 2 MB.' });
          return sendJson(res, 200, { text: fs.readFileSync(filePath, 'utf8') });
        } catch (e) {
          return sendJson(res, 404, { error: 'Could not read local script file: ' + e.message });
        }
      }

      // ----- Multi-Source Auto-Discovery & Watchlist Date Refresh -----
      if (p === '/api/radar/discover' && req.method === 'GET') {
        const force = url.searchParams.get('force') === '1';
        if (!force && discoverCache && (Date.now() - discoverCache.fetchedAt) < 20 * 60 * 1000) {
          return sendJson(res, 200, discoverCache);
        }
        const data = await discover.discoverGames(igdb);
        discoverCache = data;
        return sendJson(res, 200, data);
      }
      if (p === '/api/radar/refresh-watchlist' && req.method === 'POST') {
        const b = JSON.parse((await readBody(req, 512 * 1024)).toString('utf8'));
        const updated = await discover.refreshWatchlistItems(b.items, igdb);
        return sendJson(res, 200, { updated });
      }

      // ----- Steam Public Store Search & Official Announcements Feed (no API key needed) -----
      if (p === '/api/steam/search' && req.method === 'GET') {
        const q = (url.searchParams.get('q') || '').trim();
        if (q.length < 2) return sendJson(res, 200, { results: [] });
        try {
          const r = await fetch(`https://store.steampowered.com/api/storesearch/?term=${encodeURIComponent(q)}&l=english&cc=US`, {
            headers: { 'User-Agent': 'CriticalHitStudio/2.8' }
          });
          if (!r.ok) return sendJson(res, 502, { error: 'Steam search unavailable' });
          const j = await r.json();
          const results = (Array.isArray(j.items) ? j.items : []).slice(0, 8).map((it) => ({
            appId: Number(it.id),
            name: String(it.name || ''),
            tinyImage: typeof it.tiny_image === 'string' ? it.tiny_image : ''
          })).filter((it) => it.appId > 0 && it.name);
          return sendJson(res, 200, { results });
        } catch (e) {
          return sendJson(res, 502, { error: 'Could not reach Steam Store: ' + e.message });
        }
      }
      if (p === '/api/steam/news' && req.method === 'GET') {
        const force = url.searchParams.get('force') === '1';
        const rawIds = (url.searchParams.get('appids') || '').split(',').map((s) => parseInt(s.trim(), 10)).filter((n) => Number.isFinite(n) && n > 0);
        const ids = [...new Set(rawIds)].slice(0, 16);
        if (!ids.length) return sendJson(res, 200, { items: [], fetchedAt: Date.now() });
        const cacheKey = ids.slice().sort((a, b) => a - b).join(',');
        const cached = steamNewsCache.get(cacheKey);
        if (!force && cached && (Date.now() - cached.fetchedAt) < 15 * 60 * 1000) {
          return sendJson(res, 200, cached);
        }
        const fetched = await Promise.all(ids.map(async (appId) => {
          try {
            const r = await fetch(`https://api.steampowered.com/ISteamNews/GetNewsForApp/v2/?appid=${appId}&count=8&maxlength=360&format=json`, {
              headers: { 'User-Agent': 'CriticalHitStudio/2.8' }
            });
            if (!r.ok) return [];
            const j = await r.json();
            const all = (j && j.appnews && Array.isArray(j.appnews.newsitems)) ? j.appnews.newsitems : [];
            const official = all.filter((n) => n && (n.feed_type === 1 || n.feedname === 'steam_community_announcements'));
            const pick = (official.length ? official : all).slice(0, 4);
            return pick.map((n) => ({
              gid: String(n.gid || `${appId}_${n.date}`),
              appId,
              title: String(n.title || 'Update'),
              url: typeof n.url === 'string' ? n.url : `https://store.steampowered.com/news/app/${appId}`,
              timestamp: Number(n.date) || 0,
              dateIso: n.date ? new Date(Number(n.date) * 1000).toISOString().slice(0, 10) : '',
              snippet: cleanSteamSnippet(n.contents),
              official: !!(n.feed_type === 1 || n.feedname === 'steam_community_announcements')
            }));
          } catch (e) { return []; }
        }));
        const items = fetched.flat().sort((a, b) => b.timestamp - a.timestamp).slice(0, 40);
        const payload = { items, fetchedAt: Date.now() };
        steamNewsCache.set(cacheKey, payload);
        return sendJson(res, 200, payload);
      }

      // ----- static files -----
      if (req.method === 'GET') {
        const rel = decodeURIComponent(p.slice(1));
        const full = underDir(publicDir, rel);
        if (full) return serveFile(res, full, { 'Cache-Control': 'no-cache' }, null, req);
      }
      res.writeHead(404); res.end('not found');
    } catch (e) {
      if (e instanceof IgdbError || e instanceof YoutubeError || e instanceof sgdb.SgdbError) return sendJson(res, e.status, { error: e.message });
      if (!res.headersSent) sendJson(res, 400, { error: e.message || 'bad request' });
    }
  });

  return new Promise((resolve, reject) => {
    // The port is fixed on purpose: the Hit List's saved data is tied to this address, so a silent switch to another port would make it look empty.
    const port = preferredPort;
    server.on('error', (err) => {
      if (err.code === 'EADDRINUSE') reject(new Error(`Port ${port} is already in use. Is Critical Hit Studio (or the older chl-server) already running? Close it and try again.`));
      else reject(err);
    });
    server.on('listening', () => resolve({ port: server.address().port, host, server, close: () => new Promise((r) => { discordRpc.disconnect(); for (const c of sseClients) { try { c.end(); } catch (e) { /* ignore */ } } server.close(r); }) }));
    server.listen(port, host);
  });
}

module.exports = { startServer };

// Standalone mode: node server/server.js
if (require.main === module) {
  const os = require('os');
  const dataDir = process.env.CHL_DATA_DIR || path.join(os.homedir(), '.critical-hit-studio');
  startServer({ dataDir, port: parseInt(process.env.PORT, 10) || 8787, lan: process.env.CHL_LAN === '1' }).then((s) => {
    console.log('\n  Critical Hit Studio is running');
    console.log('  App:               http://localhost:' + s.port + '/');
    console.log('  OBS Browser Source: http://localhost:' + s.port + '/hitlist?display=1');
    console.log('  Data folder:        ' + dataDir + '\n');
  }).catch((e) => { console.error('Could not start:', e.message); process.exit(1); });
}
