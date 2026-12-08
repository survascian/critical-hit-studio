'use strict';
// Critical Hit Studio - Planner (Trello-style board for video-game content)

const STAGES = [
  { id: 'Backlogged', color: '#8b93a7' },
  { id: 'Planned',    color: '#4da3ff' },
  { id: 'Recording',  color: '#e60000' },
  { id: 'Writing',    color: '#ffc700' },
  { id: 'Editing',    color: '#b36bff' },
  { id: 'Reviewing',  color: '#22d3ee' },
  { id: 'Published',  color: '#2ecc71' },
  { id: 'Shelved',    color: '#6b7280' },
  { id: 'Cancelled',  color: '#b91c1c' }
];
const ARCHIVED = ['Shelved', 'Cancelled'];
const DONE_STAGES = ['Published', 'Shelved', 'Cancelled'];   // no due-date warnings once a game is here

// The to-do list a game gets when it enters a stage. Editable in Settings; these are only the starting suggestions.
const DEFAULT_TEMPLATES = {
  Backlogged: [],
  Planned:   ['Decide the video format', 'Set a target date'],   // Planned = committed to playing it, so no platform or embargo chores
  Recording: ['Gameplay captured', 'Voiceover recorded', 'Extra footage / B-roll'],
  Writing:   ['Outline', 'First draft', 'Fact-check', 'Final script'],
  Editing:   ['Rough cut', 'Music and sound', 'Thumbnail', 'Title and description'],
  Reviewing: ['Watch-through', 'Fix notes', 'Captions', 'Schedule the upload'],
  Published: ['Pin a comment', 'Add to the Critical Hit List', 'Reply to comments']
};
const OLD_PLANNED = ['Pick the platform', 'Check release and embargo dates'];
const TEMPLATE_STAGES = ['Backlogged', 'Planned', 'Recording', 'Writing', 'Editing', 'Reviewing', 'Published'];

const P = CHL_PLATFORMS;   // shared platform list (platforms.js)
const GN = CHL_GENRES;     // which genre comes first (genres.js)
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => 'g' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const csv = (s) => String(s || '').split(',').map((x) => x.trim()).filter(Boolean);
const safeUrl = (u) => (/^(\/media\/|https?:\/\/)/.test(u || '') ? u : '');
// single quotes: the result is placed inside double-quoted style="" attributes
const cssUrl = (u) => (safeUrl(u) ? `url('${safeUrl(u).replace(/['"<>\s]/g, (c) => encodeURIComponent(c))}')` : 'none');

let state = { version: 1, games: [], templates: null, display: null, cadence: null, journal: [], formats: null, ownerships: null, standaloneThumbs: [], releaseWatches: [], radarEvents: [], steamWatches: [], radarWatchlist: [], ytDescTemplate: '', ytDescTemplates: null, ytCreditPresets: null };
const PL = CHL_PLAN;   // formats, scratchpad, recap, stuck/forecast, upload buffer (plan.js)
let appSettings = { igdbConfigured: false, igdbClientId: '', igdbHasSecret: false, youtubeHasKey: false, theme: 'default', accentColor: '#e60000', showHitList: true, useScores: false, startPage: 'home' };
const DEFAULT_OWNERSHIPS = [{ id: 'owned', label: 'Owned', color: '#2ECC71' }, { id: 'shanks', label: 'Shanks', color: '#FB923C' }];
const formatsOf = () => PL.normalizeFormats(state.formats);
const formatById = (id) => PL.formatOf(id, formatsOf());
function ownershipsOf() {
  if (!Array.isArray(state.ownerships)) return DEFAULT_OWNERSHIPS;
  return state.ownerships.filter((o) => o && o.id && o.label);
}
const ownershipOf = (id) => ownershipsOf().find((o) => o.id === id) || null;
let qFormat = '', qPlatform = '', qSeries = '';
let view = 'board';          // board | calendar | stats
let hideArchived = false;
let simpleBoard = false;
let openId = null;           // game open in the detail drawer
let searchSeq = 0;

// ------------------------------------------------------------------ api / save
async function api(path, opts) {
  const r = await fetch(path, opts);
  const t = await r.text();
  let b; try { b = JSON.parse(t); } catch (e) { b = t; }
  if (!r.ok) throw new Error((b && b.error) || ('HTTP ' + r.status));
  return b;
}
const putJson = (path, obj) => api(path, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(obj) });

let saveTimer = null, dirty = false, saving = false, retryTimer = null, skipCloudPush = false;
let loaded = false;          // never save before the stored board has loaded, so a failed load can't wipe it
function setStatus(kind, msg) {
  const el = $('saveStatus');
  if (el) {
    el.className = 'save-status' + (kind === 'saved' ? '' : ' ' + kind);
    el.textContent = kind === 'saving' ? 'Saving…' : kind === 'error' ? 'Not saved' : (appSettings.igdbConfigured ? 'Synced' : 'Saved');
    el.title = msg || '';
  }
  const pill = $('statusPill');
  if (pill) {
    pill.classList.toggle('err', kind === 'error');
    pill.classList.toggle('warn', kind === 'saving' || (kind === 'saved' && !appSettings.igdbConfigured));
    pill.title = msg || (appSettings.igdbConfigured ? 'Saved · IGDB Connected (click to configure)' : 'Saved · IGDB not set up (click to configure)');
  }
}
function save(immediate) {
  dirty = true; setStatus('saving');
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flush, immediate ? 0 : 650);
}
async function flush() {
  if (!loaded) { setStatus('error', 'Your board has not loaded, so nothing is being saved (this protects your data). Restart the app.'); return; }
  if (saving || !dirty) return;
  saving = true; dirty = false;
  const doCloud = !skipCloudPush; skipCloudPush = false;
  try {
    await putJson('/api/planner', state);
    if (doCloud && window.CHL_CLOUD && CHL_CLOUD.getUser()) {
      CHL_CLOUD.pushState(state).catch(() => {});
    }
    saving = false; setStatus(dirty ? 'saving' : 'saved'); if (dirty) flush();
  }
  catch (e) { saving = false; dirty = true; setStatus('error', e.message); clearTimeout(retryTimer); retryTimer = setTimeout(flush, 3000); }
}
window.addEventListener('pagehide', () => { if (dirty) { try { fetch('/api/planner', { method: 'PUT', keepalive: true, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(state) }); } catch (e) { /* best effort */ } } });

// ------------------------------------------------------------------ toast / confirm
let toastTimer = null;
function toast(msg, link, ms) {
  $('toastMsg').textContent = msg;
  const a = $('toastLink');
  if (link) { a.textContent = link.label; a.onclick = link.fn; a.classList.remove('hidden'); } else a.classList.add('hidden');
  $('toast').classList.remove('hidden');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => $('toast').classList.add('hidden'), ms || 5000);
}
let confirmCb = null;
function confirmBox(msg, label, cb) { $('confirmMsg').textContent = msg; $('confirmYes').textContent = label || 'CONFIRM'; confirmCb = cb; openModal('confirmModal'); }
$('confirmYes').onclick = () => { closeModal('confirmModal'); const cb = confirmCb; confirmCb = null; if (cb) cb(); };

function openModal(id) { $(id).classList.remove('hidden'); }
function closeModal(id) { $(id).classList.add('hidden'); if (id === 'detailModal') { openId = null; renderBoard(); } }
function closeTopModal() {
  if (fannedStacks.size) { closeAllFannedStacks(); return true; }
  for (const id of ['confirmModal', 'cmdModal', 'pickNextModal', 'radarPeekModal', 'wizardModal', 'artModal', 'sendModal', 'settingsModal', 'addModal', 'detailModal']) {
    if ($(id) && !$(id).classList.contains('hidden')) { closeModal(id); return true; }
  }
  return false;
}
document.querySelectorAll('.modal').forEach((m) => {
  m.addEventListener('mousedown', (e) => { if (e.target === m) closeModal(m.id); });
  m.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => closeModal(m.id)));
});

// ------------------------------------------------------------------ helpers for display
const findGame = (id) => state.games.find((g) => g.id === id);
const studioOf = (g) => (g.developers || []).join(', ');
function formatStudioForTheme(raw) {
  const txt = String(raw || '').trim() || 'Unknown studio';
  const th = document.documentElement.dataset.theme || (appSettings && appSettings.theme) || 'default';
  if (th === 'discord') {
    const parts = txt.split(',').map((s) => s.trim().toLowerCase().replace(/[^a-z0-9._-]/g, '')).filter(Boolean);
    return parts.length ? parts.map((p) => '@' + p).join(', ') : '@' + txt.toLowerCase().replace(/\s+/g, '');
  }
  if (th === 'isac') {
    return txt.toUpperCase().replace(/[\s,]+/g, '_').replace(/^_+|_+$/g, '');
  }
  return txt;
}
const yearOf = (g) => (g.releaseDate ? g.releaseDate.slice(0, 4) : '');
function daysUntil(iso) {
  if (!iso) return null;
  const d = new Date(iso + 'T00:00:00'); const t = new Date(); t.setHours(0, 0, 0, 0);
  return Math.round((d - t) / 86400000);
}
function releaseChip(g) {
  const n = daysUntil(g.releaseDate);
  if (n === null) return '';
  if (n > 0 && g.stage !== 'Planned') return `<span class="chip up" title="${esc(g.releaseDate)}">OUT IN ${n}D</span>`;
  return `<span class="chip">${esc(yearOf(g))}</span>`;
}
function platChip(id) {
  const c = P.colorsOf(id); if (!c) return '';
  return `<span class="chip plat" style="--pc:${c.color};--pt:${c.text}" title="Played on ${esc(P.label(id, 'full'))}">${esc(P.label(id, 'short'))}</span>`;
}
// Dropdown of the allowed platforms, grouped by family and tinted with each family's colour.
// Platforms IGDB lists for this game are marked so you can tell which ones it exists on.
function fillPlatformSelect(sel, value, g) {
  const onIgdb = new Set(((g && g.platforms) || []).map((n) => P.detect(n)).filter(Boolean));
  let html = '<option value="">— Not set —</option>';
  Object.keys(P.FAMILIES).forEach((fam) => {
    const items = P.LIST.filter((p) => p.family === fam);
    if (!items.length) return;
    const f = P.FAMILIES[fam];
    html += `<optgroup label="${esc(f.label)}" style="color:${f.ink}">` + items.map((p) =>
      `<option value="${p.id}" style="color:${f.ink}">${esc(p.label)}${onIgdb.has(p.id) ? '   ·  on IGDB' : ''}</option>`).join('') + '</optgroup>';
  });
  sel.innerHTML = html; sel.value = value || '';
}
// Platforms IGDB lists for this game, narrowed to the ones in our list (no duplicates, our order)
function igdbPlatformIds(g) {
  const set = new Set(((g && g.platforms) || []).map((n) => P.detect(n)).filter(Boolean));
  return P.LIST.map((p) => p.id).filter((id) => set.has(id));
}
function renderPlatPreview(g) {
  const box = $('dPlatPreview');
  if (g.playedOn) box.innerHTML = platChip(g.playedOn) + `<span>${esc(P.label(g.playedOn, 'full'))}</span>`;
  else if (g.playedOnLegacy) box.textContent = `Previously typed: "${g.playedOnLegacy}". Pick a platform from the list.`;
  else box.textContent = 'Pick the platform you played on.';
  const ids = igdbPlatformIds(g);
  {
    const sug = ids.filter((id) => id !== g.playedOn);
    if (sug.length) box.insertAdjacentHTML('beforeend', `<div class="plat-suggest"><span class="lbl">On IGDB, tap to set:</span>${sug.map((id) => { const c = P.colorsOf(id); return `<button type="button" class="chip plat" data-suggest="${id}" style="--pc:${c.color};--pt:${c.text}" title="Set Played on to ${esc(P.label(id, 'full'))}">${esc(P.label(id, 'short'))}</button>`; }).join('')}</div>`);
  }
}
$('dPlatPreview').addEventListener('click', (e) => {
  const b = e.target.closest('[data-suggest]'); if (!b) return;
  const g = findGame(openId); if (!g) return;
  g.playedOn = b.dataset.suggest; delete g.playedOnLegacy;
  $('dPlayedOn').value = g.playedOn; renderPlatPreview(g); touch(g);
});

// ------------------------------------------------------------------ stages, history, checklists
const templatesOf = () => state.templates || DEFAULT_TEMPLATES;
const sameArr = (a, b) => JSON.stringify(a || []) === JSON.stringify(b || []);
const todayIso = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
function ensureHistory(g) { if (!Array.isArray(g.history) || !g.history.length) g.history = [{ stage: g.stage, at: g.stageChangedAt || g.createdAt || Date.now() }]; }
function ensureChecks(g, stage) {
  if (!g.checks || typeof g.checks !== 'object') g.checks = {};
  if (!Array.isArray(g.checks[stage])) g.checks[stage] = (templatesOf()[stage] || []).map((t) => ({ t, done: false }));
}
function initGame(g) { ensureHistory(g); ensureChecks(g, g.stage); return g; }
// Every stage change goes through here so the history, the checklist and the publish date stay right
function setStage(g, stage) {
  if (g.stage === stage) return false;
  ensureHistory(g);
  g.stage = stage; g.stageChangedAt = Date.now(); g.history.push({ stage, at: g.stageChangedAt });
  ensureChecks(g, stage);
  if (stage === 'Published' && !g.publishedAt) g.publishedAt = todayIso();
  return true;
}
function promptSend(g) {
  if (!g || g.stage !== 'Published' || g.sentToHitList) return;
  toast(`"${g.name}" is Published`, { label: 'SEND TO HIT LIST', fn: () => { $('toast').classList.add('hidden'); openDetail(g.id); $('dSend').click(); } }, 12000);
}
function checkProgress(g, stage) {
  const list = (g.checks && g.checks[stage]) || [];
  return { done: list.filter((x) => x.done).length, total: list.length };
}
const daysSince = (ms) => Math.max(0, Math.floor((Date.now() - ms) / 86400000));
function stageSince(g) { ensureHistory(g); return g.history[g.history.length - 1].at; }
const compact = (n) => (n == null ? '' : n >= 1e6 ? (n / 1e6).toFixed(n >= 1e7 ? 0 : 1).replace(/\.0$/, '') + 'M' : n >= 1e3 ? (n / 1e3).toFixed(n >= 1e4 ? 0 : 1).replace(/\.0$/, '') + 'K' : String(n));
function ytId(v) {
  v = String(v || '').trim(); if (/^[\w-]{11}$/.test(v)) return v;
  let u; try { u = new URL(/^[a-z]+:\/\//i.test(v) ? v : 'https://' + v); } catch (e) { return ''; }
  const host = u.hostname.replace(/^www\.|^m\./, ''); let id = '';
  if (host === 'youtu.be') id = u.pathname.slice(1).split('/')[0];
  else if (host === 'youtube.com') { if (u.pathname === '/watch') id = u.searchParams.get('v') || ''; else { const m = /^\/(shorts|live|embed|v)\/([\w-]{11})/.exec(u.pathname); if (m) id = m[2]; } }
  return /^[\w-]{11}$/.test(id) ? id : '';
}
function dueChip(g) {
  if (!g.dueDate || DONE_STAGES.includes(g.stage)) return '';
  const n = daysUntil(g.dueDate); if (n === null) return '';
  const d = new Date(g.dueDate + 'T00:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  if (n < 0) return `<span class="chip due over" title="Target date ${esc(g.dueDate)}">OVERDUE ${-n}D</span>`;
  if (n === 0) return '<span class="chip due today" title="Target date is today">DUE TODAY</span>';
  return `<span class="chip due" title="Target date ${esc(g.dueDate)}">DUE ${esc(d.toUpperCase())}</span>`;
}

// ---- Script links: Google Docs/Drive links OR local document files on this PC.
const GOOGLE_HOSTS = ['docs.google.com', 'drive.google.com'];
const SCRIPT_FILE_RE = /^([a-z]:[\\/]|\\\\[^\\]|\/).+\.(txt|md|docx|doc|odt|rtf|pdf|fountain|fdx)$/i;
function googleUrl(v) {
  v = String(v || '').trim(); if (!v || /^[a-z]:[\\/]|^\\\\|^\//i.test(v)) return '';
  if (!/^[a-z]+:\/\//i.test(v)) v = 'https://' + v;
  try { const u = new URL(v); return u.protocol === 'https:' && GOOGLE_HOSTS.includes(u.hostname) ? u.href : ''; } catch (e) { return ''; }
}
function localScriptPath(v) {
  v = String(v || '').trim();
  return SCRIPT_FILE_RE.test(v) && !v.split(/[\\/]/).includes('..') ? v : '';
}
function hasValidScript(v) { return !!(googleUrl(v) || localScriptPath(v)); }
async function openScriptTarget(v) {
  const u = googleUrl(v);
  if (u) { window.open(u, '_blank', 'noopener'); return; }
  const p = localScriptPath(v);
  if (!p) return;
  if (window.chlDesktop && window.chlDesktop.openScript) {
    try { const r = await window.chlDesktop.openScript(p); if (!r.ok) toast(r.error); }
    catch (e) { toast('Could not open script: ' + e.message); }
  } else {
    toast('Opening local files only works in the desktop app.');
  }
}
const driveSearchUrl = (g) => 'https://drive.google.com/drive/search?q=' + encodeURIComponent((g.name || '') + ' type:document');
function renderLinks(g) {
  const s = googleUrl(g.scriptUrl), loc = localScriptPath(g.scriptUrl), sh = googleUrl(g.sheetUrl);
  const openBtn = $('dScriptOpen');
  if (s) { openBtn.href = s; openBtn.classList.remove('disabled'); openBtn.onclick = null; }
  else if (loc) { openBtn.href = '#'; openBtn.classList.remove('disabled'); openBtn.onclick = (e) => { e.preventDefault(); openScriptTarget(loc); }; }
  else { openBtn.removeAttribute('href'); openBtn.classList.add('disabled'); openBtn.onclick = null; }
  $('dScriptPick').classList.toggle('hidden', !window.chlDesktop);
  const shBtn = $('dSheetOpen');
  if (sh) { shBtn.href = sh; shBtn.classList.remove('disabled'); } else { shBtn.removeAttribute('href'); shBtn.classList.add('disabled'); }
  $('dScriptFind').href = driveSearchUrl(g);
  const bad = [];
  if (g.scriptUrl && !s && !loc) bad.push('Use a docs.google.com / drive.google.com link, or a local document path (.docx, .txt, .md, .pdf…).');
  if (g.sheetUrl && !sh) bad.push('The Video Planner link must be a docs.google.com or drive.google.com link.');
  const hint = $('dLinkHint'); hint.className = 'span2 small ' + (bad.length ? 'bad' : 'muted');
  hint.textContent = bad.length ? bad.join(' ') : (s || loc ? '' : 'No script linked yet. Paste a Google Doc link, browse for a local file, or search Drive.');
}
$('dScriptPick').onclick = async () => {
  const g = findGame(openId); if (!g || !window.chlDesktop || !window.chlDesktop.pickScript) return;
  const p = await window.chlDesktop.pickScript(); if (!p) return;
  g.scriptUrl = p; $('dScript').value = p; renderLinks(g); touch(g);
};
const hrs = (n) => (Number.isInteger(n) ? n : n.toFixed(1)) + 'h';

// ------------------------------------------------------------------ board
// Which parts of a board card are shown (Settings → Board cards). Everything is on unless switched off.
const DISPLAY_OPTIONS = [
  ['cover', 'Cover image'], ['studio', 'Studio name'], ['platform', 'Platform played on'], ['release', 'Release year'], ['genre', 'Genre'],
  ['series', 'Series / Franchise'], ['hype', 'Public hype'], ['beat', 'Time to beat'], ['played', 'Hours played'], ['score', 'Your score'], ['due', 'Target date'],
  ['tasks', 'Checklist progress'], ['video', 'Video views'], ['format', 'Video format'], ['script', 'Script button'], ['folder', 'Project folder button'], ['launch', 'Launch button'], ['hitlist', 'On Hit List'], ['owned', 'Ownership label under poster'], ['stuck', 'Days in stage (Writing / Editing alert)'], ['timely', 'Timely flag']
];
const show = (k) => !(state.display && state.display[k] === false);
const PLAY_SVG = '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="M7 4.5v15l13-7.5z" fill="currentColor"/></svg>';

function cardEl(g) {
  const c = document.createElement('div');
  c.className = 'card' + (simpleBoard ? ' simple-card' : ''); c.dataset.id = g.id; c.style.setProperty('--stage', (STAGES.find((s) => s.id === g.stage) || STAGES[0]).color);
  if (simpleBoard) {
    const logo = g.useLogo && g.logo && safeUrl(g.logo);
    c.innerHTML = `<div class="card-body">
      <div class="card-cover-col"><div class="card-cover ${g.cover ? '' : 'none'}" style="background-image:${cssUrl(g.cover)}">${g.cover ? '' : esc((g.name || '?').charAt(0).toUpperCase())}</div></div>
      <div class="card-main">
        ${logo ? `<div class="card-title has-logo"><img class="card-logo ${logoCls(logo)}" loading="lazy" decoding="async" data-src="${esc(logo)}" src="${esc(logoSrc(logo))}" alt="${esc(g.name)}" title="${esc(g.name)}"></div>` : `<div class="card-title">${esc(g.name)}</div>`}
        <div class="card-sub">${esc(formatStudioForTheme(studioOf(g) || 'Unknown studio'))}</div>
      </div>
    </div>`;
    if (logo) fitLogo(logo);
    c.addEventListener('click', () => openDetail(g.id));
    return c;
  }
  const chips = [];
  if (show('platform') && g.playedOn) chips.push(platChip(g.playedOn));
  if (show('release')) chips.push(releaseChip(g));
  if (show('genre') && g.genres && g.genres[0]) chips.push(`<span class="chip">${esc(g.genres[0])}</span>`);
  if (show('series') && g.series) chips.push(`<span class="chip series" title="Series / Franchise">${esc(g.series)}</span>`);
  if (appSettings.useScores && show('score') && g.myScore != null && g.myScore !== '') chips.push(`<span class="chip score" title="Your score">★ ${esc(g.myScore)}/10</span>`);
  if (show('due')) chips.push(dueChip(g));
  if (show('tasks')) { const pr = checkProgress(g, g.stage); if (pr.total) chips.push(`<span class="chip tasks ${pr.done === pr.total ? 'full' : ''}" title="${esc(g.stage)} checklist">TASKS ${pr.done}/${pr.total}</span>`); }
  if (show('video') && g.video && g.video.views != null) chips.push(`<span class="chip video" title="Views on YouTube${g.video.fetchedAt ? ' (updated ' + new Date(g.video.fetchedAt).toLocaleDateString() + ')' : ''}">▶ ${compact(g.video.views)}</span>`);
  const fmtObjs = PL.gameFormats(g).map((fid) => formatById(fid)).filter(Boolean);
  const fmtIconOf = (id) => ({ hitlist: '🏆', bite: '⚡', supercut: '🎬', funny: '😂' }[id] || '▶');
  const partNum = g.part > 0 ? Math.round(Number(g.part)) : 0;
  let partTotal = 0;
  if (partNum > 0) {
    const normN = String(g.name || '').trim().toLowerCase();
    const sibParts = state.games.filter((x) => x.part > 0 && ((g.igdbId && x.igdbId === g.igdbId) || (normN && String(x.name || '').trim().toLowerCase() === normN)));
    partTotal = Math.max(partNum, sibParts.length);
  }
  const showFmtBar = fmtObjs.length > 0 || partNum > 0;
  const beat = g.ttb && (g.ttb.normally || g.ttb.hastily || g.ttb.completely);
  if (show('beat') && beat) chips.push(`<span class="chip" title="IGDB time to beat">BEAT ~${hrs(beat)}</span>`);
  if (show('played') && g.hoursPlayed > 0) chips.push(`<span class="chip">PLAYED ${hrs(g.hoursPlayed)}</span>`);
  if (show('script') && hasValidScript(g.scriptUrl)) chips.push('<span class="chip script" data-open="script" title="Open the linked script">SCRIPT ↗</span>');
  if (show('folder') && g.projectFolder) chips.push('<span class="chip folder" data-open="folder" title="Open project / footage folder">FOLDER ↗</span>');
  if (show('stuck')) { const st = PL.stuck(g); if (st && (st.level !== 'ok' || ['Writing', 'Editing'].includes(g.stage))) { const fc = PL.forecast(g, state.games); chips.push(`<span class="chip stuck-${st.level}" title="${st.days} day${st.days === 1 ? '' : 's'} in ${esc(g.stage)}${fc ? '. Usually about ' + fc.days + ' more days to publish' : ''}">${esc(g.stage.toUpperCase())} ${st.days}d</span>`); } }
  if (show('timely') && g.timely && !DONE_STAGES.includes(g.stage)) chips.push('<span class="chip timely" title="Timely: post soon after release or the event">⚡ TIMELY</span>');
  if (show('hitlist') && g.sentToHitList) chips.push('<span class="chip list" title="Sent to the Critical Hit List">ON HIT LIST</span>');
  const logo = g.useLogo && g.logo && safeUrl(g.logo);
  const launchOn = show('launch');
  const ownObj = show('owned') ? ownershipOf(g.ownership) : null;
  const ownTxt = ownObj ? ownObj.label : '';
  const hypeN = (show('hype') && g.hype > 0) ? Math.min(5, Math.max(0, Math.round(Number(g.hype)))) : 0;
  const launchTip = g.launchTarget ? 'Launch ' + g.name : 'Link a shortcut to launch this game';
  c.classList.toggle('has-launch', launchOn);
  if (fmtObjs.length) {
    c.classList.add('has-fmt');
    c.style.setProperty('--fc', fmtObjs[0].color);
  }
  const fmtBarHtml = showFmtBar ? `<div class="card-fmt-bar">
    <div class="card-fmt-tags">${fmtObjs.length
      ? fmtObjs.map((fm) => `<span class="card-fmt-tag" style="--ftc:${esc(fm.color)}" title="Video format: ${esc(fm.label)}"><span class="card-fmt-dot"></span>${esc(fm.short)}</span>`).join('<span class="card-fmt-plus">·</span>')
      : '<span class="card-fmt-tag" style="--ftc:#94a3b8"><span class="card-fmt-dot"></span>SERIES</span>'}</div>
    ${partNum > 0 ? `<span class="card-part-pill" title="Multi-part video: Part ${partNum}${partTotal > 1 ? ' of ' + partTotal : ''}">PART ${partNum}${partTotal > 1 ? '/' + partTotal : ''}</span>` : ''}
  </div>` : '';
  c.innerHTML = `${fmtBarHtml}<div class="card-body">
    ${(show('cover') || ownTxt || hypeN) ? `<div class="card-cover-col">${show('cover') ? `<div class="card-cover ${g.cover ? '' : 'none'}" style="background-image:${cssUrl(g.cover)}">${g.cover ? '' : esc((g.name || '?').charAt(0).toUpperCase())}${partNum > 0 ? `<span class="cover-part-stamp">P${partNum}</span>` : ''}</div>` : ''}${ownTxt ? `<div class="card-own" style="--oc:${esc(ownObj.color)}" title="Ownership">${esc(ownTxt)}</div>` : ''}${hypeN ? `<div class="card-hype" title="Public hype: ${hypeN}/5" aria-label="Public hype ${hypeN} out of 5">${'🔥'.repeat(hypeN)}</div>` : ''}</div>` : ''}
    <div class="card-main">
      ${logo ? `<div class="card-title has-logo"><img class="card-logo ${logoCls(logo)}" loading="lazy" decoding="async" data-src="${esc(logo)}" src="${esc(logoSrc(logo))}" alt="${esc(g.name)}" title="${esc(g.name)}"></div>` : `<div class="card-title">${esc(g.name)}</div>`}
      ${show('studio') ? `<div class="card-sub">${esc(formatStudioForTheme(studioOf(g) || 'Unknown studio'))}</div>` : ''}
      <div class="chips">${chips.join('')}</div>
    </div>
    ${launchOn ? `<button type="button" class="card-launch${g.launchTarget ? '' : ' unset'}" data-launch title="${esc(launchTip)}" aria-label="${esc(launchTip)}">${PLAY_SVG}</button>` : ''}
  </div>`;
  if (logo) fitLogo(logo);
  c.addEventListener('click', (e) => {
    if (bulkMode) {
      e.stopPropagation();
      if (bulkSelected.has(g.id)) bulkSelected.delete(g.id); else bulkSelected.add(g.id);
      c.classList.toggle('bulk-sel', bulkSelected.has(g.id));
      renderBulkBar();
      return;
    }
    if (e.target.closest('[data-launch]')) { e.stopPropagation(); launchGame(g); return; }
    if (e.target.closest('[data-open="script"]')) { e.stopPropagation(); openScriptTarget(g.scriptUrl); return; }
    if (e.target.closest('[data-open="folder"]')) { e.stopPropagation(); openProjectFolder(g.projectFolder); return; }
    openDetail(g.id);
  });
  if (bulkMode && bulkSelected.has(g.id)) c.classList.add('bulk-sel');
  return c;
}

// ---- launch a game from its card (desktop app only for files; store links also work in a browser)
const STORE_LINK = /^(steam|com\.epicgames\.launcher|goggalaxy|battlenet|uplay|origin2|eadesktop|xbox):\/\//i;
async function runLaunch(g) {
  const t = String(g.launchTarget || '').trim();
  if (window.chlDesktop) {
    try { const r = await window.chlDesktop.launch(t); toast(r.ok ? `Launching "${g.name}"…` : r.error); }
    catch (e) { toast('Could not launch: ' + e.message); }
  } else if (STORE_LINK.test(t)) { window.open(t, '_blank'); toast(`Opening "${g.name}" in your launcher…`); }
  else toast('Launching a file only works in the desktop app. A steam:// link also works in a browser.');
}
async function launchGame(g) {
  if (g.launchTarget) return runLaunch(g);
  if (window.chlDesktop) {                                   // first click: choose the shortcut, then launch
    const picked = await window.chlDesktop.pickLauncher();
    if (!picked) return;
    g.launchTarget = picked; save(true); renderBoard();
    return runLaunch(g);
  }
  openDetail(g.id); setTimeout(() => $('dLaunch').focus(), 60);
  toast('Paste the game\'s steam:// link here (browser mode cannot browse for files).');
}

function renderQuickFilters() {
  const pills = $('qFilterPills'); if (!pills) return;
  if (!state.games.length) { pills.innerHTML = ''; return; }
  const fmts = formatsOf();
  if (qFormat && !fmts.some((f) => f.id === qFormat)) qFormat = '';
  const usedPlats = [...new Set(state.games.map((g) => g.playedOn).filter(Boolean))];
  const usedSeries = [...new Set(state.games.map((g) => (g.series || '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  if (qPlatform && !usedPlats.includes(qPlatform)) qPlatform = '';
  if (qSeries && !usedSeries.includes(qSeries)) qSeries = '';
  let html = `<button type="button" class="qpill${!qFormat ? ' on' : ''}" data-qfmt="">ALL</button>` +
    fmts.map((f) => `<button type="button" class="qpill${qFormat === f.id ? ' on' : ''}" data-qfmt="${esc(f.id)}" style="--fc:${esc(f.color)}">${esc(f.short)}</button>`).join('');
  if (usedPlats.length) {
    html += '<span class="qbar-sep"></span><select id="qPlatSel" class="field" aria-label="Filter by platform"><option value="">All platforms</option>' +
      usedPlats.map((id) => `<option value="${esc(id)}"${qPlatform === id ? ' selected' : ''}>${esc(P.label(id, 'full') || id)}</option>`).join('') + '</select>';
  }
  if (usedSeries.length) {
    html += '<select id="qSeriesSel" class="field" aria-label="Filter by series"><option value="">All series</option>' +
      usedSeries.map((s) => `<option value="${esc(s)}"${qSeries === s ? ' selected' : ''}>${esc(s)}</option>`).join('') + '</select>';
  }
  if (qFormat || qPlatform || qSeries) html += '<button type="button" class="qpill" data-qclear="1">✕ Clear</button>';
  pills.innerHTML = html;
}
$('qFilterBar').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.qclear) { qFormat = ''; qPlatform = ''; qSeries = ''; renderBoardView(); return; }
  if ('qfmt' in b.dataset) { qFormat = b.dataset.qfmt; renderBoardView(); }
});
$('qFilterBar').addEventListener('change', (e) => {
  if (e.target.id === 'qPlatSel') { qPlatform = e.target.value; renderBoardView(); }
  else if (e.target.id === 'qSeriesSel') { qSeries = e.target.value; renderBoardView(); }
});

let colSorts = (() => {
  try { return Object.assign({ Backlogged: 'manual', Planned: 'manual' }, JSON.parse(localStorage.getItem('chl_col_sorts') || '{}')); }
  catch (e) { return { Backlogged: 'manual', Planned: 'manual' }; }
})();
let bulkMode = false;
const bulkSelected = new Set();

function sortStageGames(games, mode) {
  if (!mode || mode === 'manual') return games;
  const arr = games.slice();
  const beatOf = (g) => (g.ttb && (g.ttb.normally || g.ttb.hastily || g.ttb.completely)) || 0;
  if (mode === 'hype') return arr.sort((a, b) => (Number(b.hype) || 0) - (Number(a.hype) || 0));
  if (mode === 'ttb_asc') return arr.sort((a, b) => (beatOf(a) || 9999) - (beatOf(b) || 9999));
  if (mode === 'ttb_desc') return arr.sort((a, b) => beatOf(b) - beatOf(a));
  if (mode === 'release') return arr.sort((a, b) => String(b.releaseDate || '').localeCompare(String(a.releaseDate || '')));
  if (mode === 'due') return arr.sort((a, b) => String(a.dueDate || '9999').localeCompare(String(b.dueDate || '9999')));
  return arr;
}

function renderBulkBar() {
  const bar = $('bulkBar');
  if (!bar) return;
  if (!bulkMode || bulkSelected.size === 0) { bar.classList.add('hidden'); bar.innerHTML = ''; return; }
  bar.classList.remove('hidden');
  const stageOpts = STAGES.map((s) => `<option value="${esc(s.id)}">${esc(s.id)}</option>`).join('');
  const fmtOpts = formatsOf().map((f) => `<option value="${esc(f.id)}">${esc(f.label)}</option>`).join('');
  bar.innerHTML = `
    <b>${bulkSelected.size} SELECTED</b>
    <select id="bulkStageSel" class="field"><option value="">Move to stage…</option>${stageOpts}</select>
    <select id="bulkFmtSel" class="field"><option value="">Set format…</option>${fmtOpts}</select>
    <button type="button" class="btn" id="bulkShelveBtn">Shelve</button>
    <button type="button" class="btn" id="bulkClearBtn">Clear</button>
    <button type="button" class="btn primary" id="bulkDoneBtn">Done</button>`;
  $('bulkStageSel').onchange = (e) => {
    const st = e.target.value; if (!st) return;
    let n = 0;
    bulkSelected.forEach((id) => { const g = findGame(id); if (g && setStage(g, st)) n++; });
    bulkSelected.clear(); save(true); renderBoard(); renderBulkBar();
    toast(`Moved ${n} game${n === 1 ? '' : 's'} to ${st}`);
  };
  $('bulkFmtSel').onchange = (e) => {
    const fid = e.target.value; if (!fid) return;
    let n = 0;
    bulkSelected.forEach((id) => { const g = findGame(id); if (g) { g.formats = [fid]; g.format = fid; g.updatedAt = Date.now(); n++; } });
    bulkSelected.clear(); save(true); renderBoard(); renderBulkBar();
    toast(`Updated format on ${n} game${n === 1 ? '' : 's'}`);
  };
  $('bulkShelveBtn').onclick = () => {
    let n = 0;
    bulkSelected.forEach((id) => { const g = findGame(id); if (g && setStage(g, 'Shelved')) n++; });
    bulkSelected.clear(); save(true); renderBoard(); renderBulkBar();
    toast(`Shelved ${n} game${n === 1 ? '' : 's'}`);
  };
  $('bulkClearBtn').onclick = () => { bulkSelected.clear(); renderBoardView(); renderBulkBar(); };
  $('bulkDoneBtn').onclick = () => { setBulkMode(false); };
}

function setBulkMode(on) {
  bulkMode = !!on;
  if (!bulkMode) bulkSelected.clear();
  document.body.classList.toggle('bulk-mode', bulkMode);
  if ($('bulkToggle')) $('bulkToggle').classList.toggle('on', bulkMode);
  renderBoardView();
  renderBulkBar();
}

const fannedStacks = new Set();
function stackKeyOf(g, stage) {
  if (!g || !(g.part > 0)) return '';
  const base = g.igdbId ? ('igdb:' + g.igdbId) : ('name:' + String(g.name || '').trim().toLowerCase());
  return stage + '|' + base;
}
function syncStackFannedState(stackEl, open) {
  const sk = stackEl.dataset.stackKey || '';
  const count = Number(stackEl.dataset.partCount) || 2;
  const spine = stackEl.querySelector('.stack-spine');
  const fanList = stackEl.querySelector('.part-fan-list');
  const firstPill = stackEl.querySelector('.part-fan-list > .card:first-child .card-part-pill');
  if (stackEl._fanCloseTimer) { clearTimeout(stackEl._fanCloseTimer); stackEl._fanCloseTimer = null; }
  if (open) {
    // Promote .part-fan-list to fixed at its exact viewport rect so it floats above column headers without clipping or shifting
    if (fanList && !fanList.classList.contains('floating')) {
      const r = fanList.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        stackEl.style.minHeight = r.height + 'px';
        fanList.classList.add('floating');
        fanList.style.left = r.left + 'px';
        fanList.style.top = r.top + 'px';
        fanList.style.width = r.width + 'px';
        fanList.style.height = r.height + 'px';
        void fanList.offsetWidth; // flush layout so CSS transition animates smoothly from exact slot
      }
    }
    stackEl.classList.add('fanned');
    if (sk) fannedStacks.add(sk);
    if (spine) {
      spine.title = 'Fold parts back into stack';
      spine.innerHTML = '<span class="stack-spine-n">✕</span>';
    }
    if (firstPill && firstPill.dataset.partLabel) firstPill.textContent = firstPill.dataset.partLabel;
  } else {
    stackEl.classList.remove('fanned');
    if (sk) fannedStacks.delete(sk);
    if (spine) {
      spine.title = `Click to fan out ${count} parts`;
      spine.innerHTML = `<span class="stack-spine-n">${count}</span><span class="stack-spine-ic">☰</span>`;
    }
    if (firstPill) firstPill.textContent = `${count} PARTS`;
    if (fanList && fanList.classList.contains('floating')) {
      stackEl._fanCloseTimer = setTimeout(() => {
        fanList.classList.remove('floating');
        fanList.style.left = ''; fanList.style.top = ''; fanList.style.width = ''; fanList.style.height = '';
        stackEl.style.minHeight = '';
        stackEl._fanCloseTimer = null;
      }, 340);
    }
  }
}
function closeAllFannedStacks(exceptEl) {
  document.querySelectorAll('.part-stack.fanned').forEach((el) => {
    if (el !== exceptEl) syncStackFannedState(el, false);
  });
  if (!exceptEl) fannedStacks.clear();
}
document.addEventListener('click', (ev) => {
  if (!fannedStacks.size) return;
  if (ev.target && ev.target.closest && ev.target.closest('.part-stack.fanned')) return;
  closeAllFannedStacks();
});
document.addEventListener('scroll', (ev) => {
  if (!fannedStacks.size) return;
  if (ev.target && ev.target.closest && ev.target.closest('.modal')) return;
  closeAllFannedStacks();
}, true);
window.addEventListener('resize', () => { if (fannedStacks.size) closeAllFannedStacks(); });

function renderBoardView() {
  renderQuickFilters();
  const board = $('board');
  const q = $('filterInput').value.trim().toLowerCase();
  board.innerHTML = '';
  STAGES.forEach((st) => {
    if (hideArchived && ARCHIVED.includes(st.id)) return;
    const rawGames = state.games.filter((g) => g.stage === st.id);
    const sortMode = (st.id === 'Backlogged' || st.id === 'Planned') ? (colSorts[st.id] || 'manual') : 'manual';
    const games = sortStageGames(rawGames, sortMode);
    const col = document.createElement('section');
    col.className = 'column'; col.style.setProperty('--stage', st.color);
    const sortHtml = (st.id === 'Backlogged' || st.id === 'Planned') ? `<select class="col-sort" data-col-sort="${st.id}" title="Sort ${st.id}">
      <option value="manual"${sortMode === 'manual' ? ' selected' : ''}>Manual</option>
      <option value="hype"${sortMode === 'hype' ? ' selected' : ''}>🔥 Hype</option>
      <option value="ttb_asc"${sortMode === 'ttb_asc' ? ' selected' : ''}>⏱ Shortest</option>
      <option value="ttb_desc"${sortMode === 'ttb_desc' ? ' selected' : ''}>⏱ Longest</option>
      <option value="release"${sortMode === 'release' ? ' selected' : ''}>📅 Newest</option>
      <option value="due"${sortMode === 'due' ? ' selected' : ''}>🎯 Target</option>
    </select>` : '';
    col.innerHTML = `<header class="col-head"><h2>${st.id}</h2>${sortHtml}<span class="col-count">${games.length}</span><button class="col-add" title="Add a game to ${st.id}" aria-label="Add a game to ${st.id}">+</button></header><div class="col-list" data-stage="${st.id}"></div>`;
    col.querySelector('.col-add').onclick = () => openAdd(st.id);
    const selSort = col.querySelector('.col-sort');
    if (selSort) selSort.onchange = () => {
      colSorts[st.id] = selSort.value;
      try { localStorage.setItem('chl_col_sorts', JSON.stringify(colSorts)); } catch (e) {}
      renderBoardView();
    };
    const list = col.querySelector('.col-list');

    // Group multi-part cards (part > 0) of the same game in this column into a collapsible deck
    const partGroups = new Map();
    games.forEach((g) => {
      const sk = stackKeyOf(g, st.id);
      if (!sk) return;
      if (!partGroups.has(sk)) partGroups.set(sk, []);
      partGroups.get(sk).push(g);
    });
    const renderedStacks = new Set();

    const isDim = (g) => {
      const fmtLabels = PL.gameFormats(g).map((fid) => (formatById(fid) || {}).label || '').join(' ');
      const missText = q && ![g.name, studioOf(g), g.series || '', (g.genres || []).join(' '), P.label(g.playedOn, 'full'), (g.platforms || []).join(' '), fmtLabels, g.part ? 'part ' + g.part : ''].join(' ').toLowerCase().includes(q);
      const missFmt = qFormat && !PL.gameFormats(g).includes(qFormat);
      const missPlat = qPlatform && g.playedOn !== qPlatform;
      const missSeries = qSeries && (g.series || '').trim() !== qSeries;
      return !!(missText || missFmt || missPlat || missSeries);
    };

    games.forEach((g) => {
      const sk = stackKeyOf(g, st.id);
      const grp = sk ? partGroups.get(sk) : null;
      if (grp && grp.length >= 2 && !bulkMode) {
        if (renderedStacks.has(sk)) return;
        renderedStacks.add(sk);
        const sortedParts = grp.slice().sort((a, b) => (a.part || 0) - (b.part || 0));
        const allDim = sortedParts.every(isDim);
        const isFanned = fannedStacks.has(sk);
        const n = sortedParts.length;
        const mid = (n - 1) / 2;
        const maxAng = n === 2 ? 6 : (n === 3 ? 8 : Math.min(11, 6 + n));
        const stepY = n === 2 ? 26 : (n === 3 ? 24 : Math.max(18, Math.round(76 / n)));
        const stepX = n <= 3 ? 18 : Math.max(12, Math.round(48 / (n - 1)));

        const stackEl = document.createElement('div');
        stackEl.className = 'part-stack';
        stackEl.dataset.stackIds = sortedParts.map((x) => x.id).join(',');
        stackEl.dataset.stackKey = sk;
        stackEl.dataset.partCount = String(n);
        if (allDim) stackEl.classList.add('dim');

        const spine = document.createElement('button');
        spine.type = 'button';
        spine.className = 'stack-spine';
        spine.title = `Click to fan out ${n} parts`;
        spine.innerHTML = `<span class="stack-spine-n">${n}</span><span class="stack-spine-ic">☰</span>`;
        spine.onclick = (ev) => {
          ev.stopPropagation();
          const willOpen = !stackEl.classList.contains('fanned');
          closeAllFannedStacks(willOpen ? stackEl : null);
          syncStackFannedState(stackEl, willOpen);
        };
        stackEl.appendChild(spine);

        // Render all parts in DOM so opening & closing smoothly animate in place without shifting the spine button
        const fanList = document.createElement('div');
        fanList.className = 'part-fan-list';
        sortedParts.forEach((pg, i) => {
          const c = cardEl(pg);
          const norm = mid > 0 ? (i - mid) / mid : 0; // -1 (top) .. 0 (mid) .. +1 (bottom)
          const rot = (norm * maxAng).toFixed(1) + 'deg';
          const yOff = Math.round((i - mid) * stepY) + 'px';
          const xOff = Math.round(i * stepX) + 'px'; // cascade slightly right so every part's right edge peeks out cleanly
          const z = n - i; // Part 1 is ALWAYS the top layer, Part 2 below it, Part 3 below that
          c.style.setProperty('--fan-rot', rot);
          c.style.setProperty('--fan-y', yOff);
          c.style.setProperty('--fan-x', xOff);
          c.style.setProperty('--fan-z', String(z));
          c.style.setProperty('--fan-d', (i * 22) + 'ms');
          const edge = document.createElement('span');
          edge.className = 'fan-part-edge';
          edge.textContent = 'P' + (pg.part || (i + 1));
          c.appendChild(edge);
          if (i === 0) {
            const pill = c.querySelector('.card-part-pill');
            if (pill) {
              pill.dataset.partLabel = pill.textContent;
              if (!isFanned) pill.textContent = `${n} PARTS`;
            }
          }
          if (isDim(pg)) c.classList.add('dim');
          fanList.appendChild(c);
        });
        stackEl.appendChild(fanList);
        list.appendChild(stackEl);
        if (isFanned) requestAnimationFrame(() => syncStackFannedState(stackEl, true));
        return;
      }

      const c = cardEl(g);
      if (isDim(g)) c.classList.add('dim');
      list.appendChild(c);
    });
    board.appendChild(col);
    if (!bulkMode) {
      new Sortable(list, {
        group: 'cards', animation: 160, ghostClass: 'ghost', chosenClass: 'chosen', delay: 120, delayOnTouchOnly: true,
        onStart: () => {
          draggingBoardCard = true;
          dragOverCancel = false;
          const z = $('dragCancelZone'); if (z) z.classList.add('active');
        },
        onMove: () => !dragOverCancel,
        onEnd: (evt) => {
          const didCancel = dragOverCancel;
          const item = evt && evt.item;
          draggingBoardCard = false;
          dragOverCancel = false;
          document.body.classList.remove('drag-cancel-hover');
          const z = $('dragCancelZone'); if (z) z.classList.remove('active', 'over');
          if (didCancel && item) {
            setTimeout(() => cancelDraggedItem(item), 0);
          } else {
            setTimeout(onDragEnd, 0);
          }
        }
      });
    }
  });
  const empty = state.games.length === 0;
  $('emptyState').classList.toggle('hidden', !empty);
  $('emptyImportYt').classList.toggle('hidden', !(appSettings.youtubeHasKey && appSettings.youtubeChannel));
  $('board').style.visibility = empty ? 'hidden' : 'visible';
  renderBulkBar();
}

let draggingBoardCard = false;
let dragOverCancel = false;
function updateDragCancelHit(cx, cy) {
  if (!draggingBoardCard) return;
  const z = $('dragCancelZone');
  if (!z) return;
  const r = z.getBoundingClientRect();
  const hit = cx >= r.left && cx <= r.right && cy >= r.top && cy <= r.bottom;
  if (hit !== dragOverCancel) {
    dragOverCancel = hit;
    z.classList.toggle('over', hit);
    document.body.classList.toggle('drag-cancel-hover', hit);
  }
}
document.addEventListener('dragover', (e) => {
  if (!draggingBoardCard) return;
  updateDragCancelHit(e.clientX, e.clientY);
  if (dragOverCancel) e.preventDefault();
}, true);
document.addEventListener('pointermove', (e) => {
  if (draggingBoardCard) updateDragCancelHit(e.clientX, e.clientY);
}, true);

function cancelDraggedItem(item) {
  const byId = new Map(state.games.map((g) => [g.id, g]));
  const ids = item.dataset.stackIds ? item.dataset.stackIds.split(',') : (item.dataset.id ? [item.dataset.id] : []);
  const cancelled = [];
  ids.forEach((id) => {
    const g = byId.get(id);
    if (!g) return;
    const prevStage = g.stage;
    if (setStage(g, 'Cancelled')) cancelled.push({ g, prevStage });
  });
  if (cancelled.length) {
    save(true); renderBoard();
    const lbl = cancelled.length === 1 ? `Moved "${cancelled[0].g.name}" to Cancelled` : `Moved ${cancelled.length} entries to Cancelled`;
    toast(lbl, {
      label: 'Undo',
      fn: () => { cancelled.forEach(({ g, prevStage }) => setStage(g, prevStage)); save(true); renderBoard(); }
    }, 6000);
  } else {
    renderBoard();
  }
}

// Rebuild the master order from what is on screen (cards hidden by the filter or inside stacks stay intact)
function onDragEnd() {
  const byId = new Map(state.games.map((g) => [g.id, g]));
  const next = []; const seen = new Set(); const moved = [];
  const pushGame = (id, stage) => {
    const g = byId.get(id); if (!g || seen.has(g.id)) return;
    if (setStage(g, stage)) moved.push(g);
    next.push(g); seen.add(g.id);
  };
  document.querySelectorAll('.col-list').forEach((list) => {
    const stage = list.dataset.stage;
    [...list.children].forEach((c) => {
      if (c.dataset.stackIds) {
        c.dataset.stackIds.split(',').forEach((id) => pushGame(id, stage));
      } else if (c.dataset.id) {
        pushGame(c.dataset.id, stage);
      }
    });
  });
  state.games.forEach((g) => { if (!seen.has(g.id)) next.push(g); });   // games in hidden (archived) columns
  state.games = next;
  save(true); renderBoard();
  promptSend(moved.find((g) => g.stage === 'Published'));
}

// ------------------------------------------------------------------ add game
function fillStageSelect(sel, value) {
  sel.innerHTML = STAGES.map((s) => `<option value="${s.id}">${s.id}</option>`).join('');
  sel.value = value || 'Backlogged';
}
function openAdd(stage) {
  fillStageSelect($('addStage'), stage || 'Backlogged');
  $('addNotice').classList.toggle('hidden', appSettings.igdbConfigured);
  $('searchInput').value = ''; $('searchInput').disabled = !appSettings.igdbConfigured;
  document.querySelector('#addModal .manual').open = !appSettings.igdbConfigured;   // manual add is the main path until IGDB is set up
  $('searchResults').innerHTML = appSettings.igdbConfigured ? '<div class="hint">Type at least two letters to search IGDB.</div>' : '';
  openModal('addModal');
  setTimeout(() => (appSettings.igdbConfigured ? $('searchInput') : $('manName')).focus(), 30);
}

let searchTimer = null;
$('searchInput').addEventListener('input', () => {
  clearTimeout(searchTimer);
  const q = $('searchInput').value.trim();
  if (q.length < 2) { $('searchResults').innerHTML = '<div class="hint">Type at least two letters to search IGDB.</div>'; return; }
  searchTimer = setTimeout(() => runSearch(q), 350);
});

async function runSearch(q) {
  const seq = ++searchSeq; const box = $('searchResults');
  box.innerHTML = '<div class="hint">Searching…</div>';
  try {
    const { results } = await api('/api/igdb/search?q=' + encodeURIComponent(q));
    if (seq !== searchSeq) return;
    if (!results.length) { box.innerHTML = '<div class="hint">No games found. Try fewer words, or add it manually below.</div>'; return; }
    box.innerHTML = '';
    results.forEach((r) => {
      const dup = state.games.find((g) => g.igdbId === r.igdbId);
      const el = document.createElement('div'); el.className = 'result';
      el.innerHTML = `<div class="card-cover ${r.coverUrl ? '' : 'none'}" style="background-image:${r.coverUrl ? `url('${esc(r.coverUrl)}')` : 'none'}">${r.coverUrl ? '' : '?'}</div>
        <div class="result-info"><b>${esc(r.name)}</b>
          <div>${esc((r.developers || []).join(', ') || 'Unknown studio')} · ${esc(r.releaseDate ? r.releaseDate.slice(0, 4) : 'TBA')}</div>
          <div>${esc((r.platforms || []).slice(0, 4).join(', '))}</div></div>
        <button class="btn ${dup ? '' : 'primary'}">${dup ? 'ON BOARD' : 'ADD'}</button>`;
      el.querySelector('button').onclick = (ev) => { if (dup) { closeModal('addModal'); openDetail(dup.id); } else addFromIgdb(r, ev.currentTarget); };
      box.appendChild(el);
    });
  } catch (e) { if (seq === searchSeq) box.innerHTML = `<div class="err">${esc(e.message)}</div>`; }
}

function gameFromIgdb(d, existing) {
  const g = d.game;
  // Genres are only replaced when you haven't set them by hand. "Untouched" = empty, the automatic pick, or the old raw IGDB order.
  const ex = existing || {};
  const untouched = !ex.genres || !ex.genres.length || (!ex.genresManual && (sameArr(ex.genres, ex.genresAuto) || sameArr(ex.genres, g.igdbGenres)));
  return Object.assign(existing || {}, {
    igdbGenres: g.igdbGenres || [], igdbThemes: g.igdbThemes || [],
    genres: untouched ? g.genres : ex.genres, genresAuto: untouched ? g.genres : ex.genresAuto,
    igdbId: g.igdbId, slug: g.slug, summary: g.summary, developers: g.developers, publishers: g.publishers, platforms: g.platforms,
    releaseDate: g.releaseDate, igdbHypes: g.hypes, follows: g.follows, rating: g.rating,
    cover: ex.coverCustom ? ex.cover : (g.cover || ex.cover || ''), banner: ex.bannerCustom ? ex.banner : (g.banner || ex.banner || ''),   // art you picked yourself is kept
    coverId: g.coverId || ex.coverId || null,
    coverRemote: ex.coverCustom ? (ex.coverRemote || '') : (g.coverId ? `https://images.igdb.com/igdb/image/upload/t_cover_big/${g.coverId}.jpg` : (ex.coverRemote || '')),
    ttb: d.ttb, syncedAt: Date.now()
  });
}

async function addFromIgdb(r, btn) {
  btn.disabled = true; btn.textContent = 'ADDING…';
  try {
    const d = await api('/api/igdb/game/' + r.igdbId);
    const g = gameFromIgdb(d, { id: uid(), name: d.game.name, stage: $('addStage').value, playedOn: '', hoursPlayed: 0, hype: 0, sentToHitList: false, createdAt: Date.now() });
    const only = igdbPlatformIds(g); if (only.length === 1) g.playedOn = only[0];   // single-platform game: pre-fill, still editable
    initGame(g); state.games.unshift(g);
    save(true); renderBoard(); closeModal('addModal');
    toast(`Added "${g.name}" to ${g.stage}` + (d.warnings.length ? ` (${d.warnings[0]})` : ''));
  } catch (e) { btn.disabled = false; btn.textContent = 'ADD'; toast(e.message); }
}

$('manAdd').onclick = () => {
  const name = $('manName').value.trim(); if (!name) { $('manName').focus(); return; }
  state.games.unshift(initGame({ id: uid(), igdbId: null, name, developers: csv($('manStudio').value), publishers: [], genres: [], platforms: [], releaseDate: '', stage: $('addStage').value, playedOn: '', hoursPlayed: 0, hype: 0, cover: '', banner: '', ttb: null, sentToHitList: false, createdAt: Date.now() }));
  $('manName').value = ''; $('manStudio').value = '';
  save(true); renderBoard(); closeModal('addModal'); toast(`Added "${name}"`);
};
$('manName').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('manAdd').click(); });

// ------------------------------------------------------------------ detail drawer
let detailTimer = null;
function openDetail(id) {
  const g = findGame(id); if (!g) return;
  openId = id;
  fillStageSelect($('dStage'), g.stage);
  $('dBanner').style.backgroundImage = cssUrl(g.banner || g.cover);
  $('dHeading').textContent = g.name;
  $('dName').value = g.name || '';
  $('dStudio').value = studioOf(g);
  $('dRelease').value = g.releaseDate || '';
  $('dGenres').value = (g.genres || []).join(', ');
  fillPlatformSelect($('dPlayedOn'), g.playedOn, g); renderPlatPreview(g);
  $('dHours').value = g.hoursPlayed || '';
  $('dSeries').value = g.series || '';
  const allSeries = [...new Set(state.games.map((x) => (x.series || '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  $('seriesList').innerHTML = allSeries.map((s) => `<option value="${esc(s)}">`).join('');
  $('dOwned').innerHTML = '<option value="">Not set</option>' + ownershipsOf().map((o) => `<option value="${esc(o.id)}">${esc(o.label)}</option>`).join('');
  $('dOwned').value = ownershipOf(g.ownership) ? g.ownership : '';
  $('dScoreWrap').classList.toggle('hidden', !appSettings.useScores);
  $('dScore').value = g.myScore == null ? '' : g.myScore; $('dDue').value = g.dueDate || '';
  $('dPart').value = g.part > 0 ? g.part : '';
  renderSiblings(g);
  renderDetailFormats(g); renderGcal(g);
  $('dSend').classList.toggle('hidden', appSettings.showHitList === false);
  renderGenreSug(g); renderChecks(g); renderLaunch(g); renderArt(g);
  $('dVideo').value = g.videoUrl || ''; renderVideo(g);
  $('dScript').value = g.scriptUrl || ''; $('dSheet').value = g.sheetUrl || ''; renderLinks(g);
  if ($('dScriptDetails')) $('dScriptDetails').open = false;
  renderCardScriptMini(g);
  dAwardsEd.set(g.awards);
  $('dTimely').value = g.timely ? '1' : '';
  renderPlan(g);
  renderPips(g.hype || 0);
  renderFacts(g);
  $('dSummary').textContent = g.summary || '';
  $('dWarn').classList.add('hidden');
  $('dIgdbLink').classList.toggle('hidden', !g.slug);
  if (g.slug) $('dIgdbLink').href = 'https://www.igdb.com/games/' + encodeURIComponent(g.slug);
  $('dRefresh').classList.toggle('hidden', !g.igdbId);
  $('dSynced').textContent = g.syncedAt ? 'Last synced with IGDB: ' + new Date(g.syncedAt).toLocaleString() : (g.igdbId ? '' : 'Added manually (not linked to IGDB).');
  ['dDetailsBox', 'plPack', 'dAboutBox', 'dChecksBox', 'dPubBox', 'dArtBox'].forEach((boxId) => { const el = $(boxId); if (el) el.open = true; });
  $('dSaved').textContent = '';
  openModal('detailModal');
  syncDiscordPresence();
}

// ---- genre: tap a label to make it the headline (or go back to the automatic pick)
function renderGenreSug(g) {
  const box = $('dGenreSug');
  const cands = GN.candidates(g.igdbGenres && g.igdbGenres.length ? g.igdbGenres : (g.genres || []), g.igdbThemes || []);
  (g.genres || []).forEach((x) => { if (!cands.some((c) => c.toLowerCase() === x.toLowerCase())) cands.push(x); });
  const cur = (g.genres || [])[0];
  let html = cands.length > 1 ? '<span class="lbl">Make first:</span>' + cands.map((c) => `<button type="button" class="chip gsug${cur && cur.toLowerCase() === c.toLowerCase() ? ' on' : ''}" data-genre="${esc(c)}">${esc(c)}</button>`).join('') : '';
  if (g.genresManual && (g.igdbGenres || []).length) html += '<button type="button" class="chip gsug" data-genre-auto="1" title="Let the app pick the genre order again">↺ auto</button>';
  box.innerHTML = html;
}
$('dGenreSug').addEventListener('click', (e) => {
  const g = findGame(openId); if (!g) return;
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.genreAuto) { g.genres = GN.order(g.igdbGenres || [], g.igdbThemes || []); g.genresAuto = g.genres.slice(); g.genresManual = false; }
  else if (b.dataset.genre) { const pick = b.dataset.genre; g.genres = [pick].concat((g.genres || []).filter((x) => x.toLowerCase() !== pick.toLowerCase())); g.genresManual = true; }
  else return;
  $('dGenres').value = g.genres.join(', '); renderGenreSug(g); touch(g);
});

function renderPips(n) {
  const box = $('dHype'); box.innerHTML = '';
  for (let i = 1; i <= 5; i++) {
    const b = document.createElement('button'); b.type = 'button'; b.className = 'pip' + (i <= n ? ' on' : ''); b.textContent = i; b.setAttribute('aria-label', 'Hype ' + i);
    b.onclick = () => { const g = findGame(openId); if (!g) return; g.hype = g.hype === i ? 0 : i; renderPips(g.hype); touch(g); };
    box.appendChild(b);
  }
}

function renderFacts(g) {
  const f = [];
  const add = (label, value, unit) => f.push(`<div class="fact"><span>${label}</span><b>${esc(value)}${unit ? ` <small>${unit}</small>` : ''}</b></div>`);
  if (g.ttb) {
    if (g.ttb.hastily) add('Rushed', g.ttb.hastily, 'hrs');
    if (g.ttb.normally) add('Main story', g.ttb.normally, 'hrs');
    if (g.ttb.completely) add('Completionist', g.ttb.completely, 'hrs');
  }
  if (g.igdbHypes != null) add('IGDB hype', g.igdbHypes, 'follows pre-release');
  if (g.follows != null) add('IGDB followers', g.follows);
  if (g.rating != null) add('IGDB rating', g.rating, '/ 100');
  if ((g.publishers || []).length) add('Publisher', g.publishers.join(', '));
  if ((g.platforms || []).length) add('Platforms', g.platforms.length + ' on IGDB');
  $('dFacts').innerHTML = f.join('') || '<div class="muted small">No IGDB data on this card yet.</div>';
  $('dFacts').title = (g.platforms || []).join(', ');
}

// edits write straight to the game and save
function touch(g) { save(false); $('dSaved').textContent = 'Saving…'; $('dSaved').className = 'save-status saving'; clearTimeout(detailTimer); detailTimer = setTimeout(() => { $('dSaved').textContent = 'Saved'; $('dSaved').className = 'save-status'; }, 600); $('dHeading').textContent = g.name; }
const bind = (id, apply) => $(id).addEventListener('input', () => { const g = findGame(openId); if (!g) return; apply(g, $(id).value); touch(g); });
bind('dName', (g, v) => { g.name = v; $('dScriptFind').href = driveSearchUrl(g); });
bind('dScript', (g, v) => { g.scriptUrl = v.trim(); renderLinks(g); });
bind('dSheet', (g, v) => { g.sheetUrl = v.trim(); renderLinks(g); });
bind('dStudio', (g, v) => { g.developers = csv(v); });
bind('dRelease', (g, v) => { g.releaseDate = v; });
bind('dGenres', (g, v) => { g.genres = csv(v); g.genresManual = true; renderGenreSug(g); });
bind('dScore', (g, v) => { const n = parseFloat(v); g.myScore = Number.isFinite(n) ? Math.min(10, Math.max(0, n)) : null; });
bind('dDue', (g, v) => { g.dueDate = v; renderGcal(g); });
bind('dVideo', (g, v) => { g.videoUrl = v.trim(); renderVideo(g); });
bind('dPlayedOn', (g, v) => { g.playedOn = v; delete g.playedOnLegacy; renderPlatPreview(g); });
bind('dSeries', (g, v) => { const s = v.trim().slice(0, 60); if (s) g.series = s; else delete g.series; });
bind('dOwned', (g, v) => { if (ownershipOf(v)) g.ownership = v; else delete g.ownership; });
bind('dTimely', (g, v) => { if (v) g.timely = true; else delete g.timely; });
bind('dHours', (g, v) => { g.hoursPlayed = Math.max(0, parseFloat(v) || 0); });
// planned Hit List awards: a note on the game that travels with it into the Send dialog (awards.js draws the picker)
const dAwardsEd = CHL_AWARDS.mountEditor($('dAwards'), { onChange: (list) => { const g = findGame(openId); if (!g) return; g.awards = list; touch(g); } });
$('dStage').addEventListener('change', () => {
  const g = findGame(openId); if (!g) return;
  setStage(g, $('dStage').value); renderChecks(g); touch(g);
  if (g.stage === 'Published' && !g.sentToHitList) toast(`"${g.name}" is Published`, { label: 'SEND TO HIT LIST', fn: () => { $('toast').classList.add('hidden'); $('dSend').click(); } }, 12000);
});

$('dRefresh').onclick = async () => {
  const g = findGame(openId); if (!g || !g.igdbId) return;
  const b = $('dRefresh'); b.disabled = true; b.textContent = '↻ Refreshing…';
  try {
    const d = await api('/api/igdb/game/' + g.igdbId);
    gameFromIgdb(d, g);                       // updates IGDB facts only; your title, stage, hours and hype stay
    if (d.game.releaseDate) $('dRelease').value = g.releaseDate;
    $('dStudio').value = studioOf(g); $('dGenres').value = (g.genres || []).join(', '); renderGenreSug(g);
    fillPlatformSelect($('dPlayedOn'), g.playedOn, g); renderPlatPreview(g);
    $('dBanner').style.backgroundImage = cssUrl(g.banner || g.cover); renderArt(g);
    renderFacts(g); $('dSummary').textContent = g.summary || '';
    $('dSynced').textContent = 'Last synced with IGDB: ' + new Date(g.syncedAt).toLocaleString();
    const w = $('dWarn'); if (d.warnings.length) { w.textContent = d.warnings.join(' '); w.classList.remove('hidden'); } else w.classList.add('hidden');
    save(true); toast('Refreshed from IGDB');
  } catch (e) { toast(e.message); }
  b.disabled = false; b.textContent = '↻ Refresh from IGDB';
};

$('dDelete').onclick = () => {
  const g = findGame(openId); if (!g) return;
  confirmBox(`Delete "${g.name}" from the board?`, 'DELETE', () => {
    const at = state.games.findIndex((x) => x.id === g.id);
    state.games = state.games.filter((x) => x.id !== g.id);
    closeModal('detailModal'); save(true); renderBoard();
    toast(`Deleted "${g.name}"`, { label: 'UNDO', fn: () => {
      if (!state.games.some((x) => x.id === g.id)) state.games.splice(Math.min(at, state.games.length), 0, g);
      $('toast').classList.add('hidden'); save(true); renderBoard();
    } }, 10000);
  });
};


// ------------------------------------------------------------------ scratchpad & packaging (drawer)
const planOf = (g) => { g.plan = PL.normalize(g.plan); return g.plan; };
const planTouch = (g) => { renderPlanSums(g); touch(g); };
function renderPlanSums(g) {
  const p = planOf(g);
  $('plNotesSum').textContent = (p.notes.trim() || p.angle.trim() || p.hook.trim()) ? 'has notes' : 'empty';
  const n = p.titles.filter(Boolean).length;
  const tn = p.thumbs.filter(Boolean).length;
  const parts = [];
  if (p.chosen >= 0 && p.titles[p.chosen]) parts.push('title chosen');
  else if (n) parts.push(n + '/3 titles');
  if (tn) parts.push(tn + '/3 thumbs');
  $('plPackSum').textContent = parts.length ? parts.join(' · ') : 'empty';
}
function renderTitles(g) {
  const p = planOf(g);
  $('plTitles').innerHTML = p.titles.map((t, i) => `<div class="ttl"><button type="button" class="pick${p.chosen === i ? ' on' : ''}" data-i="${i}" title="Use this title" aria-label="Choose title ${i + 1}"></button><input class="field" data-i="${i}" value="${esc(t)}" maxlength="120" placeholder="Title option ${i + 1}"><small class="muted">${t.length ? t.length + (t.length > 60 ? ' (may cut off)' : '') : ''}</small></div>`).join('');
}
let thumbPickSlot = -1;
let tcState = {
  pkgTab: 'thumb', selectedGameId: '', libQuery: '', sort: 'stage', view: 'canvas', selectedKey: '',
  ovSafe: true, ovBadge: true, ovHover: true, ovProg: true, durType: 'standard', durCustom: 'PREMIERE', titleText: '',
  collapsedStages: (() => { try { const a = JSON.parse(localStorage.getItem('chl_pkg_collapsed') || '[]'); return new Set(Array.isArray(a) ? a : []); } catch (e) { return new Set(); } })()
};

function renderThumbs(g) {
  const p = planOf(g);
  $('plThumbs').innerHTML = p.thumbs.map((src, i) => {
    const ok = safeUrl(src);
    if (!ok) return `<div class="th-slot" data-th-slot="${i}" title="Attach thumbnail version ${i + 1}"><span class="th-empty">+ THUMB ${i + 1}</span></div>`;
    const isWin = p.chosenThumb === i;
    return `<div class="th-slot filled${isWin ? ' winner' : ''}" data-th-prev="${i}" title="Open V${i + 1} in Thumbnail Checker">
      <img src="${esc(ok)}" alt="Thumbnail ${i + 1}">
      <span class="th-badge">V${i + 1}</span>
      <div class="th-acts">
        <button type="button" class="th-btn win${isWin ? ' on' : ''}" data-th-win="${i}" title="Pick as winner">★</button>
        <button type="button" class="th-btn" data-th-slot="${i}" title="Replace image">↻</button>
        <button type="button" class="th-btn del" data-th-del="${i}" title="Remove">✕</button>
      </div>
    </div>`;
  }).join('');
}
function openThumbnailPage(gameId, slotIdx, pkgTab) {
  if (pkgTab) tcState.pkgTab = pkgTab;
  if (gameId) {
    const g = findGame(gameId);
    if (g) {
      tcState.selectedGameId = g.id;
      const p = planOf(g);
      tcState.titleText = (p.chosen >= 0 && p.titles[p.chosen]) || p.titles.find(Boolean) || g.name || '';
      const idx = (slotIdx >= 0 && safeUrl(p.thumbs[slotIdx])) ? slotIdx : p.thumbs.findIndex((u) => !!safeUrl(u));
      tcState.selectedKey = idx >= 0 ? `g:${g.id}:${idx}` : '';
    }
  }
  if (!$('detailModal').classList.contains('hidden')) closeModal('detailModal');
  if (!$('settingsModal').classList.contains('hidden')) closeModal('settingsModal');
  view = 'thumbnail';
  try { localStorage.setItem('chl_view', view); } catch (e) {}
  renderBoard();
}
$('plThumbCheckerBtn').addEventListener('click', () => {
  const g = findGame(openId);
  openThumbnailPage(g ? g.id : '', -1, 'thumb');
});
if ($('plEditDescBtn')) {
  $('plEditDescBtn').addEventListener('click', () => {
    const g = findGame(openId);
    openThumbnailPage(g ? g.id : '', -1, 'desc');
  });
}
if ($('setOpenPkgTpls')) {
  $('setOpenPkgTpls').addEventListener('click', () => openThumbnailPage('', -1, 'templates'));
}
$('plThumbs').addEventListener('click', (e) => {
  const g = findGame(openId); if (!g) return;
  const p = planOf(g);
  const winBtn = e.target.closest('[data-th-win]');
  if (winBtn) { e.stopPropagation(); const i = +winBtn.dataset.thWin; p.chosenThumb = p.chosenThumb === i ? -1 : i; renderThumbs(g); planTouch(g); return; }
  const delBtn = e.target.closest('[data-th-del]');
  if (delBtn) { e.stopPropagation(); const i = +delBtn.dataset.thDel; p.thumbs[i] = ''; p.thumbDates[i] = 0; if (p.chosenThumb === i) p.chosenThumb = -1; renderThumbs(g); planTouch(g); return; }
  const slotBtn = e.target.closest('[data-th-slot]');
  if (slotBtn) { e.stopPropagation(); thumbPickSlot = +slotBtn.dataset.thSlot; $('plThumbFile').value = ''; $('plThumbFile').click(); return; }
  const prevBtn = e.target.closest('[data-th-prev]');
  if (prevBtn) { openThumbnailPage(g.id, +prevBtn.dataset.thPrev); }
});
$('plThumbFile').addEventListener('change', async (e) => {
  const file = e.target.files && e.target.files[0];
  if (!file) return;
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) { toast('Please pick a PNG, JPG, or WebP image.'); return; }
  try {
    const r = await fetch('/api/thumb/upload', { method: 'POST', headers: { 'Content-Type': file.type }, body: file });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error || 'Upload failed');
    if (thumbPickSlot === -99) {
      // Standalone import directly on the PACKAGING page
      state.standaloneThumbs = Array.isArray(state.standaloneThumbs) ? state.standaloneThumbs : [];
      const item = { id: uid(), path: j.path, name: file.name.replace(/\.[^.]+$/, ''), importedAt: Date.now() };
      state.standaloneThumbs.unshift(item);
      tcState.selectedGameId = '';
      tcState.selectedKey = `s:${item.id}`;
      tcState.titleText = item.name;
      tcState.pkgTab = 'thumb';
      save(true);
      renderThumbnailPage();
      toast('Thumbnail imported');
      return;
    }
    if (thumbPickSlot === -98) {
      // Attach directly to the currently selected video in the PACKAGING page
      const g = findGame(tcState.selectedGameId);
      if (!g) return;
      const p = planOf(g);
      let slot = p.thumbs.findIndex((u) => !safeUrl(u));
      if (slot < 0) slot = 0;
      p.thumbs[slot] = j.path;
      p.thumbDates[slot] = Date.now();
      tcState.selectedKey = `g:${g.id}:${slot}`;
      tcState.pkgTab = 'thumb';
      g.updatedAt = Date.now();
      save(true);
      renderThumbnailPage();
      toast(`Thumbnail V${slot + 1} attached to ${g.name}`);
      return;
    }
    const g = findGame(openId);
    if (!g || thumbPickSlot < 0) return;
    const p = planOf(g);
    p.thumbs[thumbPickSlot] = j.path;
    p.thumbDates[thumbPickSlot] = Date.now();
    renderThumbs(g); planTouch(g);
    toast(`Thumbnail V${thumbPickSlot + 1} attached`);
  } catch (err) { toast('Thumbnail upload failed: ' + err.message); }
});
function renderPlan(g) {
  const p = planOf(g);
  $('plNotes').value = p.notes; $('plAngle').value = p.angle; $('plHook').value = p.hook; $('plNotesBox').open = false;
  $('plThumb').value = p.thumb;
  renderTitles(g); renderThumbs(g); renderPlanSums(g);
}
function renderDetailFormats(g) {
  const active = PL.gameFormats(g);
  $('dFormats').innerHTML = formatsOf().map((f) => {
    const on = active.includes(f.id);
    return `<button type="button" class="fmt-ed-btn${on ? ' on' : ''}" data-dfmt="${esc(f.id)}" style="--fc:${esc(f.color)}">${esc(f.label)}</button>`;
  }).join('');
  $('dSplitFmt').classList.toggle('hidden', active.length < 2);
}
function spawnSiblingCard(src, overrides) {
  const copy = {
    id: uid(),
    name: src.name,
    igdbId: src.igdbId || null,
    slug: src.slug || '',
    summary: src.summary || '',
    developers: (src.developers || []).slice(),
    publishers: (src.publishers || []).slice(),
    genres: (src.genres || []).slice(),
    genresAuto: (src.genresAuto || []).slice(),
    igdbGenres: (src.igdbGenres || []).slice(),
    igdbThemes: (src.igdbThemes || []).slice(),
    platforms: (src.platforms || []).slice(),
    releaseDate: src.releaseDate || '',
    igdbHypes: src.igdbHypes || null,
    follows: src.follows || null,
    rating: src.rating || null,
    playedOn: src.playedOn || '',
    series: src.series || '',
    ownership: src.ownership || '',
    hype: src.hype || 0,
    hoursPlayed: 0, // hours stay logged on the original card so Stats never double-counts playtime
    ttb: src.ttb || null,
    cover: src.cover || '',
    coverCustom: !!src.coverCustom,
    coverId: src.coverId || null,
    coverRemote: src.coverRemote || '',
    coverThumb: src.coverThumb || '',
    banner: src.banner || '',
    bannerCustom: !!src.bannerCustom,
    logo: src.logo || '',
    useLogo: !!src.useLogo,
    launchTarget: src.launchTarget || '',
    projectFolder: src.projectFolder || '',
    stage: src.stage === 'Published' ? 'Planned' : src.stage,
    sentToHitList: false,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    plan: PL.normalize({})
  };
  Object.assign(copy, overrides || {});
  return initGame(copy);
}
$('dFormats').addEventListener('click', (e) => {
  const b = e.target.closest('[data-dfmt]'); const g = findGame(openId); if (!b || !g) return;
  const fid = b.dataset.dfmt;
  const cur = PL.gameFormats(g);
  const next = cur.includes(fid) ? cur.filter((x) => x !== fid) : cur.concat([fid]);
  if (next.length) { g.formats = next; g.format = next[0]; } else { delete g.formats; delete g.format; }
  renderDetailFormats(g); renderGcal(g); touch(g);
});
$('dPart').addEventListener('input', () => {
  const g = findGame(openId); if (!g) return;
  const n = parseInt($('dPart').value, 10);
  if (Number.isInteger(n) && n >= 1 && n <= 99) g.part = n; else delete g.part;
  renderGcal(g); touch(g);
});
$('dSplitFmt').addEventListener('click', () => {
  const g = findGame(openId); if (!g) return;
  const fmts = PL.gameFormats(g);
  if (fmts.length < 2) return;
  const first = fmts[0];
  const rest = fmts.slice(1);
  g.formats = [first]; g.format = first; g.updatedAt = Date.now();
  const created = rest.map((fid) => {
    const c = spawnSiblingCard(g, { format: fid, formats: [fid] });
    state.games.unshift(c);
    return c;
  });
  renderDetailFormats(g); renderGcal(g); save(true); renderBoard();
  const names = created.map((c) => (formatById(c.format) || {}).label || c.format).join(', ');
  toast(`Split! Created ${created.length} new card${created.length > 1 ? 's' : ''} (${names})`, {
    label: 'OPEN NEW CARD',
    fn: () => { $('toast').classList.add('hidden'); openDetail(created[0].id); }
  }, 8000);
});
$('dAddPart').addEventListener('click', () => {
  const g = findGame(openId); if (!g) return;
  if (!g.part) { g.part = 1; $('dPart').value = '1'; }
  const primaryFmt = PL.gameFormats(g)[0] || '';
  const sameGames = state.games.filter((x) =>
    ((g.igdbId && x.igdbId === g.igdbId) || x.name.toLowerCase() === g.name.toLowerCase()) &&
    (!primaryFmt || PL.gameFormats(x).includes(primaryFmt))
  );
  const maxPart = sameGames.reduce((m, x) => Math.max(m, Number(x.part) || 0), 1);
  const nextPart = maxPart + 1;
  const newCard = spawnSiblingCard(g, {
    part: nextPart,
    format: primaryFmt,
    formats: primaryFmt ? [primaryFmt] : []
  });
  state.games.unshift(newCard);
  save(true); renderBoard();
  toast(`Created "${g.name}" Part ${nextPart}`, {
    label: `OPEN PART ${nextPart}`,
    fn: () => { $('toast').classList.add('hidden'); openDetail(newCard.id); }
  }, 8000);
});
bind('plNotes', (g, v) => { planOf(g).notes = v; renderPlanSums(g); });
bind('plAngle', (g, v) => { planOf(g).angle = v; renderPlanSums(g); });
bind('plHook',  (g, v) => { planOf(g).hook = v; renderPlanSums(g); });
bind('plThumb', (g, v) => { planOf(g).thumb = v; renderPlanSums(g); });
$('plTitles').addEventListener('input', (e) => { const g = findGame(openId); const i = +e.target.dataset.i; if (!g || !(i >= 0) || e.target.tagName !== 'INPUT') return; planOf(g).titles[i] = e.target.value; const sm = e.target.nextElementSibling; if (sm) sm.textContent = e.target.value.length ? e.target.value.length + (e.target.value.length > 60 ? ' (may cut off)' : '') : ''; planTouch(g); });
$('plTitles').addEventListener('click', (e) => { const b = e.target.closest('.pick'); const g = findGame(openId); if (!b || !g) return; const p = planOf(g); const i = +b.dataset.i; p.chosen = p.chosen === i ? -1 : i; renderTitles(g); planTouch(g); });

// ------------------------------------------------------------------ upload schedule + buffer (header strip, calendar slots)
const cadenceOf = () => ({ days: PL.cleanDays(state.cadence && state.cadence.days), ready: (state.cadence && state.cadence.ready) || 'Reviewing', showBuffer: !!(state.cadence && state.cadence.showBuffer) });
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
function renderPipeBar() {
  const c = cadenceOf();
  const bar = $('pipeBar');
  bar.classList.toggle('hidden', !c.showBuffer);
  if (!c.showBuffer) return;
  const b = PL.buffer(state.games, c.ready, c.days);
  const slots = PL.nextSlots(c.days, todayIso(), 1);
  const nxt = slots[0] ? new Date(slots[0] + 'T00:00').toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }) : '';
  let msg;
  if (!c.days.length) msg = '<span class="muted">Set your upload days in Settings to track your video buffer.</span>';
  else {
    const lvl = b.ready === 0 ? 'bad' : b.days < 7 ? 'warn' : 'ok';
    msg = `<span class="pb-k">BUFFER</span><b class="pb-${lvl}">${b.ready} ready</b><span class="muted">≈ ${b.days} day${b.days === 1 ? '' : 's'} of uploads (${esc(c.ready)}+ not yet published)</span>${nxt ? `<span class="pb-sep"></span><span class="pb-k">NEXT UPLOAD</span><b>${esc(nxt)}</b>` : ''}`;
  }
  bar.innerHTML = msg;
}
function renderCadenceSettings() {
  const c = cadenceOf();
  $('cadBox').innerHTML = [1, 2, 3, 4, 5, 6, 0].map((d) => `<label class="inline-check"><input type="checkbox" data-day="${d}" ${c.days.includes(d) ? 'checked' : ''}> ${DOW[d]}</label>`).join('');
  $('cadReady').innerHTML = ['Editing', 'Reviewing'].map((st) => `<option value="${st}" ${c.ready === st ? 'selected' : ''}>${st} or later</option>`).join('');
  $('cadShowBuffer').checked = c.showBuffer;
}
function saveCadence() {
  const days = [...document.querySelectorAll('#cadBox [data-day]')].filter((x) => x.checked).map((x) => +x.dataset.day);
  state.cadence = { days: PL.cleanDays(days), ready: $('cadReady').value || 'Reviewing', showBuffer: !!$('cadShowBuffer').checked };
  save(false); renderPipeBar(); if (view === 'calendar') renderCalendar();
}
$('cadBox').addEventListener('change', saveCadence); $('cadReady').addEventListener('change', saveCadence); $('cadShowBuffer').addEventListener('change', saveCadence);


// ------------------------------------------------------------------ logo fit (1.8)
// Logos come in all shapes and many have empty margins. Trim the transparent edges once, then size the card logo by its shape
// so a square or tall logo (Lies of P) gets a bigger box than a wide one (Resident Evil 2).
const logoCache = new Map();      // url -> { src, ar } once measured, 'busy' while loading, null if it could not be read
const logoCls = (url) => { const c = logoCache.get(url); const ar = c && c !== 'busy' ? c.ar : 0; return !ar ? 'ar-mid' : ar >= 2.2 ? 'ar-wide' : ar >= 1.25 ? 'ar-mid' : ar >= 0.65 ? 'ar-sq' : 'ar-tall'; };
const logoSrc = (url) => { const c = logoCache.get(url); return c && c !== 'busy' ? c.src : url; };
function measureLogo(url) {
  return new Promise((resolve) => {
    const im = new Image();
    im.onload = () => {
      const w = im.naturalWidth || 1, h = im.naturalHeight || 1; const plain = { src: url, ar: w / h };
      try {
        const sc = Math.min(1, 480 / Math.max(w, h)); const cw = Math.max(1, Math.round(w * sc)), ch = Math.max(1, Math.round(h * sc));
        const cv = document.createElement('canvas'); cv.width = cw; cv.height = ch; const cx = cv.getContext('2d'); cx.drawImage(im, 0, 0, cw, ch);
        const d = cx.getImageData(0, 0, cw, ch).data; let x0 = cw, y0 = ch, x1 = -1, y1 = -1;
        for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) if (d[(y * cw + x) * 4 + 3] > 16) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
        if (x1 < 0) return resolve(plain);
        const tw = x1 - x0 + 1, th = y1 - y0 + 1;
        if (tw >= cw * 0.96 && th >= ch * 0.96) return resolve(plain);          // nothing worth trimming
        const out = document.createElement('canvas'); out.width = tw; out.height = th; out.getContext('2d').drawImage(cv, x0, y0, tw, th, 0, 0, tw, th);
        resolve({ src: out.toDataURL('image/png'), ar: tw / th });
      } catch (e) { resolve(plain); }                                            // a picture from another site can't be read; use it as it is
    };
    im.onerror = () => resolve(null);
    im.crossOrigin = 'anonymous'; im.src = url;
  });
}
function fitLogo(url) {
  if (logoCache.has(url)) return;
  logoCache.set(url, 'busy');
  measureLogo(url).then((r) => {
    logoCache.set(url, r);
    if (!r) return;
    document.querySelectorAll('img.card-logo').forEach((im) => { if (im.dataset.src === url) { im.src = r.src; im.className = 'card-logo ' + logoCls(url); } });
  });
}

// ------------------------------------------------------------------ drawer: simple / advanced, Google Calendar
function setDrawerMode(adv) {
  const box = $('dSheetBox'); box.classList.toggle('simple', !adv); box.classList.toggle('advanced', !!adv);
  $('dModeSimple').classList.toggle('on', !adv); $('dModeAdv').classList.toggle('on', !!adv);
  try { localStorage.setItem('chl_drawer_mode', adv ? 'adv' : 'simple'); } catch (e) { /* ignore */ }
}
$('dModeSimple').onclick = () => setDrawerMode(false); $('dModeAdv').onclick = () => setDrawerMode(true);
try { setDrawerMode(localStorage.getItem('chl_drawer_mode') === 'adv'); } catch (e) { setDrawerMode(false); }

const gcalDate = (iso) => iso.replace(/-/g, '');
const addDays = (iso, n) => { const d = new Date(iso + 'T00:00:00'); d.setDate(d.getDate() + n); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
const eventTitle = (g) => { const fm = formatById(PL.gameFormats(g)[0]); return g.name + (g.part > 0 ? ' Pt ' + g.part : '') + (fm ? ' (' + fm.label + ')' : '') + (g.stage === 'Published' ? '' : ' - publish'); };
function renderGcal(g) {
  const a = $('dGcal'); const d = g.dueDate;
  a.classList.toggle('disabled', !d);
  if (d) a.href = 'https://calendar.google.com/calendar/render?action=TEMPLATE&text=' + encodeURIComponent(eventTitle(g)) + '&dates=' + gcalDate(d) + '/' + gcalDate(addDays(d, 1)) + '&details=' + encodeURIComponent('Planned in Critical Hit Studio. Stage: ' + g.stage);
  else a.removeAttribute('href');
}
// calendar file: every dated game, plus your weekly upload days. The UIDs stay the same, so importing again updates instead of duplicating.
const icsEsc = (t) => String(t).replace(/\\/g, '\\\\').replace(/;/g, '\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
const icsFold = (l) => { const out = []; while (l.length > 74) { out.push(l.slice(0, 74)); l = ' ' + l.slice(74); } out.push(l); return out.join('\r\n'); };
function buildIcs() {
  const L = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Critical Hit Studio//Planner//EN', 'CALSCALE:GREGORIAN', 'X-WR-CALNAME:Critical Hit Studio'];
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
  state.games.filter((g) => !ARCHIVED.includes(g.stage) && calDateOf(g)).forEach((g) => {
    const d = calDateOf(g);
    L.push('BEGIN:VEVENT', 'UID:chl-' + g.id + '@critical-hit-studio', 'DTSTAMP:' + stamp, 'DTSTART;VALUE=DATE:' + gcalDate(d), 'DTEND;VALUE=DATE:' + gcalDate(addDays(d, 1)),
      'SUMMARY:' + icsEsc(g.stage === 'Published' ? g.name + ' (published)' : eventTitle(g)), 'DESCRIPTION:' + icsEsc('Stage: ' + g.stage + (g.dueDate ? '' : ' (publish date)')), 'TRANSP:TRANSPARENT', 'END:VEVENT');
  });
  (Array.isArray(state.releaseWatches) ? state.releaseWatches : []).forEach((w) => {
    if (!w || !w.releaseDate) return;
    L.push('BEGIN:VEVENT', 'UID:chl-rel-' + w.igdbId + '@critical-hit-studio', 'DTSTAMP:' + stamp, 'DTSTART;VALUE=DATE:' + gcalDate(w.releaseDate), 'DTEND;VALUE=DATE:' + gcalDate(addDays(w.releaseDate, 1)),
      'SUMMARY:' + icsEsc('Game Release: ' + w.name), 'DESCRIPTION:' + icsEsc('Tracked from Critical Hit Studio Radar.'), 'TRANSP:TRANSPARENT', 'END:VEVENT');
  });
  (Array.isArray(state.radarEvents) ? state.radarEvents : []).forEach((ev) => {
    if (!ev || !ev.date || ev.onCalendar === false) return;
    L.push('BEGIN:VEVENT', 'UID:chl-evt-' + ev.id + '@critical-hit-studio', 'DTSTAMP:' + stamp, 'DTSTART;VALUE=DATE:' + gcalDate(ev.date), 'DTEND;VALUE=DATE:' + gcalDate(addDays(ev.date, 1)),
      'SUMMARY:' + icsEsc((ev.game ? ev.game + ': ' : '') + (ev.title || 'Update')), 'DESCRIPTION:' + icsEsc(ev.notes || 'Tracked update/event in Critical Hit Studio Radar.'), 'TRANSP:TRANSPARENT', 'END:VEVENT');
  });
  const c = cadenceOf(); const BY = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
  PL.nextSlots(c.days, todayIso(), 7).slice(0, c.days.length).forEach((d) => {
    const wd = new Date(d + 'T00:00:00').getDay();
    L.push('BEGIN:VEVENT', 'UID:chl-upload-' + wd + '@critical-hit-studio', 'DTSTAMP:' + stamp, 'DTSTART;VALUE=DATE:' + gcalDate(d), 'DTEND;VALUE=DATE:' + gcalDate(addDays(d, 1)), 'RRULE:FREQ=WEEKLY;BYDAY=' + BY[wd], 'SUMMARY:Upload day', 'TRANSP:TRANSPARENT', 'END:VEVENT');
  });
  L.push('END:VCALENDAR');
  return L.map(icsFold).join('\r\n') + '\r\n';
}
function exportIcs() {
  const text = buildIcs(); const n = (text.match(/BEGIN:VEVENT/g) || []).length;
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'text/calendar' })); a.download = 'critical-hit-studio.ics'; document.body.appendChild(a); a.click(); a.remove();
  toast(`Saved ${n} event${n === 1 ? '' : 's'}. In Google Calendar choose Settings, Import & export, then pick critical-hit-studio.ics`, { label: 'OPEN IMPORT PAGE', fn: () => window.open('https://calendar.google.com/calendar/u/0/r/settings/export', '_blank', 'noopener') }, 15000);
}

// ------------------------------------------------------------------ journal (1.8 + v2.5 pins & checklists)
let jrSel = null, jrFilter = '', jrMode = 'edit';
const jrOf = (id) => (state.journal || []).find((e) => e.id === id);
const jrTouch = (e) => { e.updatedAt = Date.now(); save(false); };
function jrWords(t) { const n = (String(t).trim().match(/\S+/g) || []).length; return n + (n === 1 ? ' word' : ' words'); }
function jrDateLabel(iso) { const d = new Date(iso + 'T00:00:00'); return isNaN(d) ? 'No date' : d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }); }
function jrItemsHtml() {
  const q = jrFilter.trim().toLowerCase();
  const list = PL.sortJournal(state.journal || [])
    .sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0))
    .filter((e) => !q || [e.title, e.text, ...(e.games || []).map((id) => (findGame(id) || {}).name || '')].join(' ').toLowerCase().includes(q));
  return list.map((e) => `<button type="button" class="jr-item${e.id === jrSel ? ' on' : ''}" data-id="${esc(e.id)}"><b>${e.pinned ? '<span class="jr-pin-ico" title="Pinned">📌</span>' : ''}${esc(e.title || 'Untitled entry')}</b><span class="jr-date">${esc(jrDateLabel(e.date))}</span><span class="jr-snip">${esc(e.text.replace(/\s+/g, ' ').slice(0, 90))}</span>${(e.games || []).length ? `<span class="jr-n">🎮 ${e.games.length}</span>` : ''}</button>`).join('') || `<div class="muted small jr-none">${q ? 'No entries match.' : 'No entries yet. Press New entry.'}</div>`;
}
function jrPreviewHtml(text) {
  const lines = String(text || '').split('\n');
  if (!lines.some((l) => l.trim())) return '<div class="muted small">Nothing written yet.</div>';
  return lines.map((line, idx) => {
    const chk = /^\s*[-*]\s*\[([ xX])\]\s*(.*)$/.exec(line);
    if (chk) {
      const done = chk[1].toLowerCase() === 'x';
      return `<label class="jr-chk-row${done ? ' done' : ''}"><input type="checkbox" data-jr-chk="${idx}" ${done ? 'checked' : ''}><span>${esc(chk[2])}</span></label>`;
    }
    const bul = /^\s*[-*]\s+(.*)$/.exec(line);
    if (bul) return `<div class="jr-bullet">${esc(bul[1])}</div>`;
    if (!line.trim()) return '<div style="height:6px"></div>';
    return `<div>${esc(line)}</div>`;
  }).join('');
}
function jrEditorHtml(e) {
  const linked = (e.games || []).map((id) => findGame(id)).filter(Boolean);
  const free = state.games.filter((g) => !(e.games || []).includes(g.id)).sort((a, b) => a.name.localeCompare(b.name));
  return `<div class="jr-row"><input id="jrTitle" class="field jr-title" maxlength="120" placeholder="Title" value="${esc(e.title)}"><input id="jrDate" class="field" type="date" value="${esc(e.date)}" title="Defaults to the day you started the entry"></div>
    <div class="jr-tools">
      <button type="button" id="jrPinBtn" class="btn${e.pinned ? ' primary' : ''}" title="Pin note to top of Journal">${e.pinned ? '📌 Pinned' : '📌 Pin'}</button>
      <button type="button" id="jrAddChkBtn" class="btn" title="Insert a markdown checklist item">- [ ] Checklist</button>
      <div class="seg" style="margin-left:auto" role="group" aria-label="Journal view">
        <button type="button" id="jrModeEdit" class="${jrMode === 'edit' ? 'on' : ''}">EDIT</button>
        <button type="button" id="jrModePrev" class="${jrMode === 'preview' ? 'on' : ''}">CHECKLIST VIEW</button>
      </div>
    </div>
    <div class="jr-games"><span class="fg-title">Games</span>${linked.map((g) => `<span class="jr-chip"><button type="button" class="jr-open" data-open="${esc(g.id)}" title="Open ${esc(g.name)}">${esc(g.name)}</button><button type="button" class="jr-x" data-unlink="${esc(g.id)}" aria-label="Unlink ${esc(g.name)}">×</button></span>`).join('')}
      <select id="jrAddGame" class="field" aria-label="Link a game"><option value="">+ Link a game…</option>${free.map((g) => `<option value="${esc(g.id)}">${esc(g.name)}</option>`).join('')}</select></div>
    ${jrMode === 'preview'
      ? `<div class="jr-preview" id="jrPreview">${jrPreviewHtml(e.text)}</div>`
      : `<textarea id="jrText" class="field jr-text pl-notes" placeholder="What happened in the studio today? Use - [ ] for interactive checklists…">${esc(e.text)}</textarea>`}
    <div class="jr-foot"><span id="jrCount" class="muted small">${jrWords(e.text)}</span><span id="jrSaved" class="muted small"></span><button type="button" id="jrDel" class="btn danger">Delete entry</button></div>`;
}
function renderJournal() {
  const box = $('journalView'); const sel = jrOf(jrSel);
  if (!sel && jrSel) jrSel = null;
  box.innerHTML = `<div class="jr"><aside class="jr-side"><div class="jr-top"><button type="button" class="btn primary" id="jrNew">+ NEW ENTRY</button><input id="jrSearch" class="field" type="search" placeholder="Search entries…" value="${esc(jrFilter)}"></div><div class="jr-items" id="jrItems">${jrItemsHtml()}</div></aside>
    <section class="jr-edit" id="jrEdit">${sel ? jrEditorHtml(sel) : '<div class="jr-empty"><h3>Studio journal</h3><p class="muted">A place for your own notes: what you tried, what stalled, what made the edit click. Entries are dated automatically and can link to any game on your board.</p></div>'}</section></div>`;
}
function jrNew(gameId) {
  const e = PL.normJournal({ id: PL.rid(), date: todayIso(), createdAt: Date.now(), games: gameId ? [gameId] : [], title: gameId && findGame(gameId) ? findGame(gameId).name : '' });
  state.journal = [e].concat(state.journal || []); jrSel = e.id; jrMode = 'edit'; save(false);
  view = 'journal'; try { localStorage.setItem('chl_view', view); } catch (x) { /* ignore */ }
  if (!$('detailModal').classList.contains('hidden')) closeModal('detailModal'); else renderBoard();
  { const t = $('jrTitle'); if (t) t.focus(); }
}
$('journalView').addEventListener('click', (ev) => {
  const t = ev.target;
  if (t.closest('#jrNew')) return jrNew();
  const it = t.closest('.jr-item'); if (it) { jrSel = it.dataset.id; renderJournal(); return; }
  const e = jrOf(jrSel);
  const op = t.closest('[data-open]'); if (op) return openDetail(op.dataset.open);
  const un = t.closest('[data-unlink]'); if (un && e) { e.games = e.games.filter((x) => x !== un.dataset.unlink); jrTouch(e); renderJournal(); return; }
  if (t.closest('#jrPinBtn') && e) { e.pinned = !e.pinned; jrTouch(e); renderJournal(); return; }
  if (t.closest('#jrModeEdit')) { jrMode = 'edit'; renderJournal(); return; }
  if (t.closest('#jrModePrev')) { jrMode = 'preview'; renderJournal(); return; }
  if (t.closest('#jrAddChkBtn') && e) {
    jrMode = 'edit';
    e.text = (e.text && !e.text.endsWith('\n') ? e.text + '\n' : (e.text || '')) + '- [ ] ';
    jrTouch(e); renderJournal();
    const ta = $('jrText'); if (ta) { ta.focus(); ta.selectionStart = ta.selectionEnd = ta.value.length; }
    return;
  }
  if (t.closest('#jrDel') && e) confirmBox('Delete this journal entry?', 'DELETE', () => { state.journal = state.journal.filter((x) => x.id !== e.id); jrSel = null; save(true); renderJournal(); toast('Entry deleted'); });
});
$('journalView').addEventListener('input', (ev) => {
  const t = ev.target;
  if (t.id === 'jrSearch') { jrFilter = t.value; $('jrItems').innerHTML = jrItemsHtml(); return; }
  const e = jrOf(jrSel); if (!e) return;
  if (t.id === 'jrTitle') e.title = t.value.slice(0, 120); else if (t.id === 'jrDate') e.date = /^\d{4}-\d{2}-\d{2}$/.test(t.value) ? t.value : e.date; else if (t.id === 'jrText') { e.text = t.value; $('jrCount').textContent = jrWords(e.text); } else return;
  jrTouch(e); $('jrItems').innerHTML = jrItemsHtml(); const s2 = $('jrSaved'); if (s2) s2.textContent = 'Saved';
});
$('journalView').addEventListener('change', (ev) => {
  const e = jrOf(jrSel); if (!e) return;
  if (ev.target.dataset && ev.target.dataset.jrChk != null) {
    const idx = +ev.target.dataset.jrChk;
    const lines = String(e.text || '').split('\n');
    if (lines[idx] != null) {
      lines[idx] = lines[idx].replace(/\[([ xX])\]/, ev.target.checked ? '[x]' : '[ ]');
      e.text = lines.join('\n');
      jrTouch(e); renderJournal();
    }
    return;
  }
  if (ev.target.id !== 'jrAddGame') return; const id = ev.target.value; if (!id) return;
  e.games = (e.games || []).concat(id); jrTouch(e); renderJournal();
});
$('dJournalIt').onclick = () => { const g = findGame(openId); if (g) jrNew(g.id); };

// ------------------------------------------------------------------ send to the Critical Hit List
function hitListLength() {
  try { const a = JSON.parse(localStorage.getItem('chl_game_list') || 'null'); if (Array.isArray(a)) return a.length; } catch (e) { /* ignore */ }
  return 10;   // the Hit List starts with its 10 sample entries until it is first edited
}
let sendId = null;
$('dSend').onclick = () => {
  const g = findGame(openId); if (!g) return;
  sendId = g.id;
  $('sTitle').textContent = g.name; $('sDev').textContent = studioOf(g);
  $('sPreview').style.backgroundImage = cssUrl(g.banner || g.cover);
  $('sScore').value = g.scoreTag || (appSettings.useScores && g.myScore != null ? g.myScore + '/10' : ''); $('sMeta').value = ''; $('sRank').value = hitListLength() + 1;
  fillPlatformSelect($('sPlatform'), g.playedOn, g); $('sYear').value = yearOf(g);
  $('sHint').textContent = (g.banner ? 'The IGDB artwork will be used as the banner.' : g.cover ? 'No wide artwork on IGDB, so the cover will be used as the banner.' : 'No image available; the entry will have no banner.') + ` The list currently has ${hitListLength()} games, so the default rank is the bottom.`;
  { const aw = CHL_AWARDS.normalize(g.awards); $('sAwards').textContent = aw.length ? 'Awards going with it: ' + aw.map(CHL_AWARDS.label).join(' · ') + '.' : ''; }
  updateTierHint(); openModal('sendModal'); setTimeout(() => $('sScore').focus(), 30);
};
function updateTierHint() {
  const el = $('sTier'); if (!el) return;
  if (!appSettings.useScores) { el.className = 'tier-hint'; el.textContent = ''; return; }
  const t = CHL_TIER.tier($('sScore').value);
  if (t) { el.style.setProperty('--tier', t.color); el.className = 'tier-hint on'; el.textContent = `Tier strip: ${t.name} (${t.score}/10)`; }
  else { el.className = 'tier-hint'; el.textContent = $('sScore').value.trim() ? 'No number found, so no tier strip. Add something like 9/10.' : 'Add a number like 9/10 to get a tier strip.'; }
}
$('sScore').addEventListener('input', updateTierHint);
$('sConfirm').onclick = () => {
  const g = findGame(sendId); if (!g) return;
  const entry = {
    id: 'q' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
    title: g.name.toUpperCase(), dev: studioOf(g), score: $('sScore').value.trim(), platform: $('sPlatform').value, year: $('sYear').value.trim().slice(0, 4), meta: $('sMeta').value.trim(),
    targetRank: Math.max(1, parseInt($('sRank').value, 10) || 1),
    bannerUrl: g.banner || g.cover || '', logoUrl: g.logo || '', overlayOpacity: 0.5, textMode: 'white', bannerX: 0, bannerY: 0, bannerZ: 100,
    awards: CHL_AWARDS.normalize(g.awards)
  };
  try {
    let arr = []; try { arr = JSON.parse(localStorage.getItem('chl_prelaunch') || '[]'); } catch (e) { arr = []; }
    if (!Array.isArray(arr)) arr = [];
    arr.push(entry);
    localStorage.setItem('chl_prelaunch', JSON.stringify(arr));
  } catch (e) { toast('Could not save to the Hit List: ' + e.message); return; }
  g.scoreTag = $('sScore').value.trim(); g.sentToHitList = true; save(true); renderBoard();
  closeModal('sendModal'); closeModal('detailModal');
  toast(`"${g.name}" is in the Pre-Launch list`, { label: 'OPEN HIT LIST', fn: () => { location.href = '/hitlist'; } });
};

// ------------------------------------------------------------------ checklist (per stage)
function renderChecks(g) {
  ensureChecks(g, g.stage);
  const list = g.checks[g.stage];
  const pr = checkProgress(g, g.stage);
  const others = STAGES.map((s) => s.id).filter((id) => id !== g.stage).map((id) => ({ id, p: checkProgress(g, id) })).filter((x) => x.p.total);
  if ($('dChecksTitle')) $('dChecksTitle').textContent = g.stage.toUpperCase() + ' CHECKLIST';
  if ($('dChecksSum')) $('dChecksSum').textContent = pr.total ? pr.done + ' of ' + pr.total + ' done' : 'nothing yet';
  $('dChecks').innerHTML =
    `<div class="chk-list" id="dChecksList">` +
    list.map((it, i) => `<div class="chk" data-idx="${i}"><span class="chk-handle" title="Drag to reorder" aria-label="Drag to reorder">⠿</span><label><input type="checkbox" data-i="${i}" ${it.done ? 'checked' : ''}><span class="${it.done ? 'done' : ''}">${esc(it.t)}</span></label><button type="button" class="x sm" data-del="${i}" aria-label="Remove item" title="Remove">✕</button></div>`).join('') +
    `</div>` +
    `<div class="row chk-add"><input id="chkNew" class="field grow" placeholder="Add an item and press Enter" autocomplete="off"></div>` +
    (others.length ? `<div class="chk-others muted small">Other stages: ${others.map((x) => `${esc(x.id)} ${x.p.done}/${x.p.total}${x.p.done === x.p.total ? ' ✓' : ''}`).join(' · ')}</div>` : '');
  const listEl = $('dChecksList');
  if (listEl && typeof Sortable === 'function') {
    new Sortable(listEl, {
      handle: '.chk-handle',
      animation: 140,
      ghostClass: 'chk-ghost',
      onEnd: (evt) => {
        if (evt.oldIndex == null || evt.newIndex == null || evt.oldIndex === evt.newIndex) return;
        const cur = findGame(openId);
        if (!cur || !Array.isArray(cur.checks && cur.checks[cur.stage])) return;
        const arr = cur.checks[cur.stage];
        const [moved] = arr.splice(evt.oldIndex, 1);
        if (!moved) return;
        arr.splice(evt.newIndex, 0, moved);
        renderChecks(cur);
        touch(cur);
      }
    });
  }
}
$('dChecks').addEventListener('change', (e) => {
  const g = findGame(openId); const cb = e.target.closest('input[type=checkbox]'); if (!g || !cb) return;
  const it = g.checks[g.stage][+cb.dataset.i]; if (!it) return;
  it.done = cb.checked; renderChecks(g); touch(g);
});
$('dChecks').addEventListener('click', (e) => {
  const g = findGame(openId); const b = e.target.closest('[data-del]'); if (!g || !b) return;
  g.checks[g.stage].splice(+b.dataset.del, 1); renderChecks(g); touch(g);
});
$('dChecks').addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' || e.target.id !== 'chkNew') return;
  const g = findGame(openId); const v = e.target.value.trim(); if (!g || !v) return;
  e.preventDefault(); g.checks[g.stage].push({ t: v.slice(0, 120), done: false }); renderChecks(g); touch(g); $('chkNew').focus();
});

// ------------------------------------------------------------------ published video + stats
function renderVideo(g) {
  const id = ytId(g.videoUrl);
  const open = $('dVideoOpen'), st = $('dVideoStudio');
  if (id) {
    open.href = 'https://www.youtube.com/watch?v=' + id; open.classList.remove('disabled');
    st.href = 'https://studio.youtube.com/video/' + id + '/edit'; st.classList.remove('disabled');
  } else {
    open.removeAttribute('href'); open.classList.add('disabled');
    st.removeAttribute('href'); st.classList.add('disabled');
  }
  $('dVideoRefresh').disabled = !id;
  const v = g.video && g.video.id === id ? g.video : null;
  renderVideoPicker(g);
  $('dVideoStats').textContent = !g.videoUrl ? '' : !id ? 'That does not look like a YouTube link.' :
    v ? `${compact(v.views)} views · ${compact(v.likes) || '–'} likes · ${compact(v.comments) || '–'} comments · updated ${new Date(v.fetchedAt).toLocaleDateString()}` :
    (appSettings.youtubeHasKey ? 'No stats yet. Press Update stats.' : 'Add a YouTube API key in Settings to show views and likes.');
}
async function loadVideoStats(g, quiet) {
  const id = ytId(g.videoUrl); if (!id) return false;
  try {
    const d = await api('/api/youtube/video?id=' + encodeURIComponent(id));
    g.video = d;
    if (d.publishedAt && g.stage === 'Published') g.publishedAt = d.publishedAt.slice(0, 10);
    save(false); return true;
  } catch (e) { if (!quiet) toast(e.message); return false; }
}
$('dVideo').addEventListener('change', async () => {
  const g = findGame(openId); if (!g || !appSettings.youtubeHasKey || !ytId(g.videoUrl)) return;
  if (g.video && g.video.id === ytId(g.videoUrl)) return;
  if (await loadVideoStats(g, true) && openId === g.id) { renderVideo(g); }
});
$('dVideoRefresh').onclick = async () => {
  const g = findGame(openId); if (!g) return;
  const b = $('dVideoRefresh'); b.disabled = true; b.textContent = '↻ Updating…';
  const ok = await loadVideoStats(g, false);
  b.disabled = false; b.textContent = '↻ Update stats'; if (ok) toast('Video stats updated'); renderVideo(g);
};

let channelVideosCache = null;
function renderVideoPicker(g) {
  const row = $('dVideoPickRow');
  const canPick = !!(appSettings.youtubeHasKey && appSettings.youtubeChannel);
  row.classList.toggle('hidden', !canPick);
  if (!canPick) return;
  const sel = $('dVideoPick');
  const curId = ytId(g.videoUrl);
  if (channelVideosCache) {
    sel.innerHTML = '<option value="">Pick a public upload from your channel…</option>' +
      channelVideosCache.map((v) => `<option value="${esc(v.url)}"${v.id === curId ? ' selected' : ''}>${esc(v.title)}${v.publishedAt ? ' (' + v.publishedAt.slice(0, 10) + ')' : ''}</option>`).join('');
  }
}
async function loadChannelVideos(quiet) {
  const btn = $('dVideoPickLoad'); btn.disabled = true; btn.textContent = '↻ Loading…';
  try {
    const { videos } = await api('/api/youtube/channel-videos');
    channelVideosCache = videos || [];
    const g = findGame(openId); if (g) renderVideoPicker(g);
    if (!quiet) toast(channelVideosCache.length ? `Loaded ${channelVideosCache.length} public uploads` : 'No public uploads found on this channel.');
  } catch (e) { if (!quiet) toast(e.message); }
  btn.disabled = false; btn.textContent = '↻ Load';
}
$('dVideoPickLoad').onclick = () => loadChannelVideos(false);
$('dVideoPick').addEventListener('change', async () => {
  const g = findGame(openId); const url = $('dVideoPick').value; if (!g || !url) return;
  g.videoUrl = url; $('dVideo').value = url; renderVideo(g); touch(g);
  if (await loadVideoStats(g, true) && openId === g.id) renderVideo(g);
});

// ------------------------------------------------------------------ views: home / board / calendar / stats / journal / scripts / thumbnail / radar
const VIEW_LABELS = { home: 'HOME', board: 'BOARD', calendar: 'CALENDAR', journal: 'JOURNAL', scripts: 'SCRIPTS', thumbnail: 'PACKAGING', radar: 'RADAR', stats: 'STATS' };
const VIEW_PILLAR = { board: 'plan', calendar: 'plan', journal: 'plan', scripts: 'produce', thumbnail: 'produce', radar: 'discover' };
function syncNavActive() {
  document.querySelectorAll('#viewTabs .vt, #railNav .vt').forEach((b) => {
    const on = b.dataset.view === view;
    b.classList.toggle('active', on);
    if (b.getAttribute('role') === 'tab') b.setAttribute('aria-selected', on ? 'true' : 'false');
  });
  const crumb = $('navCrumbCur');
  if (crumb) crumb.textContent = VIEW_LABELS[view] || String(view || 'BOARD').toUpperCase();
  const activePillar = VIEW_PILLAR[view] || '';
  document.querySelectorAll('[data-pillar-btn]').forEach((b) => {
    const p = b.dataset.pillarBtn;
    const isOn = p === activePillar;
    b.classList.toggle('active', isOn);
    const sub = b.querySelector('[data-pillar-sub]');
    if (sub) sub.textContent = isOn ? (VIEW_LABELS[view] || '') : '';
  });
}
function closeHeaderMenus() {
  document.querySelectorAll('.pillar-wrap.open').forEach((w) => w.classList.remove('open'));
  const av = $('avatarMenuWrap'); if (av) av.classList.remove('open');
}
function renderBoard() {
  syncNavActive();
  $('homeView').classList.toggle('hidden', view !== 'home');
  $('board').classList.toggle('hidden', view !== 'board');
  $('calView').classList.toggle('hidden', view !== 'calendar');
  $('statsView').classList.toggle('hidden', view !== 'stats');
  $('journalView').classList.toggle('hidden', view !== 'journal');
  if ($('scriptsView')) $('scriptsView').classList.toggle('hidden', view !== 'scripts');
  $('thumbView').classList.toggle('hidden', view !== 'thumbnail');
  $('radarView').classList.toggle('hidden', view !== 'radar');
  document.body.dataset.view = view;
  renderPipeBar();
  if (view === 'board') renderBoardView();
  else {
    $('emptyState').classList.add('hidden');
    if (view === 'home') renderHome();
    else if (view === 'calendar') renderCalendar();
    else if (view === 'journal') renderJournal();
    else if (view === 'scripts') renderScriptsPage();
    else if (view === 'thumbnail') renderThumbnailPage();
    else if (view === 'radar') renderRadar();
    else renderStats();
  }
  syncDiscordPresence();
}
function switchView(nextView) {
  if (!nextView) return;
  view = nextView;
  try { localStorage.setItem('chl_view', view); } catch (x) { /* ignore */ }
  closeHeaderMenus();
  renderBoard();
}
document.getElementById('viewTabs').addEventListener('click', (e) => {
  const pb = e.target.closest('[data-pillar-btn]');
  if (pb) {
    e.stopPropagation();
    const wrap = pb.closest('.pillar-wrap');
    const wasOpen = wrap && wrap.classList.contains('open');
    closeHeaderMenus();
    if (wrap && !wasOpen) wrap.classList.add('open');
    return;
  }
  const b = e.target.closest('.vt'); if (!b) return;
  switchView(b.dataset.view);
});
if ($('railNav')) {
  $('railNav').addEventListener('click', (e) => {
    const b = e.target.closest('.vt'); if (!b) return;
    switchView(b.dataset.view);
  });
}
{
  const goHome = () => { closeHeaderMenus(); view = 'home'; renderBoard(); };
  [$('brandHomeBtn'), $('railHomeBtn'), $('crumbHomeBtn')].forEach((hb) => {
    if (!hb) return;
    hb.addEventListener('click', goHome);
    hb.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); goHome(); } });
  });
  const rail = $('navRail');
  const railBtn = $('railToggleBtn');
  if (rail) {
    try { if (localStorage.getItem('chl_rail_exp') === '1') rail.classList.add('expanded'); } catch (e) {}
    if (railBtn) railBtn.onclick = () => {
      const exp = rail.classList.toggle('expanded');
      try { localStorage.setItem('chl_rail_exp', exp ? '1' : '0'); } catch (e) {}
    };
  }
  if ($('railSettingsBtn')) $('railSettingsBtn').onclick = () => openSettings();
  if ($('cmdOpenBtn')) $('cmdOpenBtn').onclick = () => { closeHeaderMenus(); openCmdPalette(); };
  if ($('statusPill')) $('statusPill').onclick = () => { closeHeaderMenus(); openSettings('connections'); };
  if ($('avatarMenuBtn')) $('avatarMenuBtn').onclick = (e) => {
    e.stopPropagation();
    const wrap = $('avatarMenuWrap');
    const wasOpen = wrap && wrap.classList.contains('open');
    closeHeaderMenus();
    if (wrap && !wasOpen) wrap.classList.add('open');
  };
  if ($('avChangelogBtn')) $('avChangelogBtn').onclick = () => { closeHeaderMenus(); openSettings('changelog'); };
  if ($('avNavToggle')) $('avNavToggle').onclick = async () => {
    const next = (appSettings.navLayout === 'classic') ? 'modern' : 'classic';
    appSettings.navLayout = next;
    applyBrandingUI();
    closeHeaderMenus();
    try { await putJson('/api/settings', { navLayout: next }); toast('Navigation switched to ' + (next === 'modern' ? 'Modern (Left Rail)' : 'Classic (Workflow Pillars)')); }
    catch (err) { toast(err.message); }
  };
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.pillar-wrap') && !e.target.closest('#avatarMenuWrap')) closeHeaderMenus();
  });
}

let calMonth = (() => { const d = new Date(); return { y: d.getFullYear(), m: d.getMonth() }; })();
const calDateOf = (g) => g.dueDate || (g.stage === 'Published' ? g.publishedAt : '') || '';
function renderCalendar() {
  const box = $('calView'); const { y, m } = calMonth;
  const first = new Date(y, m, 1); const lead = (first.getDay() + 6) % 7;       // week starts on Monday
  const days = new Date(y, m + 1, 0).getDate();
  const cells = Math.ceil((lead + days) / 7) * 7;
  const byDate = {};
  state.games.filter((g) => !ARCHIVED.includes(g.stage)).forEach((g) => { const d = calDateOf(g); if (d) (byDate[d] = byDate[d] || []).push({ kind: 'game', g }); });
  (Array.isArray(state.releaseWatches) ? state.releaseWatches : []).forEach((w) => {
    if (w && w.releaseDate) (byDate[w.releaseDate] = byDate[w.releaseDate] || []).push({ kind: 'rel', w });
  });
  (Array.isArray(state.radarEvents) ? state.radarEvents : []).forEach((ev) => {
    if (ev && ev.date && ev.onCalendar !== false) (byDate[ev.date] = byDate[ev.date] || []).push({ kind: 'evt', ev });
  });
  const today = todayIso();
  let html = `<div class="cal-head"><button class="btn" id="calPrev" aria-label="Previous month">‹</button><h3>${esc(first.toLocaleDateString(undefined, { month: 'long', year: 'numeric' }))}</h3><button class="btn" id="calNext" aria-label="Next month">›</button><button class="btn" id="calToday">Today</button><button class="btn" id="calExport" title="Download your dates as a calendar file Google Calendar can import">⇪ Google Calendar</button><span class="muted small cal-hint">Drag a game onto a day to set its date</span></div><div class="cal-grid">` +
    ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => `<div class="cal-dow">${d}</div>`).join('');
  for (let i = 0; i < cells; i++) {
    const dn = i - lead + 1; const inMonth = dn >= 1 && dn <= days;
    if (!inMonth) { html += '<div class="cal-cell off"></div>'; continue; }
    const iso = y + '-' + String(m + 1).padStart(2, '0') + '-' + String(dn).padStart(2, '0');
    const items = byDate[iso] || [];
    html += `<div class="cal-cell${iso === today ? ' today' : ''}${PL.isSlot(iso, cadenceOf().days) ? ' slot' : ''}" data-date="${iso}"><div class="cal-num">${dn}${PL.isSlot(iso, cadenceOf().days) ? '<span class="cal-slot" title="Upload day">UPLOAD</span>' : ''}</div>` +
      items.slice(0, 3).map((it) => {
        if (it.kind === 'rel') {
          return `<button class="cal-item cal-rel" data-rel-id="${esc(it.w.igdbId)}" title="Tracked release: ${esc(it.w.name)} (${esc(iso)})">📅 ${esc(it.w.name)}</button>`;
        }
        if (it.kind === 'evt') {
          const lbl = (it.ev.game ? it.ev.game + ' · ' : '') + (it.ev.title || 'Update');
          return `<button class="cal-item cal-evt" data-evt-id="${esc(it.ev.id)}" title="Tracked update/event: ${esc(lbl)} (${esc(iso)})">⚡ ${esc(lbl)}</button>`;
        }
        const g = it.g;
        return `<button class="cal-item${!DONE_STAGES.includes(g.stage) && iso < today ? ' over' : ''}" data-id="${esc(g.id)}" style="--stage:${(STAGES.find((s) => s.id === g.stage) || STAGES[0]).color}" title="${esc(g.name)} · ${esc(g.stage)}">${esc(g.name)}</button>`;
      }).join('') +
      (items.length > 3 ? `<div class="cal-more muted small">+${items.length - 3} more</div>` : '') + '</div>';
  }
  html += '</div>';
  const unsched = state.games.filter((g) => !DONE_STAGES.includes(g.stage) && g.stage !== 'Backlogged' && !g.dueDate);
  html += `<div class="cal-unsched" data-date=""><h4>No target date yet <span class="muted small">(${unsched.length})</span></h4>` + (unsched.length ? unsched.map((g) => `<button class="cal-item" data-id="${esc(g.id)}" style="--stage:${(STAGES.find((s) => s.id === g.stage) || STAGES[0]).color}">${esc(g.name)} <small>${esc(g.stage)}</small></button>`).join('') : '<span class="muted small">Every game in progress has a date.</span>') + '</div>';
  box.innerHTML = html;
  const shift = (d) => { calMonth.m += d; if (calMonth.m < 0) { calMonth.m = 11; calMonth.y--; } if (calMonth.m > 11) { calMonth.m = 0; calMonth.y++; } renderCalendar(); };
  $('calPrev').onclick = () => shift(-1); $('calNext').onclick = () => shift(1);
  $('calExport').onclick = exportIcs;
  $('calToday').onclick = () => { const d = new Date(); calMonth = { y: d.getFullYear(), m: d.getMonth() }; renderCalendar(); };
  box.querySelectorAll('[data-id]').forEach((b) => { b.onclick = () => openDetail(b.dataset.id); });
  box.querySelectorAll('[data-rel-id]').forEach((b) => {
    b.onclick = () => {
      const id = +b.dataset.relId;
      const w = (state.releaseWatches || []).find((x) => x.igdbId === id);
      if (w) openRadarPeek(w);
    };
  });
  box.querySelectorAll('[data-evt-id]').forEach((b) => {
    b.onclick = () => { radarState.tab = 'updates'; view = 'radar'; renderBoard(); };
  });
  wireCalendarDnD(box);
}

function barRows(rows, fmt, max) {
  const top = max || Math.max(1, ...rows.map((r) => r.v));
  return rows.map((r) => `<div class="bar-row"><span class="bar-label" title="${esc(r.label)}">${esc(r.label)}</span><span class="bar-track"><span class="bar-fill" style="width:${Math.max(2, (r.v / top) * 100)}%;${r.color ? 'background:' + r.color : ''}"></span></span><span class="bar-val">${esc(fmt ? fmt(r) : r.v)}</span></div>`).join('');
}
let recapMode = 'month';
let recapYear = String(new Date().getFullYear());
let recapMonth = String(new Date().getMonth() + 1).padStart(2, '0');

function renderRecapHtml(G) {
  const years = [...new Set([String(new Date().getFullYear())].concat(G.map((g) => PL.pubDateOf(g).slice(0, 4)).filter(Boolean)))].sort().reverse();
  if (!years.includes(recapYear)) recapYear = years[0];
  const rc = PL.recap(G, recapMode, recapYear, recapMonth, formatsOf());
  const awText = (x) => x.game + ' — ' + (CHL_AWARDS.label(x.award) || '');
  return `<section class="recap-card">
    <div class="recap-head">
      <h4>${esc(recapMode === 'month' ? 'Monthly Recap' : 'Year-End Recap')} · ${esc(rc.periodLabel)}</h4>
      <div class="recap-controls">
        <div class="seg" role="group" aria-label="Recap period">
          <button type="button" id="rcModeMonth" class="${recapMode === 'month' ? 'on' : ''}">MONTHLY</button>
          <button type="button" id="rcModeYear" class="${recapMode === 'year' ? 'on' : ''}">YEARLY</button>
        </div>
        ${recapMode === 'month' ? `<select id="rcMonth" class="field" aria-label="Month">${PL.MONTHS.map((m, i) => { const v = String(i + 1).padStart(2, '0'); return `<option value="${v}"${v === recapMonth ? ' selected' : ''}>${m}</option>`; }).join('')}</select>` : ''}
        <select id="rcYear" class="field" aria-label="Year">${years.map((y) => `<option value="${y}"${y === recapYear ? ' selected' : ''}>${y}</option>`).join('')}</select>
        <button type="button" class="btn" id="rcCopy">Copy recap</button>
      </div>
    </div>
    <div class="facts">
      <div class="fact"><span>Published</span><b>${rc.count}</b></div>
      <div class="fact"><span>Hours played</span><b>${rc.hours ? hrs(rc.hours) : '–'}</b></div>
      <div class="fact"><span>Video views</span><b>${rc.views ? compact(rc.views) : '–'}</b></div>
      <div class="fact"><span>Awards given</span><b>${rc.awards.length}</b></div>
    </div>
    ${rc.count ? `<div class="recap-grid">
      <div><h5>Published in ${esc(rc.periodLabel)}</h5><div class="recap-list">${rc.games.map((g) => `<button type="button" class="recap-item" data-open-game="${esc(g.id)}"><span>${esc(g.name)}</span><small>${esc(PL.pubDateOf(g))}${g.video && g.video.views != null ? ' · ▶ ' + compact(g.video.views) : ''}</small></button>`).join('')}</div></div>
      <div>${rc.byFormat.length ? `<h5>By format</h5>${barRows(rc.byFormat, (r) => r.v)}` : ''}${rc.awards.length ? `<h5>Awards</h5><div class="recap-list">${rc.awards.map((a) => `<div class="recap-item" style="cursor:default"><span>${esc(awText(a))}</span></div>`).join('')}</div>` : ''}</div>
    </div>` : `<div class="muted small" style="margin-top:8px">No videos published in ${esc(rc.periodLabel)} yet.</div>`}
  </section>`;
}

function renderStats() {
  const box = $('statsView'); const G = state.games;
  const active = G.filter((g) => !ARCHIVED.includes(g.stage));
  const scored = G.filter((g) => g.myScore != null && g.myScore !== '');
  const avg = (a) => a.reduce((s, x) => s + x, 0) / a.length;
  const hours = G.reduce((s, g) => s + (g.hoursPlayed || 0), 0);
  const views = G.reduce((s, g) => s + ((g.video && g.video.views) || 0), 0);
  const tileList = [
    ['Games', G.length], ['Published', G.filter((g) => g.stage === 'Published').length], ['In progress', G.filter((g) => ['Recording', 'Writing', 'Editing', 'Reviewing'].includes(g.stage)).length],
    ['Hours played', hours ? Math.round(hours * 10) / 10 : '–'], ['Video views', views ? compact(views) : '–']
  ];
  if (appSettings.useScores) tileList.splice(4, 0, ['Average score', scored.length ? (Math.round(avg(scored.map((g) => +g.myScore)) * 10) / 10) + '/10' : '–']);
  const tiles = tileList.map(([k, v]) => `<div class="stat-tile"><span>${k}</span><b>${esc(v)}</b></div>`).join('');

  const pipeline = barRows(STAGES.map((s) => ({ label: s.id, v: G.filter((g) => g.stage === s.id).length, color: s.color })), (r) => r.v);

  // time: first Planned -> Published, and games that have sat longest in a working stage
  const lead = G.map((g) => { ensureHistory(g); const a = g.history.find((h) => h.stage === 'Planned' || h.stage === 'Recording'); const b = g.history.find((h) => h.stage === 'Published'); return a && b && b.at > a.at ? (b.at - a.at) / 86400000 : null; }).filter((x) => x != null);
  const stuck = active.filter((g) => !['Backlogged', 'Published'].includes(g.stage)).map((g) => ({ g, d: daysSince(stageSince(g)) })).sort((a, b) => b.d - a.d).slice(0, 6);

  const group = (keyFn) => { const m = {}; scored.forEach((g) => { const k = keyFn(g); if (k) (m[k] = m[k] || []).push(+g.myScore); }); return Object.entries(m).map(([label, a]) => ({ label, v: avg(a), n: a.length })).sort((x, y) => y.v - x.v).slice(0, 8); };
  const byPlat = group((g) => P.label(g.playedOn, 'full'));
  const byGenre = group((g) => (g.genres || [])[0]);
  const hoursTop = G.filter((g) => g.hoursPlayed > 0).sort((a, b) => b.hoursPlayed - a.hoursPlayed).slice(0, 6);
  const vids = G.filter((g) => g.video && g.video.views != null).sort((a, b) => b.video.views - a.video.views).slice(0, 6);
  const fmts = formatsOf().map((f) => ({ label: f.label, v: G.filter((g) => PL.gameFormats(g).includes(f.id)).length, color: f.color })).filter((r) => r.v > 0);
  const seriesMap = {}; G.forEach((g) => { const s = (g.series || '').trim(); if (s) seriesMap[s] = (seriesMap[s] || 0) + 1; });
  const bySeries = Object.entries(seriesMap).map(([label, v]) => ({ label, v, color: '#93c5fd' })).sort((a, b) => b.v - a.v).slice(0, 8);
  const none = '<div class="muted small">Not enough data yet.</div>';
  const dur = PL.stageDurations(G);
  const durRows = ['Recording', 'Writing', 'Editing', 'Reviewing'].filter((st) => (dur[st] || []).length >= 2).map((st) => ({ label: st, v: Math.round(PL.median(dur[st]) * 10) / 10, color: (STAGES.find((x) => x.id === st) || {}).color }));
  const stageTimes = durRows.length ? barRows(durRows, (r) => r.v + 'd') + '<div class="muted small">Median days a video spends in each stage. If one bar towers over the rest, that is where it stalls.</div>' : '<div class="muted small">Shows once at least two videos have moved through a stage. History starts from when you installed this version.</div>';

  const ch = appSettings.youtubeChannel;
  const chCard = ch ? `<section class="stat-card"><h4>YouTube channel ${esc(ch.handle || ch.title || '')}</h4>
    ${(ch.subscribers != null || ch.views != null || ch.videos != null)
      ? `<div class="facts">
          ${ch.subscribers != null ? `<div class="fact"><span>Subscribers</span><b>${esc(compact(ch.subscribers))}</b></div>` : ''}
          ${ch.views != null ? `<div class="fact"><span>Total views</span><b>${esc(compact(ch.views))}</b></div>` : ''}
          ${ch.videos != null ? `<div class="fact"><span>Videos</span><b>${esc(compact(ch.videos))}</b></div>` : ''}
        </div>`
      : '<div class="muted small">Add a YouTube API key in Settings to show subscriber and channel stats.</div>'}
    <div class="row">
      <a class="btn" href="${esc(ch.id ? 'https://studio.youtube.com/channel/' + ch.id : 'https://studio.youtube.com/')}" target="_blank" rel="noopener">Open YouTube Studio ↗</a>
      ${appSettings.youtubeHasKey ? '<button id="statsChannelRefresh" class="btn" type="button">↻ Refresh channel</button>' : ''}
    </div></section>` : '';

  box.innerHTML = `<div class="stat-tiles">${tiles}</div>${renderRecapHtml(G)}<div class="stat-grid">
    ${chCard}
    <section class="stat-card"><h4>Pipeline</h4>${pipeline}</section>
    <section class="stat-card"><h4>Time in the pipeline</h4>
      <div class="muted small">${lead.length ? `Average ${Math.round(avg(lead) * 10) / 10} days from Planned/Recording to Published (${lead.length} game${lead.length > 1 ? 's' : ''}). History starts from when you installed this version.` : 'Shows once a game has moved from Planned or Recording to Published.'}</div>
      <h5>Longest in their current stage</h5>${stuck.length ? stuck.map((x) => `<button class="stuck" data-id="${esc(x.g.id)}"><span>${esc(x.g.name)}</span><small>${esc(x.g.stage)}</small><b class="${x.d >= 14 ? 'bad' : ''}">${x.d}d</b></button>`).join('') : none}</section>
    <section class="stat-card"><h4>Where the time goes</h4>${stageTimes}</section>
    ${appSettings.useScores ? `<section class="stat-card"><h4>Average score by platform</h4>${byPlat.length ? barRows(byPlat, (r) => (Math.round(r.v * 10) / 10) + ' (' + r.n + ')', 10) : none}</section>` : ''}
    ${appSettings.useScores ? `<section class="stat-card"><h4>Average score by main genre</h4>${byGenre.length ? barRows(byGenre, (r) => (Math.round(r.v * 10) / 10) + ' (' + r.n + ')', 10) : none}</section>` : ''}
    <section class="stat-card"><h4>Most hours played</h4>${hoursTop.length ? barRows(hoursTop.map((g) => ({ label: g.name, v: g.hoursPlayed })), (r) => hrs(r.v)) : none}</section>
    <section class="stat-card"><h4>Video views</h4>${vids.length ? barRows(vids.map((g) => ({ label: g.name, v: g.video.views })), (r) => compact(r.v)) : none}
      <div class="row"><button id="statsVideos" class="btn" ${appSettings.youtubeHasKey ? '' : 'disabled title="Add a YouTube API key in Settings first"'}>↻ Update all video stats</button><span id="statsVideosMsg" class="muted small"></span></div></section>
    ${fmts.length ? `<section class="stat-card"><h4>Videos by format</h4>${barRows(fmts, (r) => r.v + ' video' + (r.v > 1 ? 's' : ''))}</section>` : ''}
    ${bySeries.length ? `<section class="stat-card"><h4>Games by series</h4>${barRows(bySeries, (r) => r.v + ' game' + (r.v > 1 ? 's' : ''))}</section>` : ''}
  </div>`;
  box.querySelectorAll('[data-open-game]').forEach((b) => { b.onclick = () => openDetail(b.dataset.openGame); });
  if ($('rcModeMonth')) $('rcModeMonth').onclick = () => { recapMode = 'month'; renderStats(); };
  if ($('rcModeYear')) $('rcModeYear').onclick = () => { recapMode = 'year'; renderStats(); };
  if ($('rcMonth')) $('rcMonth').onchange = () => { recapMonth = $('rcMonth').value; renderStats(); };
  if ($('rcYear')) $('rcYear').onchange = () => { recapYear = $('rcYear').value; renderStats(); };
  if ($('rcCopy')) $('rcCopy').onclick = async () => {
    const rc = PL.recap(G, recapMode, recapYear, recapMonth, formatsOf());
    const lines = [
      `${recapMode === 'month' ? 'MONTHLY' : 'YEAR-END'} RECAP: ${rc.periodLabel}`,
      `Published: ${rc.count} | Hours: ${rc.hours}h | Views: ${compact(rc.views) || 0} | Awards: ${rc.awards.length}`
    ];
    if (rc.games.length) { lines.push('', 'VIDEOS'); rc.games.forEach((g) => lines.push(`- ${g.name} (${PL.pubDateOf(g)})${g.video && g.video.views != null ? ' — ' + compact(g.video.views) + ' views' : ''}`)); }
    if (rc.awards.length) { lines.push('', 'AWARDS'); rc.awards.forEach((a) => lines.push(`- ${a.game}: ${CHL_AWARDS.label(a.award)}`)); }
    try { await navigator.clipboard.writeText(lines.join('\n')); toast('Recap copied to clipboard'); }
    catch (e) { toast('Could not copy recap'); }
  };
  box.querySelectorAll('.stuck').forEach((b) => { b.onclick = () => openDetail(b.dataset.id); });
  const sc = $('statsChannelRefresh');
  if (sc && appSettings.youtubeChannel) sc.onclick = async () => {
    sc.disabled = true; sc.textContent = '↻ Refreshing…';
    try {
      const q = appSettings.youtubeChannel.id || appSettings.youtubeChannel.handle;
      const d = await api('/api/youtube/channel?q=' + encodeURIComponent(q));
      await putJson('/api/settings', { youtubeChannel: d });
      await loadSettings(); toast('Channel stats updated');
    } catch (e) { toast(e.message); sc.disabled = false; sc.textContent = '↻ Refresh channel'; }
  };
  const uv = $('statsVideos');
  if (uv) uv.onclick = async () => {
    const list = state.games.filter((g) => ytId(g.videoUrl)); let ok = 0;
    uv.disabled = true;
    for (let i = 0; i < list.length; i++) { $('statsVideosMsg').textContent = `${i + 1}/${list.length}…`; if (await loadVideoStats(list[i], true)) ok++; }
    save(true); renderStats(); $('statsVideosMsg').textContent = list.length ? `Updated ${ok} of ${list.length}` : 'No games have a video link yet.';
  };
}

// ------------------------------------------------------------------ launch shortcut (drawer)
async function openProjectFolder(folder) {
  const t = String(folder || '').trim(); if (!t) return;
  if (window.chlDesktop && window.chlDesktop.openFolder) {
    try { const r = await window.chlDesktop.openFolder(t); if (!r.ok) toast(r.error); }
    catch (e) { toast('Could not open folder: ' + e.message); }
  } else toast('Opening local folders only works in the desktop app.');
}
function renderLaunch(g) {
  $('dLaunch').value = g.launchTarget || '';
  $('dLaunchPick').classList.toggle('hidden', !window.chlDesktop);
  $('dLaunchGo').disabled = !g.launchTarget;
  $('dFolder').value = g.projectFolder || '';
  $('dFolderPick').classList.toggle('hidden', !window.chlDesktop);
  $('dFolderOpen').disabled = !g.projectFolder;
}
bind('dLaunch', (g, v) => { g.launchTarget = v.trim(); $('dLaunchGo').disabled = !g.launchTarget; });
bind('dFolder', (g, v) => { const s = v.trim(); if (s) g.projectFolder = s; else delete g.projectFolder; $('dFolderOpen').disabled = !g.projectFolder; });
$('dLaunch').addEventListener('change', () => renderBoard());
$('dFolder').addEventListener('change', () => renderBoard());
$('dLaunchGo').onclick = () => { const g = findGame(openId); if (g) runLaunch(g); };
$('dFolderOpen').onclick = () => { const g = findGame(openId); if (g) openProjectFolder(g.projectFolder); };
$('dLaunchPick').onclick = async () => {
  const g = findGame(openId); if (!g || !window.chlDesktop) return;
  const p = await window.chlDesktop.pickLauncher(); if (!p) return;
  g.launchTarget = p; $('dLaunch').value = p; $('dLaunchGo').disabled = false; touch(g); renderBoard();
};
$('dFolderPick').onclick = async () => {
  const g = findGame(openId); if (!g || !window.chlDesktop || !window.chlDesktop.pickFolder) return;
  const p = await window.chlDesktop.pickFolder(); if (!p) return;
  g.projectFolder = p; $('dFolder').value = p; $('dFolderOpen').disabled = false; touch(g); renderBoard();
};

// ------------------------------------------------------------------ artwork from SteamGridDB
const ART_KINDS = { grid: { label: 'POSTER', cls: 'poster' }, hero: { label: 'BANNER', cls: 'banner' }, logo: { label: 'LOGO', cls: 'logomark' }, icon: { label: 'ICON', cls: 'squareicon' } };
let art = null;     // { kind, gameId, sgdbId, done }
function renderArt(g) {
  [['dArtPoster', g.cover], ['dArtBanner', g.banner], ['dArtLogo', g.logo], ['dArtIcon', g.icon]].forEach(([id, url]) => {
    const el = $(id); if (!el) return;
    el.style.backgroundImage = cssUrl(url); el.classList.toggle('no-art', !safeUrl(url));
    el.textContent = safeUrl(url) ? '' : el.title.split(' ')[0].toUpperCase();
  });
  $('dUseLogo').checked = !!g.useLogo; $('dUseLogo').disabled = !g.logo;
  $('dArtMsg').textContent = appSettings.sgdbHasKey ? (g.coverCustom || g.bannerCustom || g.logo || g.icon ? 'Custom art in use' : '') : 'Add a SteamGridDB key in Settings to choose art.';
}
$('dUseLogo').addEventListener('change', () => { const g = findGame(openId); if (!g) return; g.useLogo = $('dUseLogo').checked && !!g.logo; touch(g); renderBoard(); });

function openArt(kind, g, done) {
  if (!appSettings.sgdbHasKey) { toast('Add your SteamGridDB API key in Settings first.'); openSettings('connections'); return; }
  art = { kind, gameId: g.id, sgdbId: g.sgdbId || null, done };
  $('artTitle').textContent = 'CHOOSE ' + ART_KINDS[kind].label + ' · ' + g.name;
  $('artSearch').value = g.sgdbName || g.name; $('artGames').innerHTML = ''; $('artGrid').innerHTML = ''; $('artHint').textContent = '';
  openModal('artModal');
  if (art.sgdbId) { showArtGames([{ id: art.sgdbId, name: g.sgdbName || g.name }], art.sgdbId); loadArt(art.sgdbId); } else artSearch();
}
async function artSearch() {
  const q = $('artSearch').value.trim(); if (q.length < 2) return;
  $('artGames').innerHTML = '<span class="muted small">Searching…</span>'; $('artGrid').innerHTML = '';
  try {
    const { results } = await api('/api/sgdb/search?q=' + encodeURIComponent(q));
    if (!results.length) { $('artGames').innerHTML = ''; $('artHint').textContent = 'No game with that name on SteamGridDB. Try a shorter name.'; return; }
    showArtGames(results, results[0].id); loadArt(results[0].id);
  } catch (e) { $('artGames').innerHTML = ''; $('artHint').textContent = e.message; }
}
function showArtGames(list, activeId) {
  $('artGames').innerHTML = list.map((r) => `<button type="button" class="chip gsug${r.id === activeId ? ' on' : ''}" data-sg="${r.id}" data-name="${esc(r.name)}">${esc(r.name)}</button>`).join('');
}
$('artGames').addEventListener('click', (e) => {
  const b = e.target.closest('[data-sg]'); if (!b) return;
  $('artGames').querySelectorAll('.gsug').forEach((x) => x.classList.toggle('on', x === b));
  loadArt(+b.dataset.sg, b.dataset.name);
});
async function loadArt(sgId, name) {
  if (!art) return; art.sgdbId = sgId;
  const g = findGame(art.gameId); if (g) { g.sgdbId = sgId; if (name) g.sgdbName = name; save(false); }
  $('artGrid').innerHTML = '<span class="muted small">Loading artwork…</span>'; $('artHint').textContent = '';
  try {
    const { items } = await api(`/api/sgdb/assets?kind=${art.kind}&game=${sgId}`);
    if (!art || art.sgdbId !== sgId) return;
    if (!items.length) { $('artGrid').innerHTML = ''; $('artHint').textContent = 'SteamGridDB has no ' + ART_KINDS[art.kind].label.toLowerCase() + ' art for this game. Try another match above.'; return; }
    $('artGrid').innerHTML = items.map((it, i) => `<button type="button" class="art-item ${ART_KINDS[art.kind].cls}" data-i="${i}" title="${esc([it.style, it.author].filter(Boolean).join(' · '))}"><img src="${esc(it.thumb)}" loading="lazy" alt=""><span>${esc(it.style || '')}${it.author ? ' · ' + esc(it.author) : ''}</span></button>`).join('');
    art.items = items;
  } catch (e) { $('artGrid').innerHTML = ''; $('artHint').textContent = e.message; }
}
$('artGrid').addEventListener('click', async (e) => {
  const b = e.target.closest('.art-item'); if (!b || !art || !art.items) return;
  const it = art.items[+b.dataset.i]; if (!it) return;
  const g = findGame(art.gameId); if (!g) return;
  $('artHint').textContent = 'Downloading…'; $('artGrid').classList.add('busy');
  try {
    const { path } = await api('/api/sgdb/pick', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url: it.url, kind: art.kind, game: art.sgdbId }) });
    const done = art.done; art = null;
    closeModal('artModal');
    if (done) done(g, path, it.url);
  } catch (err) { $('artHint').textContent = err.message; }
  $('artGrid').classList.remove('busy');
});
$('artSearchBtn').onclick = artSearch;
$('artSearch').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); artSearch(); } });
function applyArt(kind) {
  return (g, path, remoteUrl) => {
    if (kind === 'grid') { g.cover = path; g.coverCustom = true; if (remoteUrl && /^https:\/\//.test(remoteUrl)) { g.coverRemote = remoteUrl; delete g.coverThumb; } }
    else if (kind === 'hero') { g.banner = path; g.bannerCustom = true; }
    else if (kind === 'icon') { g.icon = path; g._iconChecked = true; if (remoteUrl && /^https:\/\//.test(remoteUrl)) g.iconRemote = remoteUrl; }
    else { const first = !g.logo; g.logo = path; if (first) g.useLogo = true; }
    save(true); renderBoard();
    if (openId === g.id) { renderArt(g); $('dBanner').style.backgroundImage = cssUrl(g.banner || g.cover); }
    if (!$('sendModal').classList.contains('hidden') && sendId === g.id) $('sPreview').style.backgroundImage = cssUrl(g.banner || g.cover);
    toast(kind === 'logo' ? 'Logo set. It replaces the title on the board (untick it in the drawer to keep the text).' : (kind === 'hero' ? 'Banner set' : (kind === 'icon' ? 'Icon set' : 'Poster set')));
  };
}
document.querySelectorAll('[data-art]').forEach((b) => b.addEventListener('click', () => { const g = findGame(openId); if (g) openArt(b.dataset.art, g, applyArt(b.dataset.art)); }));
$('sBanner').onclick = () => { const g = findGame(sendId); if (g) openArt('hero', g, applyArt('hero')); };
$('dArtReset').onclick = () => {
  const g = findGame(openId); if (!g) return;
  g.coverCustom = false; g.bannerCustom = false; g.logo = ''; g.useLogo = false; g.icon = ''; g.iconRemote = ''; delete g._iconChecked;
  if (g.igdbId) { $('dRefresh').click(); toast('Back to the IGDB art'); }
  else { g.cover = ''; g.banner = ''; save(true); renderBoard(); renderArt(g); $('dBanner').style.backgroundImage = 'none'; toast('Art cleared'); }
  renderArt(g); touch(g);
};

// ------------------------------------------------------------------ calendar: drag a game onto a day
function setGameDate(id, iso) {
  const g = findGame(id); if (!g) return;
  if (g.stage === 'Published') { g.publishedAt = iso; g.dueDate = ''; } else g.dueDate = iso;
  save(true); renderCalendar();
  toast(iso ? `"${g.name}" → ${new Date(iso + 'T00:00:00').toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}` : `"${g.name}" has no target date now`);
}
function wireCalendarDnD(box) {
  let dragId = null;
  box.querySelectorAll('.cal-item[data-id]').forEach((b) => {
    b.draggable = true;
    b.addEventListener('dragstart', (e) => { dragId = b.dataset.id; e.dataTransfer.setData('text/plain', dragId); e.dataTransfer.effectAllowed = 'move'; b.classList.add('dragging'); box.classList.add('dragging-on'); });
    b.addEventListener('dragend', () => { b.classList.remove('dragging'); box.classList.remove('dragging-on'); box.querySelectorAll('.drop').forEach((x) => x.classList.remove('drop')); });
  });
  const targets = [...box.querySelectorAll('.cal-cell[data-date]'), box.querySelector('.cal-unsched')].filter(Boolean);
  targets.forEach((t) => {
    t.addEventListener('dragover', (e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; t.classList.add('drop'); });
    t.addEventListener('dragleave', (e) => { if (!t.contains(e.relatedTarget)) t.classList.remove('drop'); });
    t.addEventListener('drop', (e) => {
      e.preventDefault(); t.classList.remove('drop');
      const id = e.dataTransfer.getData('text/plain') || dragId; if (id) setGameDate(id, t.dataset.date || '');
    });
  });
}

// ------------------------------------------------------------------ settings: SteamGridDB key + card display
$('sgdbSave').onclick = async () => {
  try { await putJson('/api/settings', { sgdbApiKey: $('setSgdb').value }); await loadSettings(); $('setSgdb').value = ''; $('setSgdb').placeholder = appSettings.sgdbHasKey ? '•••••••• saved (leave blank to keep)' : 'Paste your SteamGridDB API key'; $('sgdbMsg').textContent = appSettings.sgdbHasKey ? 'Saved. Press TEST to check it.' : 'Nothing to save.'; if (openId) renderArt(findGame(openId)); }
  catch (e) { toast(e.message); }
};
$('sgdbTest').onclick = async () => {
  $('sgdbMsg').textContent = 'Testing…';
  try { const { results } = await api('/api/sgdb/search?q=zelda'); $('sgdbMsg').textContent = results.length ? `Works: found ${results.length} games (e.g. ${results[0].name}).` : 'Connected, but the search returned nothing.'; }
  catch (e) { $('sgdbMsg').textContent = e.message; }
};
$('sgdbClear').onclick = () => confirmBox('Remove the saved SteamGridDB key from this computer?', 'REMOVE', async () => { await putJson('/api/settings', { clearSgdb: true }); await loadSettings(); openSettings(); toast('SteamGridDB key removed'); });

function renderDisplayOptions() {
  $('dispBox').innerHTML = DISPLAY_OPTIONS.map(([k, label]) => `<label class="inline-check"><input type="checkbox" data-disp="${k}" ${show(k) ? 'checked' : ''}> ${esc(label)}</label>`).join('') +
    '<div class="row disp-actions"><button class="btn" type="button" id="dispAll">Show all</button><button class="btn" type="button" id="dispSimple">Simple (poster + title + studio)</button><button class="btn" type="button" id="dispMin">Title only</button></div>';
}
function setDisplay(map) { state.display = map; save(false); renderBoard(); renderDisplayOptions(); }
$('dispBox').addEventListener('change', (e) => {
  const cb = e.target.closest('[data-disp]'); if (!cb) return;
  const d = Object.assign({}, state.display || {}); if (cb.checked) delete d[cb.dataset.disp]; else d[cb.dataset.disp] = false;
  state.display = Object.keys(d).length ? d : null; save(false); renderBoard();
});
$('dispBox').addEventListener('click', (e) => {
  if (e.target.id === 'dispAll') setDisplay(null);
  else if (e.target.id === 'dispSimple') { const d = {}; DISPLAY_OPTIONS.forEach(([k]) => { if (k !== 'cover' && k !== 'studio') d[k] = false; }); setDisplay(d); }
  else if (e.target.id === 'dispMin') { const d = {}; DISPLAY_OPTIONS.forEach(([k]) => { if (k !== 'cover') d[k] = false; }); setDisplay(d); }
});

// ------------------------------------------------------------------ settings
function updateChannelUI() {
  const ch = appSettings.youtubeChannel;
  const label = (ch && (ch.handle || ch.title)) || '';
  document.querySelectorAll('.sbar-ch').forEach((el) => el.setAttribute('data-ch', label));
  const avHd = $('avMenuChannel'); if (avHd) avHd.textContent = label || 'Critical Hit Studio';
  const btn = $('ytStudioBtn');
  if (btn) {
    const url = ch && ch.id ? 'https://studio.youtube.com/channel/' + encodeURIComponent(ch.id) : (label ? 'https://studio.youtube.com/' : '');
    btn.classList.toggle('hidden', !url);
    if (url) { btn.href = url; btn.title = 'Open YouTube Studio' + (label ? ' (' + label + ')' : ''); }
    else btn.removeAttribute('href');
  }
  const avLink = $('ytAvatarBtn');
  if (avLink) {
    const chUrl = ch && ch.handle ? 'https://www.youtube.com/' + encodeURIComponent(ch.handle).replace('%40', '@') : (ch && ch.id ? 'https://www.youtube.com/channel/' + encodeURIComponent(ch.id) : '');
    avLink.classList.toggle('hidden', !chUrl);
    if (chUrl) { avLink.href = chUrl; avLink.title = 'Open YouTube channel' + (label ? ' (' + label + ')' : ''); }
    else avLink.removeAttribute('href');
  }
  const avBtn = $('avatarMenuBtn');
  if (avBtn) {
    const avSrc = ch && ch.avatar && safeUrl(ch.avatar);
    const initChar = (label.replace(/^@/, '').charAt(0) || 'C').toUpperCase();
    avBtn.innerHTML = avSrc ? `<img src="${esc(avSrc)}" alt="${esc(label)}">` : `<span class="sbar-av-init">${esc(initChar)}</span>`;
  }
}
const FONT_STACKS = {
  orbitron: "'Orbitron', sans-serif",
  rajdhani: "'Rajdhani', system-ui, sans-serif",
  teko: "'Teko', sans-serif",
  segoe: "'Segoe UI', 'Inter', system-ui, sans-serif",
  bahnschrift: "'Bahnschrift', 'Segoe UI', system-ui, sans-serif",
  trebuchet: "'Trebuchet MS', 'Segoe UI', sans-serif",
  georgia: "'Georgia', 'Times New Roman', serif",
  verdana: "'Verdana', 'Segoe UI', sans-serif",
  mono: "'Cascadia Code', 'Consolas', 'Courier New', monospace"
};
const FONT_OPTIONS = [
  { id: '', label: 'Use Overall Preset' },
  { id: 'orbitron', label: 'Orbitron (Sci-Fi)' },
  { id: 'rajdhani', label: 'Rajdhani (Tech)' },
  { id: 'teko', label: 'Teko (Tall Arcade)' },
  { id: 'segoe', label: 'Segoe UI / Inter (Clean)' },
  { id: 'bahnschrift', label: 'Bahnschrift (Tactical HUD)' },
  { id: 'trebuchet', label: 'Trebuchet MS (Warm)' },
  { id: 'georgia', label: 'Georgia (Editorial Serif)' },
  { id: 'verdana', label: 'Verdana (Wide Clean)' },
  { id: 'mono', label: 'Cascadia / Consolas (Mono)' }
];
const FONT_PRESETS = {
  default:   { head: 'orbitron',    body: 'rajdhani',    title: 'rajdhani',    badge: 'segoe',       notes: 'segoe' },
  modern:    { head: 'segoe',       body: 'segoe',       title: 'segoe',       badge: 'segoe',       notes: 'segoe' },
  tactical:  { head: 'bahnschrift', body: 'bahnschrift', title: 'bahnschrift', badge: 'bahnschrift', notes: 'mono' },
  editorial: { head: 'trebuchet',   body: 'segoe',       title: 'trebuchet',   badge: 'segoe',       notes: 'georgia' },
  arcade:    { head: 'teko',        body: 'rajdhani',    title: 'teko',        badge: 'bahnschrift', notes: 'segoe' },
  mono:      { head: 'mono',        body: 'mono',        title: 'mono',        badge: 'mono',        notes: 'mono' }
};
function applyFontStyles() {
  const presetId = FONT_PRESETS[appSettings.fontPreset] ? appSettings.fontPreset : 'default';
  const base = FONT_PRESETS[presetId];
  const cf = (appSettings.customFonts && typeof appSettings.customFonts === 'object') ? appSettings.customFonts : {};
  const isCustom = presetId !== 'default' || Object.keys(cf).some((k) => !!cf[k]);
  const rootEl = document.documentElement;
  if (isCustom) rootEl.setAttribute('data-font-custom', '1');
  else rootEl.removeAttribute('data-font-custom');
  ['head', 'body', 'title', 'badge', 'notes'].forEach((slot) => {
    const key = (cf[slot] && FONT_STACKS[cf[slot]]) ? cf[slot] : base[slot];
    rootEl.style.setProperty(`--font-${slot}`, FONT_STACKS[key] || FONT_STACKS.segoe);
  });
}
function renderFontSettings() {
  if ($('setFontPreset')) $('setFontPreset').value = FONT_PRESETS[appSettings.fontPreset] ? appSettings.fontPreset : 'default';
  const cf = (appSettings.customFonts && typeof appSettings.customFonts === 'object') ? appSettings.customFonts : {};
  const optsHtml = FONT_OPTIONS.map((o) => `<option value="${o.id}">${esc(o.label)}</option>`).join('');
  [['setFontHead', 'head'], ['setFontBody', 'body'], ['setFontTitle', 'title'], ['setFontBadge', 'badge'], ['setFontNotes', 'notes']].forEach(([id, key]) => {
    const sel = $(id); if (!sel) return;
    if (!sel.options.length) sel.innerHTML = optsHtml;
    sel.value = cf[key] || '';
  });
}
async function saveFontSettings() {
  const fontPreset = ($('setFontPreset') && $('setFontPreset').value) || 'default';
  const customFonts = {};
  [['setFontHead', 'head'], ['setFontBody', 'body'], ['setFontTitle', 'title'], ['setFontBadge', 'badge'], ['setFontNotes', 'notes']].forEach(([id, key]) => {
    const v = ($(id) && $(id).value) || '';
    if (v) customFonts[key] = v;
  });
  appSettings.fontPreset = fontPreset;
  appSettings.customFonts = customFonts;
  applyFontStyles();
  try { await putJson('/api/settings', { fontPreset, customFonts }); } catch (e) { toast(e.message); }
}
if ($('setFontPreset')) $('setFontPreset').onchange = () => { saveFontSettings(); toast('Font preset updated'); };
['setFontHead', 'setFontBody', 'setFontTitle', 'setFontBadge', 'setFontNotes'].forEach((id) => {
  if ($(id)) $(id).onchange = saveFontSettings;
});
if ($('fontResetBtn')) $('fontResetBtn').onclick = () => {
  if ($('setFontPreset')) $('setFontPreset').value = 'default';
  ['setFontHead', 'setFontBody', 'setFontTitle', 'setFontBadge', 'setFontNotes'].forEach((id) => { if ($(id)) $(id).value = ''; });
  saveFontSettings();
  toast('Fonts reset to Studio Default');
};

function applyBrandingUI() {
  const th = ['default', 'isac', 'discord', 'oled'].includes(appSettings.theme) ? appSettings.theme : 'default';
  document.documentElement.setAttribute('data-theme', th);
  if ((th === 'default' || th === 'oled') && /^#[0-9a-f]{6}$/i.test(appSettings.accentColor || '')) {
    document.documentElement.style.setProperty('--red', appSettings.accentColor);
  } else {
    document.documentElement.style.removeProperty('--red');
  }
  const aw = $('accentRowWrap'); if (aw) aw.classList.toggle('hidden', th !== 'default' && th !== 'oled');
  document.querySelectorAll('#themePicker .theme-card').forEach((c) => c.classList.toggle('on', c.dataset.themePick === th));
  const nl = ['modern', 'classic'].includes(appSettings.navLayout) ? appSettings.navLayout : 'modern';
  document.documentElement.setAttribute('data-nav', nl);
  if ($('setNavLayout')) $('setNavLayout').value = nl;
  if ($('avNavBadge')) $('avNavBadge').textContent = nl === 'modern' ? 'Modern' : 'Classic';
  document.querySelectorAll('.nav-hl-link').forEach((hl) => hl.classList.toggle('hidden', appSettings.showHitList === false));
  applyFontStyles();
}
$('themePicker').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-theme-pick]'); if (!b) return;
  const th = b.dataset.themePick;
  appSettings.theme = th;
  applyBrandingUI();
  renderBoard();
  const names = { isac: 'ISAC // SHD', discord: 'Discord', oled: 'OLED Black', default: 'Vanilla' };
  try { await putJson('/api/settings', { theme: th }); toast('Theme changed to ' + (names[th] || 'Vanilla')); }
  catch (err) { toast(err.message); }
});
if ($('setNavLayout')) $('setNavLayout').addEventListener('change', async (e) => {
  const nl = e.target.value === 'classic' ? 'classic' : 'modern';
  appSettings.navLayout = nl;
  applyBrandingUI();
  try { await putJson('/api/settings', { navLayout: nl }); toast('Navigation set to ' + (nl === 'modern' ? 'Modern (Slim Left Rail)' : 'Classic (Workflow Pillars)')); }
  catch (err) { toast(err.message); }
});
function updatePill() {
  const badge = $('igdbMenuBadge');
  if (badge) {
    badge.className = 'nav-av-badge ' + (appSettings.igdbConfigured ? 'ok' : 'off');
    badge.textContent = appSettings.igdbConfigured ? 'ONLINE' : 'SET UP';
  }
  setStatus(saving ? 'saving' : 'saved');
  applyBrandingUI();
  updateChannelUI();
}
async function loadSettings() { try { appSettings = await api('/api/settings'); } catch (e) { /* offline server? keep defaults */ } updatePill(); if (loaded) renderBoard(); }
function renderFormatSettings() {
  const list = formatsOf();
  $('fmtCfgList').innerHTML = list.map((f, i) => `<div class="cfg-row" data-fi="${i}">
    <input class="field" data-fk="label" value="${esc(f.label)}" maxlength="32" placeholder="Format name">
    <input class="field" data-fk="short" value="${esc(f.short)}" maxlength="14" placeholder="Short tag">
    <input type="color" data-fk="color" value="${esc(f.color)}" title="Badge colour">
    <button type="button" class="btn icon danger" data-fdel="${i}" title="Remove" ${list.length <= 1 ? 'disabled' : ''}>×</button>
  </div>`).join('');
}
function renderOwnershipSettings() {
  const list = ownershipsOf();
  $('ownCfgList').innerHTML = list.map((o, i) => `<div class="cfg-row own" data-oi="${i}">
    <input class="field" data-ok="label" value="${esc(o.label)}" maxlength="20" placeholder="Label (e.g. Owned)">
    <input type="color" data-ok="color" value="${esc(o.color)}" title="Text colour">
    <button type="button" class="btn icon danger" data-odel="${i}" title="Remove">×</button>
  </div>`).join('') || '<div class="muted small">No ownership labels configured.</div>';
}
$('fmtCfgList').addEventListener('input', (e) => {
  const row = e.target.closest('[data-fi]'); if (!row) return;
  const list = formatsOf(); const f = list[+row.dataset.fi]; if (!f) return;
  const k = e.target.dataset.fk; if (!k) return;
  f[k] = k === 'short' ? e.target.value.toUpperCase() : e.target.value;
  state.formats = list; save(false); renderBoard();
});
$('fmtCfgList').addEventListener('click', (e) => {
  const b = e.target.closest('[data-fdel]'); if (!b) return;
  const list = formatsOf(); if (list.length <= 1) return;
  list.splice(+b.dataset.fdel, 1); state.formats = list; save(true); renderFormatSettings(); renderBoard();
});
$('fmtCfgAdd').onclick = () => {
  const list = formatsOf(); if (list.length >= 16) return toast('Up to 16 formats.');
  list.push({ id: 'f_' + PL.rid(), label: 'New Format', short: 'NEW', color: '#22D3EE' });
  state.formats = list; save(false); renderFormatSettings(); renderBoard();
};
$('fmtCfgReset').onclick = () => confirmBox('Reset video formats to defaults?', 'RESET', () => { state.formats = null; save(true); renderFormatSettings(); renderBoard(); });

$('ownCfgList').addEventListener('input', (e) => {
  const row = e.target.closest('[data-oi]'); if (!row) return;
  const list = ownershipsOf().map((o) => Object.assign({}, o)); const o = list[+row.dataset.oi]; if (!o) return;
  const k = e.target.dataset.ok; if (!k) return;
  o[k] = e.target.value; state.ownerships = list; save(false); renderBoard();
});
$('ownCfgList').addEventListener('click', (e) => {
  const b = e.target.closest('[data-odel]'); if (!b) return;
  const list = ownershipsOf().map((o) => Object.assign({}, o));
  list.splice(+b.dataset.odel, 1); state.ownerships = list; save(true); renderOwnershipSettings(); renderBoard();
});
$('ownCfgAdd').onclick = () => {
  const list = ownershipsOf().map((o) => Object.assign({}, o)); if (list.length >= 10) return toast('Up to 10 labels.');
  list.push({ id: 'o_' + PL.rid(), label: 'Label', color: '#22D3EE' });
  state.ownerships = list; save(false); renderOwnershipSettings(); renderBoard();
};
$('ownCfgReset').onclick = () => confirmBox('Reset ownership labels to defaults?', 'RESET', () => { state.ownerships = null; save(true); renderOwnershipSettings(); renderBoard(); });

$('setAccentReset').onclick = () => { $('setAccent').value = '#e60000'; };
$('brandSave').onclick = async () => {
  try {
    await putJson('/api/settings', {
      theme: appSettings.theme || 'default',
      navLayout: ($('setNavLayout') && $('setNavLayout').value) || 'modern',
      accentColor: $('setAccent').value || '#e60000',
      showHitList: !!$('setShowHitList').checked,
      useScores: !!$('setUseScores').checked,
      startPage: ($('setStartPage') && $('setStartPage').value) || 'home'
    });
    await loadSettings(); toast('Appearance saved');
  } catch (e) { toast(e.message); }
};

async function importRecentYoutubeUploads(btn) {
  if (!appSettings.youtubeHasKey || !appSettings.youtubeChannel) { toast('Link your YouTube channel and API key in Settings first.'); return; }
  const orig = btn.textContent; btn.disabled = true; btn.textContent = 'Importing…';
  try {
    const { videos } = await api('/api/youtube/channel-videos');
    const existingIds = new Set(state.games.map((g) => ytId(g.videoUrl)).filter(Boolean));
    let added = 0;
    (videos || []).slice(0, 20).forEach((v) => {
      if (!v.id || existingIds.has(v.id)) return;
      existingIds.add(v.id);
      const g = initGame({
        id: uid(), igdbId: null, name: v.title || 'Untitled Video', developers: [], publishers: [], genres: [], platforms: [],
        releaseDate: '', stage: 'Published', publishedAt: v.publishedAt ? v.publishedAt.slice(0, 10) : todayIso(),
        videoUrl: v.url, playedOn: '', hoursPlayed: 0, hype: 0, cover: '', banner: '', ttb: null, sentToHitList: false, createdAt: Date.now()
      });
      state.games.unshift(g); added++;
    });
    if (added) { save(true); renderBoard(); }
    toast(added ? `Imported ${added} recent video${added === 1 ? '' : 's'} into Published` : 'All recent uploads are already on your board.');
  } catch (e) { toast(e.message); }
  btn.disabled = false; btn.textContent = orig;
}
$('ytChImport').onclick = () => importRecentYoutubeUploads($('ytChImport'));
$('emptyImportYt').onclick = () => importRecentYoutubeUploads($('emptyImportYt'));

let settingsTab = 'appearance';
function setSettingsTab(tab) {
  settingsTab = tab || 'appearance';
  document.querySelectorAll('#settingsNav .set-tab').forEach((b) => {
    const on = b.dataset.stab === settingsTab;
    b.classList.toggle('active', on); b.setAttribute('aria-selected', on ? 'true' : 'false');
  });
  document.querySelectorAll('#settingsPane .set-panel').forEach((p) => p.classList.toggle('hidden', p.dataset.spanel !== settingsTab));
  const pane = $('settingsPane'); if (pane) pane.scrollTop = 0;
}
$('settingsNav').addEventListener('click', (e) => {
  const b = e.target.closest('.set-tab'); if (b) setSettingsTab(b.dataset.stab);
});
$('reopenWizardBtn').onclick = () => { closeModal('settingsModal'); openWizard(); };

function openSettings(tab) {
  setSettingsTab(typeof tab === 'string' ? tab : settingsTab);
  $('setAccent').value = appSettings.accentColor || '#e60000';
  if ($('setStartPage')) $('setStartPage').value = appSettings.startPage || 'home';
  $('setShowHitList').checked = appSettings.showHitList !== false;
  $('setUseScores').checked = !!appSettings.useScores;
  renderFontSettings();
  if ($('setVsApp')) $('setVsApp').value = appSettings.vocalscrollAppPath || '';
  if ($('setVsUrl')) $('setVsUrl').value = appSettings.vocalscrollUrl || 'https://vocalscroll.com';
  if ($('setVsAppPick')) $('setVsAppPick').classList.toggle('hidden', !window.chlDesktop);
  if ($('setDiscordOn')) $('setDiscordOn').checked = !!appSettings.discordRpcEnabled;
  if ($('setDiscordShowGame')) $('setDiscordShowGame').checked = appSettings.discordRpcShowGame !== false;
  if ($('setDiscordArtMode')) $('setDiscordArtMode').value = appSettings.discordRpcArtMode || 'icon';
  if ($('setDiscordId')) $('setDiscordId').value = appSettings.discordClientId || '';
  refreshDiscordStatus();
  renderFormatSettings(); renderOwnershipSettings();
  $('setId').value = appSettings.igdbClientId || ''; $('setSecret').value = '';
  $('setSecret').placeholder = appSettings.igdbHasSecret ? '•••••••• saved (leave blank to keep)' : 'Paste your Client Secret';
  $('testSteps').innerHTML = ''; $('setYt').value = ''; $('ytMsg').textContent = '';
  $('setYt').placeholder = appSettings.youtubeHasKey ? '•••••••• saved (leave blank to keep)' : 'Paste your API key';
  const ch = appSettings.youtubeChannel;
  $('setYtCh').value = (ch && (ch.handle || ch.id)) || '';
  $('ytChImport').disabled = !(appSettings.youtubeHasKey && ch);
  $('ytChMsg').textContent = ch ? ('Linked: ' + (ch.handle || ch.title || ch.id) + (ch.subscribers != null ? ' · ' + compact(ch.subscribers) + ' subscribers' : '') + (ch.id ? ' · direct Studio link active' : '')) : '';
  $('resyncMsg').textContent = '';
  $('setSgdb').value = ''; $('sgdbMsg').textContent = ''; $('setSgdb').placeholder = appSettings.sgdbHasKey ? '•••••••• saved (leave blank to keep)' : 'Paste your SteamGridDB API key';
  renderDisplayOptions(); renderCadenceSettings(); renderTemplates(); openModal('settingsModal');
}

// ---- YouTube channel linking
$('ytChSave').onclick = async () => {
  const raw = $('setYtCh').value.trim();
  if (!raw) { $('ytChMsg').textContent = 'Enter a @handle or YouTube channel link first.'; return; }
  $('ytChMsg').textContent = appSettings.youtubeHasKey ? 'Looking up channel…' : 'Saving…';
  try {
    let ch = { handle: raw };
    if (appSettings.youtubeHasKey) {
      try { ch = await api('/api/youtube/channel?q=' + encodeURIComponent(raw)); }
      catch (e) { $('ytChMsg').textContent = e.message + ' (Saved handle anyway.)'; }
    }
    channelVideosCache = null; await putJson('/api/settings', { youtubeChannel: ch });
    await loadSettings();
    const cur = appSettings.youtubeChannel;
    if (cur) {
      $('setYtCh').value = cur.handle || cur.id || raw;
      $('ytChMsg').textContent = 'Linked: ' + (cur.handle || cur.title || cur.id) + (cur.subscribers != null ? ' · ' + compact(cur.subscribers) + ' subscribers' : '') + (cur.id ? ' · direct Studio link active' : '');
      toast('YouTube channel linked');
    } else {
      $('ytChMsg').textContent = 'That does not look like a YouTube @handle or channel link.';
    }
  } catch (e) { $('ytChMsg').textContent = e.message; }
};
$('ytChClear').onclick = () => confirmBox('Unlink your YouTube channel from the app?', 'UNLINK', async () => {
  channelVideosCache = null; await putJson('/api/settings', { clearYoutubeChannel: true });
  await loadSettings(); $('setYtCh').value = ''; $('ytChMsg').textContent = 'Channel unlinked.'; toast('YouTube channel unlinked');
});

// ---- YouTube key
$('ytSave').onclick = async () => {
  try { await putJson('/api/settings', { youtubeApiKey: $('setYt').value }); await loadSettings(); $('setYt').value = ''; $('setYt').placeholder = appSettings.youtubeHasKey ? '•••••••• saved (leave blank to keep)' : 'Paste your API key'; $('ytMsg').textContent = appSettings.youtubeHasKey ? 'Saved. Press TEST to check it.' : 'Nothing to save.'; if (openId) renderVideo(findGame(openId)); }
  catch (e) { toast(e.message); }
};
$('ytTest').onclick = async () => {
  $('ytMsg').textContent = 'Testing…';
  try { const d = await api('/api/youtube/video?id=jNQXAC9IVRw'); $('ytMsg').textContent = 'Works: read "' + d.title + '" (' + compact(d.views) + ' views).'; }
  catch (e) { $('ytMsg').textContent = e.message; }
};
$('ytClear').onclick = () => confirmBox('Remove the saved YouTube API key from this computer?', 'REMOVE', async () => { await putJson('/api/settings', { clearYoutube: true }); await loadSettings(); openSettings(); toast('YouTube key removed'); });

// ---- checklist templates
function renderTemplates() {
  const t = templatesOf();
  $('tplBox').innerHTML = TEMPLATE_STAGES.map((st) => `<label><span>${esc(st)}</span><textarea class="field" rows="4" data-stage="${esc(st)}" placeholder="One item per line">${esc((t[st] || []).join('\n'))}</textarea></label>`).join('');
}
$('tplBox').addEventListener('input', (e) => {
  const ta = e.target.closest('textarea'); if (!ta) return;
  if (!state.templates) state.templates = JSON.parse(JSON.stringify(DEFAULT_TEMPLATES));
  state.templates[ta.dataset.stage] = ta.value.split('\n').map((x) => x.trim()).filter(Boolean).slice(0, 30);
  save(false);
});
$('tplReset').onclick = () => confirmBox('Reset every stage checklist to the defaults? Lists already on cards stay as they are.', 'RESET', () => { state.templates = null; save(true); renderTemplates(); toast('Checklists reset'); });

// ---- re-sync every IGDB game (throttled by the server to IGDB's rate limit)
$('resyncBtn').onclick = () => {
  const list = state.games.filter((g) => g.igdbId);
  if (!list.length) { $('resyncMsg').textContent = 'No IGDB-linked games yet.'; return; }
  confirmBox(`Re-fetch ${list.length} game${list.length > 1 ? 's' : ''} from IGDB? This takes about ${Math.max(1, Math.round(list.length * 0.8))} second${list.length > 1 ? 's' : ''} or more.`, 'RE-SYNC', async () => {
    const b = $('resyncBtn'); b.disabled = true; let ok = 0, fail = 0, firstErr = '';
    for (let i = 0; i < list.length; i++) {
      $('resyncMsg').textContent = `${i + 1}/${list.length}: ${list[i].name}`;
      try { gameFromIgdb(await api('/api/igdb/game/' + list[i].igdbId), list[i]); ok++; }
      catch (e) { fail++; firstErr = firstErr || e.message; if (/rate limit|not set up|rejected/i.test(e.message)) break; }
    }
    save(true); renderBoard(); b.disabled = false;
    $('resyncMsg').textContent = `Updated ${ok}` + (fail ? `, ${fail} failed (${firstErr})` : '') + '.';
  });
};
$('setSave').onclick = async () => {
  try {
    await putJson('/api/settings', { igdbClientId: $('setId').value, igdbClientSecret: $('setSecret').value });
    await loadSettings(); $('setSecret').value = ''; $('setSecret').placeholder = appSettings.igdbHasSecret ? '•••••••• saved (leave blank to keep)' : 'Paste your Client Secret';
    toast(appSettings.igdbConfigured ? 'IGDB credentials saved. Press TEST CONNECTION to check them.' : 'Saved. Both Client ID and Secret are needed.');
  } catch (e) { toast(e.message); }
};
$('setTest').onclick = async () => {
  const ul = $('testSteps'); ul.innerHTML = '<li>Testing…</li>'; $('setTest').disabled = true;
  try {
    const { steps } = await api('/api/igdb/test', { method: 'POST' });
    ul.innerHTML = steps.map((s) => `<li class="${s.ok ? 'ok' : 'bad'}">${esc(s.name)}<small>${esc(s.detail)}</small></li>`).join('');
  } catch (e) { ul.innerHTML = `<li class="bad">${esc(e.message)}</li>`; }
  $('setTest').disabled = false;
};
$('setClear').onclick = () => confirmBox('Remove the saved IGDB credentials from this computer?', 'REMOVE', async () => {
  await putJson('/api/settings', { clearIgdb: true }); await loadSettings(); openSettings(); toast('Credentials removed');
});
$('expBtn').onclick = () => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' }));
  a.download = 'critical-hit-planner-backup.json'; document.body.appendChild(a); a.click(); a.remove();
};
$('impBtn').onclick = () => $('impFile').click();
$('impFile').onchange = async (e) => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  try {
    const doc = JSON.parse(await f.text());
    if (!doc || !Array.isArray(doc.games)) throw new Error('not a planner backup');
    confirmBox(`Replace the board with ${doc.games.length} games from this file? Your current board will be overwritten (a daily backup is kept).`, 'REPLACE', () => {
      state = { version: 1, games: doc.games, templates: doc.templates || null, display: doc.display || null, cadence: doc.cadence || null, journal: (Array.isArray(doc.journal) ? doc.journal : []).map(PL.normJournal), formats: doc.formats || null, ownerships: doc.ownerships || null, standaloneThumbs: Array.isArray(doc.standaloneThumbs) ? doc.standaloneThumbs : [], releaseWatches: Array.isArray(doc.releaseWatches) ? doc.releaseWatches : [] }; save(true); renderBoard(); closeModal('settingsModal'); toast(`Imported ${doc.games.length} games`);
    });
  } catch (err) { toast('Import failed: ' + err.message); }
};
if ($('studioExpBtn')) $('studioExpBtn').onclick = () => {
  const bundle = {
    studioBackupVersion: 1,
    exportedAt: new Date().toISOString(),
    planner: state,
    preferences: {
      theme: appSettings.theme || 'default',
      accentColor: appSettings.accentColor || '#e60000',
      showHitList: appSettings.showHitList !== false,
      useScores: !!appSettings.useScores,
      startPage: appSettings.startPage || 'home'
    }
  };
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' }));
  a.download = `critical-hit-studio-backup-${todayIso()}.json`;
  document.body.appendChild(a); a.click(); a.remove();
  toast('Full Studio Backup downloaded');
};
if ($('studioImpBtn')) $('studioImpBtn').onclick = () => $('studioImpFile').click();
if ($('studioImpFile')) $('studioImpFile').onchange = async (e) => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  try {
    const raw = JSON.parse(await f.text());
    const doc = (raw && raw.planner && Array.isArray(raw.planner.games)) ? raw.planner : (raw && Array.isArray(raw.games) ? raw : null);
    if (!doc) throw new Error('Not a valid Studio Backup file');
    const prefs = raw && raw.preferences && typeof raw.preferences === 'object' ? raw.preferences : null;
    confirmBox(`Restore ${doc.games.length} games${prefs ? ' and your appearance/startup preferences' : ''} from this backup?`, 'RESTORE', async () => {
      state = { version: 1, games: doc.games, templates: doc.templates || null, display: doc.display || null, cadence: doc.cadence || null, journal: (Array.isArray(doc.journal) ? doc.journal : []).map(PL.normJournal), formats: doc.formats || null, ownerships: doc.ownerships || null, standaloneThumbs: Array.isArray(doc.standaloneThumbs) ? doc.standaloneThumbs : [], releaseWatches: Array.isArray(doc.releaseWatches) ? doc.releaseWatches : [] };
      if (prefs) { try { await putJson('/api/settings', prefs); await loadSettings(); } catch (err) { /* best effort */ } }
      save(true); renderBoard(); closeModal('settingsModal');
      toast(`Restored ${doc.games.length} games from Studio Backup`);
    });
  } catch (err) { toast('Restore failed: ' + err.message); }
};

// ------------------------------------------------------------------ wiring / keyboard / init
$('addBtn').onclick = () => openAdd('Backlogged');
$('emptyAdd').onclick = () => openAdd('Backlogged');
function openWizard() {
  $('wizYtCh').value = (appSettings.youtubeChannel && (appSettings.youtubeChannel.handle || appSettings.youtubeChannel.id)) || '';
  $('wizShowHitList').checked = appSettings.showHitList !== false;
  $('wizUseScores').checked = !!appSettings.useScores;
  $('wizIgdbId').value = appSettings.igdbClientId || ''; $('wizIgdbSec').value = '';
  $('wizStep1').classList.remove('hidden'); $('wizStep2').classList.add('hidden');
  $('wizDot1').classList.add('on'); $('wizDot2').classList.remove('on');
  openModal('wizardModal');
}
$('emptyWizard').onclick = openWizard;
$('wizSkip').onclick = () => { try { localStorage.setItem('chl_wiz_done', '1'); } catch (e) {} closeModal('wizardModal'); };
$('wizNext').onclick = () => {
  $('wizStep1').classList.add('hidden'); $('wizStep2').classList.remove('hidden');
  $('wizDot2').classList.add('on');
};
$('wizBack').onclick = () => {
  $('wizStep2').classList.add('hidden'); $('wizStep1').classList.remove('hidden');
  $('wizDot2').classList.remove('on');
};
$('wizFinish').onclick = async () => {
  const payload = {
    showHitList: !!$('wizShowHitList').checked,
    useScores: !!$('wizUseScores').checked
  };
  const ch = $('wizYtCh').value.trim();
  if (ch) payload.youtubeChannel = { handle: ch };
  const cid = $('wizIgdbId').value.trim(), csec = $('wizIgdbSec').value.trim();
  if (cid) payload.igdbClientId = cid;
  if (csec) payload.igdbClientSecret = csec;
  try { await putJson('/api/settings', payload); await loadSettings(); } catch (e) { toast(e.message); }
  try { localStorage.setItem('chl_wiz_done', '1'); } catch (e) {}
  closeModal('wizardModal'); toast('Setup saved! Add your first game whenever you are ready.');
};
$('settingsBtn').onclick = () => { closeHeaderMenus(); openSettings(); };
$('igdbPill').onclick = () => { closeHeaderMenus(); openSettings('connections'); };
$('noticeSetup').onclick = () => { closeModal('addModal'); openSettings('connections'); };
function gameMatchesBoardFilter(g, q) {
  const fmtLabels = PL.gameFormats(g).map((fid) => (formatById(fid) || {}).label || '').join(' ');
  const missText = q && ![g.name, studioOf(g), g.series || '', (g.genres || []).join(' '), P.label(g.playedOn, 'full'), (g.platforms || []).join(' '), fmtLabels, g.part ? 'part ' + g.part : ''].join(' ').toLowerCase().includes(q);
  const missFmt = qFormat && !PL.gameFormats(g).includes(qFormat);
  const missPlat = qPlatform && g.playedOn !== qPlatform;
  const missSeries = qSeries && (g.series || '').trim() !== qSeries;
  return !(missText || missFmt || missPlat || missSeries);
}
function applyBoardFilterInPlace() {
  if (view !== 'board') return;
  const board = $('board');
  if (!board || !board.children.length) { renderBoardView(); return; }
  const q = $('filterInput').value.trim().toLowerCase();
  const byId = new Map(state.games.map((g) => [g.id, g]));
  board.querySelectorAll('.card[data-id]').forEach((el) => {
    const g = byId.get(el.dataset.id);
    if (g) el.classList.toggle('dim', !gameMatchesBoardFilter(g, q));
  });
  board.querySelectorAll('.part-stack[data-stack-ids]').forEach((stEl) => {
    const ids = (stEl.dataset.stackIds || '').split(',').filter(Boolean);
    const anyMatch = ids.some((id) => { const g = byId.get(id); return g && gameMatchesBoardFilter(g, q); });
    stEl.classList.toggle('dim', !anyMatch);
  });
}

$('filterInput').addEventListener('input', applyBoardFilterInPlace);
$('hideArchived').addEventListener('change', () => { hideArchived = $('hideArchived').checked; try { localStorage.setItem('chl_hide_archived', hideArchived ? '1' : '0'); } catch (e) { /* ignore */ } renderBoard(); });
$('simpleBoard').addEventListener('change', () => { simpleBoard = $('simpleBoard').checked; document.body.classList.toggle('simple-board', simpleBoard); try { localStorage.setItem('chl_simple_board', simpleBoard ? '1' : '0'); } catch (e) { /* ignore */ } renderBoard(); });

document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); openCmdPalette(); return; }
  if (e.key === 'Escape') { closeHeaderMenus(); if (closeTopModal()) e.preventDefault(); else if (document.activeElement === $('filterInput')) { $('filterInput').value = ''; applyBoardFilterInPlace(); } return; }
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const a = document.activeElement; const typing = a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.tagName === 'SELECT');
  if (typing) return;
  if (document.querySelector('.modal:not(.hidden)')) return;
  if (e.key === '/') { e.preventDefault(); $('filterInput').focus(); }
  else if (e.key.toLowerCase() === 'n') { e.preventDefault(); openAdd('Backlogged'); }
});

(async function init() {
  try { hideArchived = localStorage.getItem('chl_hide_archived') === '1'; $('hideArchived').checked = hideArchived; simpleBoard = localStorage.getItem('chl_simple_board') === '1'; $('simpleBoard').checked = simpleBoard; document.body.classList.toggle('simple-board', simpleBoard); } catch (e) { /* ignore */ }
  const qv = new URLSearchParams(location.search).get('view');
  const VALID_VIEWS = ['home', 'board', 'calendar', 'stats', 'journal', 'scripts', 'thumbnail', 'radar'];
  await loadSettings();
  if (VALID_VIEWS.includes(qv)) {
    view = qv;
  } else {
    const sp = appSettings.startPage || 'home';
    if (sp === 'hitlist' && appSettings.showHitList !== false) {
      location.replace('/hitlist');
      return;
    }
    view = VALID_VIEWS.includes(sp) ? sp : 'home';
  }
  try {
    const doc = await api('/api/planner');
    let migrated = false;
    state = { version: 1, templates: doc.templates || null, display: doc.display || null, cadence: doc.cadence || null, journal: (Array.isArray(doc.journal) ? doc.journal : []).map(PL.normJournal), formats: doc.formats || null, ownerships: doc.ownerships || null, standaloneThumbs: Array.isArray(doc.standaloneThumbs) ? doc.standaloneThumbs : [], releaseWatches: Array.isArray(doc.releaseWatches) ? doc.releaseWatches : [], radarEvents: Array.isArray(doc.radarEvents) ? doc.radarEvents : [], steamWatches: Array.isArray(doc.steamWatches) ? doc.steamWatches : [], radarWatchlist: Array.isArray(doc.radarWatchlist) ? doc.radarWatchlist : [], ytDescTemplate: typeof doc.ytDescTemplate === 'string' ? doc.ytDescTemplate : '', ytDescTemplates: Array.isArray(doc.ytDescTemplates) ? doc.ytDescTemplates : null, ytCreditPresets: Array.isArray(doc.ytCreditPresets) ? doc.ytCreditPresets : null, games: (doc.games || []).map((g) => {
      const game = Object.assign({ stage: 'Backlogged', developers: [], genres: [], platforms: [], publishers: [], hype: 0, hoursPlayed: 0 }, g);
      // "Played on" used to be free text; it is now one of the platform ids. Convert old values once.
      if (game.playedOn && !P.byId(game.playedOn)) {
        const id = P.detect(game.playedOn);
        if (!id) game.playedOnLegacy = game.playedOn;
        game.playedOn = id; migrated = true;
      }
      // 1.8: viewer requests are gone; old tags/series text becomes a video format when it names one; Planned no longer asks about platform or embargo
      if ('requests' in game) { delete game.requests; migrated = true; }
      if (!game.format) { const f = PL.guessFormat(game.tags); if (f) { game.format = f; migrated = true; } }
      if (game.checks && Array.isArray(game.checks.Planned)) { const n = game.checks.Planned.length; game.checks.Planned = game.checks.Planned.filter((x) => !OLD_PLANNED.includes(x.t)); if (game.checks.Planned.length !== n) migrated = true; }
      const had = !!(game.history && game.history.length && game.checks);
      initGame(game); if (!had) migrated = true;     // adds the stage history and this stage's checklist to older cards
      return game;
    }) };
    if (state.templates && Array.isArray(state.templates.Planned) && state.templates.Planned.some((t) => OLD_PLANNED.includes(t))) { state.templates.Planned = state.templates.Planned.filter((t) => !OLD_PLANNED.includes(t)); migrated = true; }
    loaded = true; setStatus('saved');
    if (migrated) save(true);
  } catch (e) { setStatus('error', 'Could not load your board: ' + e.message); toast('Could not load your board. Changes will NOT be saved until the app is restarted.'); }
  renderBoard();
  try { if (loaded && state.games.length === 0 && !localStorage.getItem('chl_wiz_done')) openWizard(); } catch (e) {}
  api('/api/info').then((i) => { $('verLine').textContent = 'Critical Hit Studio v' + i.version + '.'; }).catch(() => {});
  renderChangelog();
  initCloudSync();
  initUpdater();
})();

// ------------------------------------------------------------------ GitHub Releases Updater
function initUpdater() {
  let latestInfo = null;
  const setMsg = (t, isErr) => { const el = $('updMsg'); if (!el) return; el.textContent = t || ''; el.className = 'small ' + (isErr ? 'bad' : 'muted'); };

  async function checkUpdates(manual) {
    if (manual) setMsg('Checking GitHub Releases…');
    try {
      const info = await api('/api/update/check');
      latestInfo = info;
      const pill = $('updatePill');
      if (info.hasUpdate) {
        pill.textContent = `Update v${info.latest}`;
        pill.classList.remove('hidden');
        $('updVerTitle').textContent = `Critical Hit Studio v${info.latest} is available!`;
        $('updRelLink').href = info.releaseUrl;
        $('updNotes').textContent = info.notes || 'Includes the latest improvements and fixes.';
        const apk = $('updApkLink');
        if (info.apkAsset && info.apkAsset.url) { apk.href = info.apkAsset.url; apk.classList.remove('hidden'); }
        else apk.classList.add('hidden');
        $('updInstallBtn').disabled = !info.winAsset;
        $('updInstallBtn').textContent = window.chlDesktop && window.chlDesktop.installUpdate ? 'DOWNLOAD & INSTALL UPDATE' : 'DOWNLOAD INSTALLER ↗';
        $('updBox').classList.remove('hidden');
        setMsg('');
      } else {
        pill.classList.add('hidden');
        $('updBox').classList.add('hidden');
        if (manual) setMsg(`You're up to date (v${info.current}).`);
      }
    } catch (e) {
      if (manual) setMsg('Could not check for updates: ' + e.message, true);
    }
  }

  $('updatePill').onclick = () => openSettings('changelog');
  $('updCheckBtn').onclick = () => checkUpdates(true);
  $('updInstallBtn').onclick = async () => {
    if (!latestInfo || !latestInfo.winAsset) return;
    if (!(window.chlDesktop && window.chlDesktop.installUpdate)) {
      window.open(latestInfo.winAsset.url, '_blank', 'noopener');
      return;
    }
    const btn = $('updInstallBtn');
    btn.disabled = true; btn.textContent = 'DOWNLOADING… 0%';
    $('updProgWrap').classList.remove('hidden');
    $('updProgFill').style.width = '0%';
    setMsg('Downloading installer from GitHub Releases…');
    window.chlDesktop.onUpdateProgress((p) => {
      const pct = (p && p.pct) || 0;
      $('updProgFill').style.width = pct + '%';
      btn.textContent = `DOWNLOADING… ${pct}%`;
    });
    const res = await window.chlDesktop.installUpdate(latestInfo.winAsset);
    if (!res || !res.ok) {
      btn.disabled = false; btn.textContent = 'DOWNLOAD & INSTALL UPDATE';
      $('updProgWrap').classList.add('hidden');
      setMsg('Update failed: ' + ((res && res.error) || 'Unknown error'), true);
    } else {
      btn.textContent = 'LAUNCHING INSTALLER…';
      setMsg('Installer launched — Critical Hit Studio will close so the update can apply.');
    }
  };

  setTimeout(() => checkUpdates(false), 3000);
}

function renderChangelog() {
  const box = $('changelogBox');
  if (!box || !Array.isArray(window.CHL_CHANGELOG)) return;
  box.innerHTML = window.CHL_CHANGELOG.map((rel) =>
    `<div class="cl-entry">
      <div class="cl-head"><span class="cl-ver">v${esc(rel.version)}</span><span class="cl-title">${esc(rel.title)}</span></div>
      <ul class="cl-list">${(rel.items || []).map((it) => `<li>${esc(it)}</li>`).join('')}</ul>
    </div>`
  ).join('');
}

// ------------------------------------------------------------------ Cloud Sync (Firebase)
function initCloudSync() {
  if (!window.CHL_CLOUD) return;
  const setCloudMsg = (t, isErr) => { const el = $('cloudMsg'); if (!el) return; el.textContent = t || ''; el.className = 'small ' + (isErr ? 'bad' : 'muted'); };
  let syncedUid = null;

  function applyMerged(remoteDoc, fromLive) {
    if (!remoteDoc || !loaded) return;
    const merged = CHL_CLOUD.mergeStates(state, remoteDoc);
    merged.games = (merged.games || []).map((g) => initGame(Object.assign({ stage: 'Backlogged', developers: [], genres: [], platforms: [], publishers: [], hype: 0, hoursPlayed: 0 }, g)));
    merged.journal = (merged.journal || []).map(PL.normJournal);
    state = merged;
    skipCloudPush = true;
    save(true);
    renderBoard();
    if (fromLive) toast('Synced update from cloud', null, 2500);
  }

  function makeThumb(url) {
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        try {
          const w = 110, h = Math.max(70, Math.min(165, Math.round((img.naturalHeight / (img.naturalWidth || 1)) * w)));
          const c = document.createElement('canvas'); c.width = w; c.height = h;
          c.getContext('2d').drawImage(img, 0, 0, w, h);
          resolve(c.toDataURL('image/jpeg', 0.68));
        } catch (e) { resolve(''); }
      };
      img.onerror = () => resolve('');
      img.src = url;
    });
  }
  async function ensureMobileThumbs() {
    let added = 0, ready = 0, withCover = 0;
    let totalBytes = JSON.stringify(state).length;
    for (const g of state.games) {
      if (g.cover || g.coverRemote || g.coverId || g.coverThumb) withCover++;
      if (g.coverRemote || g.coverId || g.coverThumb) { ready++; continue; }
      if (!g.cover || !g.cover.startsWith('/media/')) continue;
      if (totalBytes > 750000) continue; // keep safely under Firestore 1MB doc limit
      const thumb = await makeThumb(g.cover);
      if (thumb && thumb.length < 30000) {
        g.coverThumb = thumb;
        g.updatedAt = Date.now();
        totalBytes += thumb.length;
        added++; ready++;
      }
    }
    if (added) { skipCloudPush = true; save(true); }
    return { added, ready, withCover };
  }

  async function syncNow(showToast) {
    if (!CHL_CLOUD.getUser()) return;
    setCloudMsg('Syncing…');
    try {
      const rem = await CHL_CLOUD.pullOnce();
      if (rem) applyMerged(rem, false);
      const t = await ensureMobileThumbs();
      await CHL_CLOUD.pushState(state);
      setCloudMsg(`Synced at ${new Date().toLocaleTimeString()} · ${t.ready}/${t.withCover} posters ready for mobile`);
      if (showToast) toast(`Cloud sync complete (${t.ready}/${t.withCover} posters)`);
    } catch (e) { setCloudMsg('Sync failed: ' + e.message, true); }
  }

  CHL_CLOUD.init({
    onAuth: async (user) => {
      $('cloudSignedOut').classList.toggle('hidden', !!user);
      $('cloudSignedIn').classList.toggle('hidden', !user);
      if (user) {
        $('cloudUserEmail').textContent = user.email || 'Signed in';
        if (syncedUid !== user.uid) { syncedUid = user.uid; await syncNow(false); }
      } else {
        syncedUid = null;
        setCloudMsg('');
      }
    },
    onRemoteState: (remoteDoc) => applyMerged(remoteDoc, true),
    onStatus: (kind, msg) => { if (kind === 'error') setCloudMsg(msg, true); }
  });

  $('cloudSignIn').onclick = async () => {
    setCloudMsg('Signing in…');
    try { await CHL_CLOUD.signIn($('cloudEmail').value, $('cloudPass').value); $('cloudPass').value = ''; }
    catch (e) { setCloudMsg(e.message, true); }
  };
  $('cloudSignUp').onclick = async () => {
    setCloudMsg('Creating account…');
    try { await CHL_CLOUD.signUp($('cloudEmail').value, $('cloudPass').value); $('cloudPass').value = ''; toast('Account created & syncing!'); }
    catch (e) { setCloudMsg(e.message, true); }
  };
  $('cloudReset').onclick = async () => {
    const email = $('cloudEmail').value.trim();
    if (!email) { setCloudMsg('Enter your email above first.', true); return; }
    try { await CHL_CLOUD.resetPassword(email); setCloudMsg('Password reset email sent to ' + email + '.'); }
    catch (e) { setCloudMsg(e.message, true); }
  };
  $('cloudSyncNow').onclick = () => syncNow(true);
  $('cloudSignOut').onclick = async () => {
    await CHL_CLOUD.signOut();
    toast('Signed out of Cloud Sync (local data kept)');
  };
}

// ------------------------------------------------------------------ Standalone THUMBNAIL Page
function allThumbEntries() {
  const entries = [];
  (state.games || []).forEach((g) => {
    const p = planOf(g);
    const fmts = PL.gameFormats(g).map((fid) => (formatById(fid) || {}).short || fid.toUpperCase());
    const fmtTag = fmts.length ? fmts.join(' / ') : '';
    const baseName = (g.name || 'Untitled') + (g.part > 0 ? ' PT ' + g.part : '');
    const label = fmtTag ? `${fmtTag} - ${baseName}` : baseName;
    p.thumbs.forEach((src, i) => {
      const ok = safeUrl(src);
      if (!ok) return;
      entries.push({
        key: `g:${g.id}:${i}`,
        kind: 'game',
        game: g,
        slotIdx: i,
        src: ok,
        stage: g.stage || 'Backlogged',
        label,
        isWinner: p.chosenThumb === i,
        importedAt: Number(p.thumbDates && p.thumbDates[i]) || Number(g.updatedAt || g.stageChangedAt || g.createdAt || 0)
      });
    });
  });
  (Array.isArray(state.standaloneThumbs) ? state.standaloneThumbs : []).forEach((s) => {
    const ok = safeUrl(s && s.path);
    if (!ok) return;
    entries.push({
      key: `s:${s.id}`,
      kind: 'standalone',
      standalone: s,
      src: ok,
      stage: 'Standalone',
      label: s.name || 'Standalone Thumbnail',
      isWinner: false,
      importedAt: Number(s.importedAt) || 0
    });
  });
  return entries;
}

function tcBadgeTextOf() {
  if (tcState.durType === 'long') return { text: '48:15', live: false };
  if (tcState.durType === 'live') return { text: 'LIVE', live: true };
  if (tcState.durType === 'custom') return { text: (tcState.durCustom || 'PREMIERE').trim().slice(0, 15), live: false };
  return { text: '14:25', live: false };
}

function tcImgBoxHtml(src, allowHover) {
  const b = tcBadgeTextOf();
  const fCls = (tcState.ovGray ? ' f-gray' : '') + (tcState.ovBlur ? ' f-blur' : '');
  return `<div class="tc-imgbox${fCls}">
    <img src="${esc(src)}" alt="Thumbnail preview">
    ${tcState.ovSafe ? '<div class="tc-safe"></div>' : ''}
    ${(allowHover && tcState.ovHover) ? '<div class="tc-hover-acts"><span class="tc-hover-ic" title="Watch Later">🕒</span><span class="tc-hover-ic" title="Add to queue">☰</span></div>' : ''}
    ${tcState.ovBadge ? `<span class="tc-badge${b.live ? ' live' : ''}">${esc(b.text)}</span>` : ''}
    ${tcState.ovProg ? '<div class="tc-prog"></div>' : ''}
  </div>`;
}

function renderThumbnailStage(sel) {
  const stage = $('tcPageStage');
  if (!stage || !sel) return;
  stage.classList.toggle('yt-light', tcState.ytMode === 'light' && tcState.view !== 'tv');
  const title = (tcState.titleText || '').trim() || (sel.game ? sel.game.name : sel.label) || 'Untitled Video';
  const ch = appSettings.youtubeChannel;
  const chName = (ch && (ch.title || ch.handle)) || 'Your Channel';
  const avHtml = (ch && ch.avatar && safeUrl(ch.avatar))
    ? `<img src="${esc(ch.avatar)}" alt="">`
    : esc(chName.replace(/^@/, '').charAt(0).toUpperCase() || 'C');

  if (tcState.view === 'canvas') {
    stage.innerHTML = `<div class="tc-canvas-wrap">${tcImgBoxHtml(sel.src, true)}</div>`;
  } else if (tcState.view === 'ab') {
    const versions = [];
    if (sel.game) {
      const p = planOf(sel.game);
      p.thumbs.forEach((src, i) => {
        if (safeUrl(src)) versions.push({ slotIdx: i, src: safeUrl(src), label: `VERSION ${i + 1}`, isWinner: p.chosenThumb === i });
      });
    } else {
      versions.push({ slotIdx: -1, src: sel.src, label: 'SELECTED', isWinner: false });
    }
    const ghostCard = `<div class="tc-ab-card tc-ab-ghost"><div class="yt-card"><div class="tc-ab-ghost-box"></div><div class="yt-card-meta"><div class="yt-card-av" style="background:#3f3f46"></div><div class="yt-card-txt" style="flex:1"><div class="tc-ghost-line" style="width:88%"></div><div class="tc-ghost-line" style="width:55%"></div></div></div></div></div>`;
    const cards = versions.map((v) => `<div class="tc-ab-card">
      <div class="tc-ab-tag"><span>${v.label}${v.isWinner ? ' ★ WINNER' : ''}</span>${sel.game ? `<button type="button" class="link small" data-tc-abwin="${v.slotIdx}">${v.isWinner ? 'Winner' : 'Pick winner'}</button>` : ''}</div>
      <div class="yt-card">
        ${tcImgBoxHtml(v.src, true)}
        <div class="yt-card-meta">
          <div class="yt-card-av">${avHtml}</div>
          <div class="yt-card-txt">
            <div class="yt-card-t">${esc(title)}</div>
            <div class="yt-card-s">${esc(chName)} · 45K views · 3 hours ago</div>
          </div>
        </div>
      </div>
    </div>`);
    const fillers = Math.max(1, 3 - (cards.length % 3 || 3));
    stage.innerHTML = `<div class="tc-ab-grid">${cards.join('')}${ghostCard.repeat(fillers)}</div>`;
    stage.querySelectorAll('[data-tc-abwin]').forEach((b) => {
      b.onclick = () => {
        if (!sel.game) return;
        const p = planOf(sel.game);
        const idx = +b.dataset.tcAbwin;
        p.chosenThumb = p.chosenThumb === idx ? -1 : idx;
        sel.game.updatedAt = Date.now();
        save(true);
        renderThumbnailPage();
      };
    });
  } else if (tcState.view === 'home') {
    stage.innerHTML = `<div class="yt-card">
      ${tcImgBoxHtml(sel.src, true)}
      <div class="yt-card-meta">
        <div class="yt-card-av">${avHtml}</div>
        <div class="yt-card-txt">
          <div class="yt-card-t">${esc(title)}</div>
          <div class="yt-card-s">${esc(chName)} · 45K views · 3 hours ago</div>
        </div>
      </div>
    </div>`;
  } else if (tcState.view === 'sidebar') {
    const ghost = `<div class="tc-sb-item tc-sb-ghost"><div class="tc-sb-thumb"></div><div style="flex:1"><div class="tc-ghost-line" style="width:92%"></div><div class="tc-ghost-line" style="width:65%"></div><div class="tc-ghost-line" style="width:45%"></div></div></div>`;
    stage.innerHTML = `<div class="tc-sidebar-wrap">
      <div class="yt-card-lbl">Up Next (Desktop Sidebar · 168px)</div>
      <div class="tc-sb-item hi">
        <div class="tc-sb-thumb">${tcImgBoxHtml(sel.src, true)}</div>
        <div class="yt-card-txt">
          <div class="yt-card-t">${esc(title)}</div>
          <div class="yt-card-s">${esc(chName)}</div>
          <div class="yt-card-s">45K views · 3 hours ago</div>
        </div>
      </div>
      ${ghost}${ghost}
    </div>`;
  } else if (tcState.view === 'mobile') {
    stage.innerHTML = `<div class="tc-phone">
      <div class="tc-phone-top"><div><span class="tc-phone-yt">▶</span>YouTube</div><span style="opacity:.6">🔍</span></div>
      ${tcImgBoxHtml(sel.src, false)}
      <div class="tc-phone-meta">
        <div class="yt-card-av">${avHtml}</div>
        <div class="yt-card-txt">
          <div class="yt-card-t">${esc(title)}</div>
          <div class="yt-card-s">${esc(chName)} · 45K views · 3 hours ago</div>
        </div>
      </div>
      <div class="tc-phone-ghost"><div class="ph-box"></div><div class="tc-ghost-line" style="width:80%"></div></div>
    </div>`;
  } else if (tcState.view === 'tv') {
    stage.innerHTML = `<div style="width:100%;max-width:540px">
      <div class="tc-tv">
        ${tcImgBoxHtml(sel.src, false)}
        <div class="tc-tv-meta">
          <div class="yt-card-av">${avHtml}</div>
          <div class="yt-card-txt">
            <div class="yt-card-t" style="font-size:16px">${esc(title)}</div>
            <div class="yt-card-s">${esc(chName)} · 45K views · 3 hours ago</div>
          </div>
        </div>
      </div>
      <div class="tc-tv-stand"></div>
    </div>`;
  }
}

function renderThumbnailPage() {
  const root = $('thumbView');
  if (!root) return;
  const entries = allThumbEntries();
  const pkgTab = tcState.pkgTab || 'thumb';

  // Resolve selected video/game AND selected thumbnail entry, keeping them in sync across tabs
  let sel = entries.find((e) => e.key === tcState.selectedKey) || null;
  let activeGame = tcState.selectedGameId ? findGame(tcState.selectedGameId) : (sel && sel.game ? sel.game : null);
  if (!activeGame && !sel) {
    if (entries.length) {
      sel = entries[0];
      tcState.selectedKey = sel.key;
      if (sel.game) { activeGame = sel.game; tcState.selectedGameId = activeGame.id; }
    } else if (state.games.length) {
      activeGame = state.games.find((g) => !ARCHIVED.includes(g.stage)) || state.games[0];
      tcState.selectedGameId = activeGame.id;
    }
  }
  if (activeGame && (!sel || (sel.game && sel.game.id !== activeGame.id))) {
    const gameThumb = entries.find((e) => e.game && e.game.id === activeGame.id);
    sel = gameThumb || null;
    tcState.selectedKey = sel ? sel.key : '';
  }
  if (activeGame && !tcState.titleText) {
    const p = planOf(activeGame);
    tcState.titleText = (p.chosen >= 0 && p.titles[p.chosen]) || p.titles.find(Boolean) || activeGame.name || '';
  } else if (sel && !activeGame && !tcState.titleText) {
    tcState.titleText = sel.label || '';
  }

  // Unified left sidebar: all videos on your board (grouped by stage, filterable) + standalone thumbnails
  const lq = (tcState.libQuery || '').trim().toLowerCase();
  const stagePriority = ['Editing', 'Reviewing', 'Scheduled', 'Writing', 'Recording', 'Planned', 'Backlogged', 'Published', 'Shelved', 'Cancelled'];
  const stageOrder = stagePriority.filter((id) => STAGES.some((s) => s.id === id));
  const standaloneItems = entries.filter((e) => e.kind === 'standalone' && (!lq || e.label.toLowerCase().includes(lq)));
  const boardGames = state.games.filter((g) => !lq || g.name.toLowerCase().includes(lq) || (g.stage || '').toLowerCase().includes(lq) || (g.part ? ('part ' + g.part).includes(lq) : false));

  let libBodyHtml = '';
  const pendingIconGames = [];
  stageOrder.forEach((stName) => {
    const grp = boardGames.filter((g) => g.stage === stName);
    if (!grp.length) return;
    const stObj = STAGES.find((s) => s.id === stName);
    const col = stObj ? stObj.color : '#8b93a7';
    const isCollapsed = !lq && tcState.collapsedStages && tcState.collapsedStages.has(stName);
    libBodyHtml += `<button type="button" class="th-group-lbl${isCollapsed ? ' collapsed' : ''}" data-pkg-grp="${esc(stName)}" aria-expanded="${!isCollapsed}"><span class="th-group-dot" style="background:${col}"></span><span>${esc(stName)} (${grp.length})</span><span class="th-group-chev">▾</span></button>`;
    if (isCollapsed) return;
    libBodyHtml += `<div class="th-lib-list">` + grp.map((g) => {
      const p = planOf(g);
      const thumbUrl = p.thumbs.find((u) => !!safeUrl(u));
      const tCount = p.thumbs.filter((u) => !!safeUrl(u)).length;
      const hasDesc = !!(g.ytDesc && (g.ytDesc.intro || g.ytDesc.extraMusic || g.ytDesc.extraTags));
      const isOn = activeGame && activeGame.id === g.id;
      const lbl = g.name + (g.part > 0 ? ` · P${g.part}` : '');
      let covCls = 'pkg-lib-cover';
      let covSrc = '';
      if (thumbUrl) {
        covSrc = thumbUrl;
      } else if (g.icon && safeUrl(g.icon)) {
        covCls += ' is-icon'; covSrc = g.icon;
      } else if (g.logo && safeUrl(g.logo)) {
        covCls += ' is-logo'; covSrc = g.logo;
        if (appSettings.sgdbHasKey && !g._iconChecked) pendingIconGames.push(g);
      } else {
        covCls += ' is-icon';
        if (appSettings.sgdbHasKey && !g._iconChecked) pendingIconGames.push(g);
        else if (g.banner && safeUrl(g.banner)) { covCls = 'pkg-lib-cover'; covSrc = g.banner; }
      }
      return `<button type="button" class="th-lib-item${isOn ? ' on' : ''}" data-pkg-game="${esc(g.id)}">
        <div class="${covCls}" data-pkg-ico="${esc(g.id)}">${safeUrl(covSrc) ? `<img src="${esc(safeUrl(covSrc))}" alt="" loading="lazy">` : esc((g.name || '?')[0].toUpperCase())}</div>
        <div class="th-lib-meta">
          <div class="th-lib-title" title="${esc(lbl)}">${esc(lbl)}</div>
          <div class="th-lib-sub"><span class="pkg-dot${tCount ? ' ok' : ''}">${tCount} thumb${tCount === 1 ? '' : 's'}</span><span class="pkg-dot${hasDesc ? ' ok' : ''}" style="margin-left:4px">${hasDesc ? 'desc ✓' : 'desc'}</span></div>
        </div>
      </button>`;
    }).join('') + '</div>';
  });
  if (standaloneItems.length) {
    const isCollapsed = !lq && tcState.collapsedStages && tcState.collapsedStages.has('__standalone__');
    libBodyHtml += `<button type="button" class="th-group-lbl${isCollapsed ? ' collapsed' : ''}" data-pkg-grp="__standalone__" aria-expanded="${!isCollapsed}"><span class="th-group-dot" style="background:#8b93a7"></span><span>Standalone Thumbs (${standaloneItems.length})</span><span class="th-group-chev">▾</span></button>`;
    if (!isCollapsed) {
      libBodyHtml += `<div class="th-lib-list">` + standaloneItems.map((e) => {
        const isOn = !activeGame && sel && sel.key === e.key;
        return `<button type="button" class="th-lib-item${isOn ? ' on' : ''}" data-th-pick="${esc(e.key)}">
          <div class="th-lib-thumb"><img src="${esc(e.src)}" alt="" loading="lazy"></div>
          <div class="th-lib-meta">
            <div class="th-lib-title" title="${esc(e.label)}">${esc(e.label)}</div>
            <div class="th-lib-sub">Standalone</div>
          </div>
        </button>`;
      }).join('') + '</div>';
    }
  }
  if (!libBodyHtml) {
    libBodyHtml = '<div class="muted small" style="padding:14px 4px;text-align:center">No matching videos yet. Add a game to your board or click <b>+ Import</b> above.</div>';
  }

  const activeTitle = activeGame ? (activeGame.name + (activeGame.part > 0 ? ` · Part ${activeGame.part}` : '')) : (sel ? sel.label : 'No video selected');
  const subTabsHtml = `<div class="pkg-tabs" role="tablist" aria-label="Packaging tools">
    <button type="button" class="pkg-tab${pkgTab === 'thumb' ? ' on' : ''}" data-pkg-tab="thumb" role="tab">🖼 THUMBNAILS</button>
    <button type="button" class="pkg-tab${pkgTab === 'desc' ? ' on' : ''}" data-pkg-tab="desc" role="tab">📝 DESCRIPTION</button>
    <button type="button" class="pkg-tab${pkgTab === 'templates' ? ' on' : ''}" data-pkg-tab="templates" role="tab">📋 TEMPLATES</button>
    <span class="pkg-tab-sub">${pkgTab === 'templates' ? 'Reusable credits, SFX & hashtags' : esc(activeTitle)}</span>
  </div>`;

  let workBodyHtml = '';
  if (pkgTab === 'templates') {
    workBodyHtml = `<div class="pkg-panel">
      <div class="th-work-head" style="margin-bottom:12px">
        <div class="th-work-title">YouTube Description Templates</div>
        <span class="muted small">Reusable latter-half credits, SFX &amp; base hashtags</span>
      </div>
      <div id="pkgTplHost" class="ytd-studio"></div>
    </div>`;
  } else if (pkgTab === 'desc') {
    if (!activeGame) {
      workBodyHtml = `<div class="th-empty-page">
        <h3 style="margin:0;font-family:'Orbitron',sans-serif">YOUTUBE DESCRIPTION</h3>
        <p>Select any video from the left sidebar to write its intro, attach video-specific music or links, preview YouTube formatting, and copy the finished description.</p>
      </div>`;
    } else {
      workBodyHtml = `<div class="pkg-panel">
        <div class="th-work-head" style="margin-bottom:12px">
          <div class="th-work-title">${esc(activeTitle)}</div>
          <div class="row" style="margin:0;gap:6px">
            <button type="button" class="btn" id="pkgSwitchThumbBtn">🖼 Check Thumbnails</button>
            <button type="button" class="btn" id="tcOpenGameBtn">Open Game Card</button>
          </div>
        </div>
        <div id="pkgDescHost"></div>
      </div>`;
    }
  } else if (!sel) {
    workBodyHtml = `<div class="th-empty-page">
      <h3 style="margin:0;font-family:'Orbitron',sans-serif">${activeGame ? esc(activeTitle) : 'THUMBNAIL CHECKER'}</h3>
      <p>${activeGame ? 'No thumbnails uploaded for this video yet. Upload up to 3 versions to test safe margins, A/B compare, and YouTube Mobile / Desktop / TV previews.' : 'Select a video on the left or import a standalone thumbnail to test safe margins, duration badges, and YouTube previews.'}</p>
      <div class="row" style="justify-content:center">
        ${activeGame ? '<button type="button" class="btn primary" id="pkgAttachThumbBtn">+ UPLOAD THUMBNAIL</button><button type="button" class="btn" data-pkg-tab="desc">📝 Edit Description</button>' : '<button type="button" class="btn primary" data-th-import="1">+ IMPORT THUMBNAIL</button>'}
      </div>
    </div>`;
  } else {
    const g = sel.game || null;
    const p = g ? planOf(g) : null;
    const verTabs = g ? [0, 1, 2].map((i) => {
      const has = !!safeUrl(p.thumbs[i]);
      return `<button type="button" class="btn${i === sel.slotIdx ? ' primary' : ''}" data-th-pick="g:${esc(g.id)}:${i}" ${has ? '' : 'disabled'}>V${i + 1}${p.chosenThumb === i ? ' ★' : ''}</button>`;
    }).join('') : '';
    const titleChips = g ? p.titles.map((t, i) => ({ t: t.trim(), i })).filter((x) => x.t).map((x) =>
      `<button type="button" class="tc-tchip" data-tc-t="${esc(x.t)}" title="${esc(x.t)}">T${x.i + 1}: ${esc(x.t)}</button>`
    ).join('') : '';

    workBodyHtml = `
      <div class="th-work-head">
        <div class="row" style="gap:10px;align-items:center">
          <div class="th-work-title">${esc(sel.label)}${g ? ` · V${sel.slotIdx + 1}` : ''}</div>
          ${verTabs ? `<div class="row">${verTabs}</div>` : ''}
        </div>
        <div class="row">
          ${g ? `<button type="button" class="btn" id="pkgAttachThumbBtn" title="Upload another thumbnail version for this video">+ Upload</button><button type="button" class="btn" id="tcExportAbBtn" title="Download a single PNG comparing your thumbnail versions for Discord polls">Export A/B PNG</button><button type="button" class="btn primary" id="tcWinBtn">${sel.isWinner ? '★ WINNER' : 'SET AS WINNER'}</button><button type="button" class="btn" id="tcOpenGameBtn">Open Game</button>` : `<button type="button" class="btn danger" id="tcDelStandalone">Remove</button>`}
        </div>
      </div>
      <div class="tc-layout">
        <div class="tc-side">
          <label>Test title
            <input id="tcPageTitle" class="field" type="text" value="${esc(tcState.titleText)}" placeholder="Enter video title…">
          </label>
          ${titleChips ? `<div id="tcPageTitleChips" class="tc-title-chips">${titleChips}</div>` : ''}
          <label>Duration badge
            <select id="tcPageDurType" class="field">
              <option value="standard" ${tcState.durType === 'standard' ? 'selected' : ''}>Standard (14:25)</option>
              <option value="long" ${tcState.durType === 'long' ? 'selected' : ''}>Long-form / Supercut (48:15)</option>
              <option value="live" ${tcState.durType === 'live' ? 'selected' : ''}>LIVE badge</option>
              <option value="custom" ${tcState.durType === 'custom' ? 'selected' : ''}>Custom text…</option>
            </select>
          </label>
          <input id="tcPageDurCustom" class="field${tcState.durType === 'custom' ? '' : ' hidden'}" type="text" maxlength="15" value="${esc(tcState.durCustom)}" placeholder="Custom badge text (max 15)">
          <div class="tc-checks">
            <div class="yt-card-lbl">YouTube Theme</div>
            <div class="seg" role="group" aria-label="YouTube appearance">
              <button type="button" class="${tcState.ytMode !== 'light' ? 'on' : ''}" data-tc-ytmode="dark">DARK MODE</button>
              <button type="button" class="${tcState.ytMode === 'light' ? 'on' : ''}" data-tc-ytmode="light">LIGHT MODE</button>
            </div>
          </div>
          <div class="tc-checks">
            <div class="yt-card-lbl">Active Overlays &amp; Checks</div>
            <label class="inline-check"><input type="checkbox" id="tcPageOvSafe" ${tcState.ovSafe ? 'checked' : ''}> 10% text safe margins</label>
            <label class="inline-check"><input type="checkbox" id="tcPageOvBadge" ${tcState.ovBadge ? 'checked' : ''}> Duration badge (bottom-right)</label>
            <label class="inline-check"><input type="checkbox" id="tcPageOvHover" ${tcState.ovHover ? 'checked' : ''}> Desktop hover icons (top-right)</label>
            <label class="inline-check"><input type="checkbox" id="tcPageOvProg" ${tcState.ovProg ? 'checked' : ''}> Watched progress bar (bottom)</label>
            <label class="inline-check"><input type="checkbox" id="tcPageOvGray" ${tcState.ovGray ? 'checked' : ''}> Grayscale contrast check</label>
            <label class="inline-check"><input type="checkbox" id="tcPageOvBlur" ${tcState.ovBlur ? 'checked' : ''}> Squint / blur readability test</label>
          </div>
        </div>
        <div class="tc-main">
          <div class="tc-vtabs" role="tablist">
            <button type="button" class="tc-vtab${tcState.view === 'canvas' ? ' on' : ''}" data-tc-view="canvas">Safe Area</button>
            <button type="button" class="tc-vtab${tcState.view === 'ab' ? ' on' : ''}" data-tc-view="ab">A/B Feed Compare</button>
            <button type="button" class="tc-vtab${tcState.view === 'home' ? ' on' : ''}" data-tc-view="home">Desktop Home</button>
            <button type="button" class="tc-vtab${tcState.view === 'sidebar' ? ' on' : ''}" data-tc-view="sidebar">Desktop Sidebar</button>
            <button type="button" class="tc-vtab${tcState.view === 'mobile' ? ' on' : ''}" data-tc-view="mobile">Mobile Feed</button>
            <button type="button" class="tc-vtab${tcState.view === 'tv' ? ' on' : ''}" data-tc-view="tv">TV Preview</button>
          </div>
          <div id="tcPageStage" class="tc-stage"></div>
        </div>
      </div>`;
  }

  root.innerHTML = `<div class="th-page">
    <aside class="th-lib">
      <div class="th-lib-head">
        <h3>Videos (${state.games.length})</h3>
        <button type="button" class="btn" data-th-import="1" title="Import a standalone thumbnail">+ Import</button>
      </div>
      <input type="search" id="pkgLibFilter" class="pkg-filter" value="${esc(tcState.libQuery || '')}" placeholder="Filter videos…">
      ${libBodyHtml}
    </aside>
    <section class="th-work">${subTabsHtml}${workBodyHtml}</section>
  </div>`;

  if (pkgTab === 'thumb' && sel) renderThumbnailStage(sel);
  if (pkgTab === 'desc' && activeGame) renderGameYtDesc(activeGame, $('pkgDescHost'));
  if (pkgTab === 'templates') renderYtTplStudio($('pkgTplHost'));

  // Wire interactions (in-place sidebar filter — zero DOM wipe while typing!)
  if ($('pkgLibFilter')) {
    $('pkgLibFilter').oninput = (e) => {
      tcState.libQuery = e.target.value;
      const q = (tcState.libQuery || '').trim().toLowerCase();
      root.querySelectorAll('.pkg-grp').forEach((grp) => {
        let vis = 0;
        grp.querySelectorAll('.pkg-game-btn').forEach((btn) => {
          const hit = !q || (btn.textContent || '').toLowerCase().includes(q);
          btn.style.display = hit ? '' : 'none';
          if (hit) vis++;
        });
        grp.style.display = vis ? '' : 'none';
      });
    };
  }
  root.querySelectorAll('[data-pkg-grp]').forEach((b) => {
    b.onclick = () => {
      const st = b.dataset.pkgGrp;
      if (tcState.collapsedStages.has(st)) tcState.collapsedStages.delete(st);
      else tcState.collapsedStages.add(st);
      try { localStorage.setItem('chl_pkg_collapsed', JSON.stringify([...tcState.collapsedStages])); } catch (err) {}
      renderThumbnailPage();
    };
  });
  // Lazily hydrate SteamGridDB square icons for thumbnail-less games in the visible sidebar
  if (pendingIconGames.length) {
    pendingIconGames.slice(0, 8).forEach((g) => {
      g._iconChecked = true;
      api(`/api/sgdb/icon?name=${encodeURIComponent(g.name || '')}${g.sgdbId ? '&sgdbId=' + encodeURIComponent(g.sgdbId) : ''}`)
        .then((r) => {
          if (r && r.url && safeUrl(r.url)) {
            g.icon = r.url;
            save(false);
            const box = root.querySelector(`[data-pkg-ico="${CSS.escape(g.id)}"]`);
            if (box) { box.className = 'pkg-lib-cover is-icon'; box.innerHTML = `<img src="${esc(safeUrl(r.url))}" alt="" loading="lazy">`; }
          }
        }).catch(() => {});
    });
  }
  root.querySelectorAll('[data-pkg-tab]').forEach((b) => {
    b.onclick = () => { tcState.pkgTab = b.dataset.pkgTab; renderThumbnailPage(); };
  });
  root.querySelectorAll('[data-pkg-game]').forEach((b) => {
    b.onclick = () => {
      const g = findGame(b.dataset.pkgGame); if (!g) return;
      tcState.selectedGameId = g.id;
      const p = planOf(g);
      tcState.titleText = (p.chosen >= 0 && p.titles[p.chosen]) || p.titles.find(Boolean) || g.name || '';
      const idx = p.thumbs.findIndex((u) => !!safeUrl(u));
      tcState.selectedKey = idx >= 0 ? `g:${g.id}:${idx}` : '';
      if (tcState.pkgTab === 'templates') tcState.pkgTab = 'desc';
      renderThumbnailPage();
    };
  });
  root.querySelectorAll('[data-th-import]').forEach((b) => {
    b.onclick = () => { thumbPickSlot = -99; $('plThumbFile').value = ''; $('plThumbFile').click(); };
  });
  if ($('pkgAttachThumbBtn')) {
    $('pkgAttachThumbBtn').onclick = () => { thumbPickSlot = -98; $('plThumbFile').value = ''; $('plThumbFile').click(); };
  }
  if ($('pkgSwitchThumbBtn')) {
    $('pkgSwitchThumbBtn').onclick = () => { tcState.pkgTab = 'thumb'; renderThumbnailPage(); };
  }
  root.querySelectorAll('[data-th-pick]').forEach((b) => {
    b.onclick = () => {
      if (b.disabled) return;
      tcState.selectedKey = b.dataset.thPick;
      const next = allThumbEntries().find((e) => e.key === tcState.selectedKey);
      if (next && next.game) {
        tcState.selectedGameId = next.game.id;
        const p = planOf(next.game);
        tcState.titleText = (p.chosen >= 0 && p.titles[p.chosen]) || p.titles.find(Boolean) || next.game.name || '';
      } else if (next) {
        tcState.selectedGameId = '';
        tcState.titleText = next.label || '';
      }
      tcState.pkgTab = 'thumb';
      renderThumbnailPage();
    };
  });
  root.querySelectorAll('[data-tc-view]').forEach((b) => {
    b.onclick = () => {
      tcState.view = b.dataset.tcView;
      root.querySelectorAll('[data-tc-view]').forEach((x) => x.classList.toggle('on', x === b));
      renderThumbnailStage(sel);
    };
  });
  if ($('tcPageTitle')) $('tcPageTitle').oninput = (e) => { tcState.titleText = e.target.value; renderThumbnailStage(sel); };
  if ($('tcPageTitleChips')) $('tcPageTitleChips').onclick = (e) => {
    const b = e.target.closest('[data-tc-t]'); if (!b) return;
    tcState.titleText = b.dataset.tcT; $('tcPageTitle').value = tcState.titleText; renderThumbnailStage(sel);
  };
  if ($('tcPageDurType')) $('tcPageDurType').onchange = (e) => {
    tcState.durType = e.target.value;
    $('tcPageDurCustom').classList.toggle('hidden', tcState.durType !== 'custom');
    renderThumbnailStage(sel);
  };
  if ($('tcPageDurCustom')) $('tcPageDurCustom').oninput = (e) => { tcState.durCustom = e.target.value; renderThumbnailStage(sel); };
  if ($('tcPageOvSafe')) $('tcPageOvSafe').onchange = (e) => { tcState.ovSafe = e.target.checked; renderThumbnailStage(sel); };
  if ($('tcPageOvBadge')) $('tcPageOvBadge').onchange = (e) => { tcState.ovBadge = e.target.checked; renderThumbnailStage(sel); };
  if ($('tcPageOvHover')) $('tcPageOvHover').onchange = (e) => { tcState.ovHover = e.target.checked; renderThumbnailStage(sel); };
  if ($('tcPageOvProg')) $('tcPageOvProg').onchange = (e) => { tcState.ovProg = e.target.checked; renderThumbnailStage(sel); };
  if ($('tcPageOvGray')) $('tcPageOvGray').onchange = (e) => { tcState.ovGray = e.target.checked; renderThumbnailStage(sel); };
  if ($('tcPageOvBlur')) $('tcPageOvBlur').onchange = (e) => { tcState.ovBlur = e.target.checked; renderThumbnailStage(sel); };
  root.querySelectorAll('[data-tc-ytmode]').forEach((b) => {
    b.onclick = () => {
      tcState.ytMode = b.dataset.tcYtmode;
      root.querySelectorAll('[data-tc-ytmode]').forEach((x) => x.classList.toggle('on', x === b));
      renderThumbnailStage(sel);
    };
  });
  if ($('tcWinBtn') && sel && sel.game) {
    $('tcWinBtn').onclick = () => {
      const p = planOf(sel.game);
      p.chosenThumb = p.chosenThumb === sel.slotIdx ? -1 : sel.slotIdx;
      sel.game.updatedAt = Date.now();
      save(true);
      renderThumbnailPage();
    };
  }
  if ($('tcOpenGameBtn') && activeGame) {
    $('tcOpenGameBtn').onclick = () => openDetail(activeGame.id);
  }
  if ($('tcExportAbBtn') && sel && sel.game) {
    $('tcExportAbBtn').onclick = () => exportAbPollPng(sel.game);
  }
  if ($('tcDelStandalone') && sel && sel.standalone) {
    $('tcDelStandalone').onclick = () => {
      state.standaloneThumbs = (state.standaloneThumbs || []).filter((x) => x.id !== sel.standalone.id);
      tcState.selectedKey = '';
      save(true);
      renderThumbnailPage();
      toast('Standalone thumbnail removed');
    };
  }
  syncDiscordPresence();
}

// ------------------------------------------------------------------ Full-Screen Home / Landing Page
function renderHome() {
  const root = $('homeView');
  if (!root) return;
  const FOCUS_STAGES = [
    { id: 'Recording', color: '#e60000', empty: 'Nothing recording right now' },
    { id: 'Writing',   color: '#ffc700', empty: 'No scripts in progress' },
    { id: 'Editing',   color: '#b36bff', empty: 'Nothing on the timeline' }
  ];
  const activeCount = FOCUS_STAGES.reduce((n, st) => n + state.games.filter((g) => g.stage === st.id).length, 0);
  const totalGames = state.games.filter((g) => !ARCHIVED.includes(g.stage)).length;
  const thumbCount = allThumbEntries().length;
  const journalCount = (state.journal || []).length;
  const chHandle = appSettings.youtubeChannel && appSettings.youtubeChannel.handle ? appSettings.youtubeChannel.handle + ' · ' : '';
  const todayStr = new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });

  const renderCard = (g, stageColor) => {
    const fmtIconOf = (id) => ({ hitlist: '🏆', bite: '⚡', supercut: '🎬', funny: '😂' }[id] || '▶');
    const fmts = PL.gameFormats(g).map((fid) => formatById(fid)).filter(Boolean);
    const fmtHtml = fmts.map((f) => `<span class="chip fmt" style="--fc:${esc(f.color)}">${fmtIconOf(f.id)} ${esc(f.short)}</span>`).join('');
    const partHtml = g.part > 0 ? `<span class="card-part-pill">PART ${g.part}</span>` : '';
    let dueHtml = '';
    if (g.dueDate) {
      const diff = Math.round((new Date(g.dueDate + 'T00:00:00') - new Date(todayIso() + 'T00:00:00')) / 86400000);
      const cls = diff < 0 ? ' late' : (diff <= 3 ? ' soon' : '');
      const lbl = diff === 0 ? 'TODAY' : (diff > 0 ? `IN ${diff}D` : `${Math.abs(diff)}D LATE`);
      dueHtml = `<span class="chip due${cls}" title="Target date: ${esc(g.dueDate)}">${lbl}</span>`;
    }
    const list = (g.checks && Array.isArray(g.checks[g.stage])) ? g.checks[g.stage] : [];
    const doneN = list.filter((x) => x.d).length;
    const progHtml = list.length ? `<div class="home-prog-wrap"><div class="home-prog"><div class="home-prog-fill" style="width:${Math.round((doneN / list.length) * 100)}%"></div></div><span class="home-prog-txt">${doneN}/${list.length}</span></div>` : '';
    const coverStyle = safeUrl(g.cover) ? `style="background-image:${cssUrl(g.cover)}"` : '';
    const coverText = safeUrl(g.cover) ? '' : esc((g.name || '?')[0].toUpperCase());
    return `<button type="button" class="home-game" data-home-game="${esc(g.id)}" style="--stage:${stageColor}">
      <div class="home-game-cover" ${coverStyle}>${coverText}</div>
      <div class="home-game-info">
        <div class="home-game-title">${esc(g.name || 'Untitled')}</div>
        <div class="home-game-meta">${fmtHtml}${partHtml}${dueHtml || `<span class="muted small">${esc((g.developers || [])[0] || g.stage)}</span>`}</div>
        ${progHtml}
      </div>
    </button>`;
  };

  const colsHtml = FOCUS_STAGES.map((st) => {
    const items = state.games.filter((g) => g.stage === st.id);
    return `<section class="home-col" style="--stage:${st.color}">
      <div class="home-col-head">
        <h3>${st.id}</h3>
        <span class="home-col-cnt">${items.length}</span>
      </div>
      <div class="home-col-list">
        ${items.length ? items.map((g) => renderCard(g, st.color)).join('') : `<div class="home-empty-col"><span>${st.empty}</span><button type="button" class="link small" data-home-add="${st.id}">+ Add to ${st.id}</button></div>`}
      </div>
    </section>`;
  }).join('');

  const tiles = [
    { view: 'board', label: 'Board', sub: `${totalGames} active`, color: '#4da3ff', icon: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="5" height="18" rx="1"/><rect x="10" y="3" width="5" height="12" rx="1"/><rect x="17" y="3" width="4" height="15" rx="1"/></svg>' },
    { view: 'calendar', label: 'Calendar', sub: 'Schedule', color: '#22d3ee', icon: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>' },
    { view: 'stats', label: 'Stats', sub: 'Recaps & pace', color: '#2ecc71', icon: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/></svg>' },
    { view: 'journal', label: 'Journal', sub: `${journalCount} ${journalCount === 1 ? 'note' : 'notes'}`, color: '#ffc700', icon: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg>' },
    { view: 'scripts', label: 'Scripts', sub: `${state.games.filter((g) => g.scriptText && g.scriptText.trim()).length} saved · Vocalscroll`, color: '#38bdf8', icon: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="8" y1="13" x2="16" y2="13"/><line x1="8" y1="17" x2="14" y2="17"/></svg>' },
    { view: 'thumbnail', label: 'Packaging', sub: `${thumbCount} thumbs · desc`, color: '#b36bff', icon: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>' },
    { view: 'radar', label: 'Radar', sub: 'Upcoming hype', color: '#ff7a59', icon: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/><line x1="12" y1="12" x2="19" y2="5"/></svg>' }
  ];
  if (appSettings.showHitList !== false) {
    tiles.push({ href: '/hitlist', label: 'Hit List', sub: 'Live rankings', color: '#e60000', icon: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6"/><path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18"/><path d="M4 22h16"/><path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22"/><path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22"/><path d="M18 2H6v7a6 6 0 0 0 12 0V2Z"/></svg>' });
  }

  const dockHtml = tiles.map((t) => {
    const inner = `<div class="home-tile-ico">${t.icon}</div><div class="home-tile-lbl">${t.label}</div><div class="home-tile-sub">${t.sub}</div>`;
    if (t.href) return `<a class="home-tile" href="${t.href}" style="--tile-c:${t.color}">${inner}</a>`;
    return `<button type="button" class="home-tile" data-home-nav="${t.view}" style="--tile-c:${t.color}">${inner}</button>`;
  }).join('');

  const soonReleases = [
    ...(Array.isArray(state.releaseWatches) ? state.releaseWatches : []).map((w) => {
      if (!w || !w.releaseDate) return null;
      const diff = Math.round((new Date(w.releaseDate + 'T00:00:00') - new Date(todayIso() + 'T00:00:00')) / 86400000);
      return (diff >= 0 && diff <= 14) ? { kind: 'rel', id: String(w.igdbId), name: w.name, diff } : null;
    }),
    ...(Array.isArray(state.radarEvents) ? state.radarEvents : []).map((ev) => {
      if (!ev || !ev.date || ev.onCalendar === false) return null;
      const diff = Math.round((new Date(ev.date + 'T00:00:00') - new Date(todayIso() + 'T00:00:00')) / 86400000);
      const lbl = (ev.game ? ev.game + ' · ' : '') + (ev.title || 'Update');
      return (diff >= 0 && diff <= 14) ? { kind: 'evt', id: String(ev.id), name: '⚡ ' + lbl, diff } : null;
    })
  ].filter(Boolean).sort((a, b) => a.diff - b.diff);
  const relStripHtml = soonReleases.length ? `<div class="home-rel-strip">
    <span class="home-rel-lbl">📅 Coming Up Soon</span>
    <div class="home-rel-list">${soonReleases.map((r) => `<button type="button" class="home-rel-chip" data-home-rel="${esc(r.id)}" data-home-rel-kind="${r.kind}"><b>${r.diff === 0 ? 'TODAY' : `IN ${r.diff}D`}</b><span>${esc(r.name)}</span></button>`).join('')}</div>
  </div>` : '';

  root.innerHTML = `<div class="home-inner">
    <div class="home-top">
      <div class="home-brand">
        <img src="/icon-72.png" alt="">
        <div>
          <div class="home-brand-title">CRITICAL <span class="hit">HIT</span> STUDIO</div>
          <div class="home-brand-sub">${esc(chHandle + todayStr)}</div>
        </div>
      </div>
      <div class="home-actions">
        <button type="button" class="btn" id="homeCmdBtn" title="Quick jump (Ctrl+K)">Search <kbd>Ctrl+K</kbd></button>
        <button type="button" class="btn primary" id="homeAddBtn">+ ADD GAME</button>
        <button type="button" class="btn icon" id="homeSettingsBtn" title="Settings" aria-label="Settings">⚙</button>
      </div>
    </div>

    ${relStripHtml}

    <div>
      <div class="home-sec-head">
        <h2>In Production Right Now</h2>
        <span>${activeCount} active ${activeCount === 1 ? 'video' : 'videos'} across Recording, Writing &amp; Editing</span>
      </div>
      <div class="home-stages">${colsHtml}</div>
    </div>

    <div>
      <div class="home-sec-head">
        <h2>Workspace</h2>
        <span>Choose a tool to jump in</span>
      </div>
      <div class="home-dock">${dockHtml}</div>
    </div>
  </div>`;

  $('homeAddBtn').onclick = () => openAdd('Backlogged');
  if ($('homeCmdBtn')) $('homeCmdBtn').onclick = () => openCmdPalette();
  $('homeSettingsBtn').onclick = () => openSettings();
  root.querySelectorAll('[data-home-game]').forEach((b) => {
    b.onclick = () => openDetail(b.dataset.homeGame);
  });
  root.querySelectorAll('[data-home-add]').forEach((b) => {
    b.onclick = () => openAdd(b.dataset.homeAdd);
  });
  root.querySelectorAll('[data-home-rel]').forEach((b) => {
    b.onclick = () => {
      if (b.dataset.homeRelKind === 'evt') { radarState.tab = 'updates'; view = 'radar'; renderBoard(); return; }
      const w = (state.releaseWatches || []).find((x) => String(x.igdbId) === b.dataset.homeRel);
      if (w) openRadarPeek(w);
    };
  });
  root.querySelectorAll('[data-home-nav]').forEach((b) => {
    b.onclick = () => {
      view = b.dataset.homeNav;
      try { localStorage.setItem('chl_view', view); } catch (x) { /* ignore */ }
      renderBoard();
    };
  });
}

// ------------------------------------------------------------------ RADAR Page (Upcoming Hype, Platform Themes, Quick Peek, Share & Calendar)
const RADAR_PLAT_FILTERS = [
  { id: 'all', label: 'All Platforms', short: '', color: '#ffc700', match: () => true },
  { id: 'pc', label: 'PC', short: 'PC / STEAM', color: '#66c0f4', match: (ps) => ps.some((p) => /pc|windows|mac|linux|steam/i.test(p)) },
  { id: 'ps', label: 'PlayStation', short: 'PLAYSTATION', color: '#3b9eff', match: (ps) => ps.some((p) => /playstation|ps[45]/i.test(p)) },
  { id: 'xbox', label: 'Xbox', short: 'XBOX', color: '#52b043', match: (ps) => ps.some((p) => /xbox/i.test(p)) },
  { id: 'switch', label: 'Switch', short: 'NINTENDO', color: '#ff3b47', match: (ps) => ps.some((p) => /switch|nintendo/i.test(p)) }
];

function radarShareInfo(item) {
  if (!item) return { url: '', source: '' };
  if (item.steamUrl && safeUrl(item.steamUrl)) return { url: item.steamUrl, source: 'Steam Store' };
  if (item.officialUrl && safeUrl(item.officialUrl)) return { url: item.officialUrl, source: 'Official Site' };
  if (item.igdbUrl && safeUrl(item.igdbUrl)) return { url: item.igdbUrl, source: 'IGDB' };
  if (item.slug) return { url: 'https://www.igdb.com/games/' + encodeURIComponent(item.slug), source: 'IGDB' };
  return { url: 'https://store.steampowered.com/search/?term=' + encodeURIComponent(item.name || ''), source: 'Steam Search' };
}
function formatDmy(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
  return m ? `${m[3]}/${m[2]}/${m[1]}` : String(iso || '');
}
function formatRadarShareText(item) {
  const info = radarShareInfo(item);
  const name = (item && item.name) || 'This game';
  let line = `${name} is coming soon`;
  if (item && item.releaseDate) {
    const diff = Math.round((new Date(item.releaseDate + 'T00:00:00') - new Date(todayIso() + 'T00:00:00')) / 86400000);
    if (diff === 0) line = `${name} is releasing today`;
    else if (diff === 1) line = `${name} is releasing in 1 day`;
    else if (diff > 1 && diff <= 30) line = `${name} is releasing in ${diff} days`;
    else if (diff > 30) line = `${name} is releasing on ${formatDmy(item.releaseDate)}`;
    else line = `${name} released on ${formatDmy(item.releaseDate)}`;
  } else {
    line = `${name} (Release TBA)`;
  }
  return info.url ? `${line}\n${info.url}` : line;
}
function shareRadarGame(item) {
  const info = radarShareInfo(item);
  const text = formatRadarShareText(item);
  navigator.clipboard.writeText(text)
    .then(() => toast(`Copied ${info.source} share message for "${item.name}"!`))
    .catch(() => toast('Could not access clipboard'));
}

// ---- Discord Rich Presence sync ----
let lastRpcKey = '';
function gameRemoteCoverOf(g) {
  if (!g) return '';
  if (g.coverRemote && /^https:\/\//i.test(g.coverRemote)) return g.coverRemote;
  if (g.coverId) return `https://images.igdb.com/igdb/image/upload/t_cover_big/${g.coverId}.jpg`;
  if (g.cover && /^https:\/\//i.test(g.cover)) return g.cover;
  return '';
}
function syncDiscordPresence() {
  if (!appSettings || !appSettings.discordRpcEnabled) return;
  let details = 'Working in Critical Hit Studio';
  let stateText = 'Planning upcoming videos';
  let gameName = '';
  let largeImage = '';
  let sgdbId = null;
  const openG = openId ? findGame(openId) : null;
  if (openG) {
    gameName = openG.name || '';
    sgdbId = openG.sgdbId || null;
    largeImage = gameRemoteCoverOf(openG);
    details = `${openG.stage || 'Working'}: ${gameName}`;
    stateText = 'Production Board';
  } else if (view === 'thumbnail') {
    const pg = tcState.selectedGameId ? findGame(tcState.selectedGameId) : null;
    if (pg && tcState.pkgTab !== 'templates') {
      gameName = pg.name || '';
      sgdbId = pg.sgdbId || null;
      largeImage = gameRemoteCoverOf(pg);
      details = `Packaging: ${pg.name}`;
    } else {
      details = 'Packaging Videos';
    }
    stateText = tcState.pkgTab === 'desc' ? 'Writing YouTube Description' : (tcState.pkgTab === 'templates' ? 'Editing Description Templates' : 'Checking Thumbnails');
  } else if (view === 'radar') {
    details = 'Scanning Game Radar';
    stateText = radarState.tab === 'updates' ? 'Tracking Updates & Events' : 'Upcoming Releases & Hype';
  } else if (view === 'calendar') {
    details = 'Planning Upload Schedule';
    stateText = 'Production Calendar';
  } else if (view === 'scripts') {
    const sg = scriptState.gameId ? findGame(scriptState.gameId) : null;
    if (sg) { gameName = sg.name || ''; sgdbId = sg.sgdbId || null; largeImage = gameRemoteCoverOf(sg); details = `Scripting: ${sg.name}`; }
    else { details = 'Writing Script'; }
    stateText = 'Vocalscroll Script Studio';
  } else if (view === 'journal') {
    details = 'Writing Creator Journal';
    stateText = 'Notes & Ideas';
  } else if (view === 'stats') {
    details = 'Reviewing Channel Stats';
    stateText = 'Production Analytics';
  } else if (view === 'home') {
    details = 'Critical Hit Studio';
    stateText = 'Studio Dashboard';
  } else {
    details = 'Managing Production Board';
    stateText = `${state.games.length} games tracked`;
  }
  const key = `${details}|${stateText}|${largeImage}|${sgdbId || ''}|${appSettings.discordRpcArtMode || 'icon'}`;
  if (key === lastRpcKey) return;
  lastRpcKey = key;
  fetch('/api/discord/presence', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ details, state: stateText, gameName, largeImage, sgdbId })
  }).catch(() => {});
}
async function refreshDiscordStatus() {
  const el = $('discordRpcMsg'); if (!el) return;
  try {
    const st = await api('/api/discord/status');
    if (!st.enabled) { el.textContent = st.lastError || 'Disabled.'; el.className = 'muted small'; }
    else if (st.connected) { el.textContent = 'Connected to Discord Rich Presence ✓'; el.className = 'small'; el.style.color = 'var(--ok)'; }
    else { el.textContent = st.lastError || 'Waiting for Discord desktop app…'; el.className = 'muted small'; el.style.color = ''; }
  } catch (e) { el.textContent = ''; }
}
const saveDiscordSettings = async () => {
  const enabled = $('setDiscordOn') ? $('setDiscordOn').checked : false;
  const showGame = $('setDiscordShowGame') ? $('setDiscordShowGame').checked : true;
  const artMode = $('setDiscordArtMode') ? $('setDiscordArtMode').value : 'icon';
  const clientId = $('setDiscordId') ? $('setDiscordId').value.trim() : '';
  await putJson('/api/settings', { discordRpcEnabled: enabled, discordRpcShowGame: showGame, discordRpcArtMode: artMode, discordClientId: clientId });
  await loadSettings();
  lastRpcKey = '';
  syncDiscordPresence();
  setTimeout(refreshDiscordStatus, 450);
};
if ($('discordSave')) $('discordSave').onclick = async () => { await saveDiscordSettings(); toast('Discord Rich Presence settings saved'); };
if ($('discordTest')) $('discordTest').onclick = () => refreshDiscordStatus();
if ($('setDiscordOn')) $('setDiscordOn').onchange = saveDiscordSettings;
if ($('setDiscordShowGame')) $('setDiscordShowGame').onchange = saveDiscordSettings;
if ($('setDiscordArtMode')) $('setDiscordArtMode').onchange = saveDiscordSettings;

const radarState = {
  tab: 'upcoming',
  days: (() => { try { const v = +localStorage.getItem('chl_radar_days'); return [30, 120, 365].includes(v) ? v : 120; } catch (e) { return 120; } })(),
  plat: (() => { try { const v = localStorage.getItem('chl_radar_plat'); return RADAR_PLAT_FILTERS.some((x) => x.id === v) ? v : 'all'; } catch (e) { return 'all'; } })(),
  sort: (() => { try { const v = localStorage.getItem('chl_radar_sort'); return ['month', 'date', 'hype'].includes(v) ? v : 'month'; } catch (e) { return 'month'; } })(),
  size: (() => { try { const v = localStorage.getItem('chl_radar_size'); return ['s', 'm', 'l'].includes(v) ? v : 'm'; } catch (e) { return 'm'; } })(),
  data: null,
  loadedDays: 0,
  loading: false,
  error: ''
};

function isReleaseWatched(igdbId) {
  return (Array.isArray(state.releaseWatches) ? state.releaseWatches : []).some((w) => w && w.igdbId === igdbId);
}

function toggleReleaseWatch(item) {
  if (!item || !item.igdbId) return;
  if (!item.releaseDate) { toast('This game has no release date yet.'); return; }
  state.releaseWatches = Array.isArray(state.releaseWatches) ? state.releaseWatches : [];
  const idx = state.releaseWatches.findIndex((w) => w && w.igdbId === item.igdbId);
  if (idx >= 0) {
    state.releaseWatches.splice(idx, 1);
    save(true);
    toast(`Removed "${item.name}" release from Calendar`);
  } else {
    state.releaseWatches.push({
      igdbId: item.igdbId,
      name: item.name || 'Untitled',
      releaseDate: item.releaseDate,
      coverUrl: item.coverUrl || '',
      developers: Array.isArray(item.developers) ? item.developers.slice(0, 2) : [],
      genres: Array.isArray(item.genres) ? item.genres.slice(0, 3) : [],
      platforms: Array.isArray(item.platforms) ? item.platforms.slice(0, 5) : [],
      summary: item.summary || '',
      hypes: item.hypes || null
    });
    save(true);
    toast(`Added "${item.name}" (${item.releaseDate}) to Calendar`, { label: 'View Calendar', fn: () => { view = 'calendar'; renderBoard(); } });
  }
  if (view === 'radar') renderRadar();
  if (view === 'calendar') renderCalendar();
}

function openRadarPeek(item) {
  const box = $('radarPeekBody');
  if (!box || !item) return;
  const existing = state.games.find((g) => (item.igdbId && g.igdbId === item.igdbId) || (g.name && item.name && g.name.toLowerCase() === item.name.toLowerCase()));
  const watched = item.igdbId ? isReleaseWatched(item.igdbId) : false;
  const onWatch = isOnRadarWatchlist(item);
  const artUrls = [item.coverUrl, item.fallbackCover].filter((u) => u && safeUrl(u)).map((u) => cssUrl(u)).join(', ');
  const artStyle = artUrls ? `style="background-image:${artUrls}"` : '';
  const dLbl = item.releaseDate ? `${item.releaseDate} (${radarDateLabel(item.releaseDate)})` : 'TBA';
  const chips = [
    ...(item.genres || []).slice(0, 3).map((x) => `<span class="chip">${esc(x)}</span>`),
    ...(item.platforms || []).slice(0, 4).map((x) => `<span class="chip">${esc(x)}</span>`)
  ].join('');
  box.innerHTML = `
    <div class="sheet-head"><h3>${esc(item.name || 'Game')}</h3><button class="x" data-close>✕</button></div>
    <div class="radar-peek">
      <div class="radar-peek-art" ${artStyle}></div>
      <div class="radar-peek-info">
        <div class="chips">
          <span class="chip up">Release: ${esc(dLbl)}</span>
          ${item.sourceTag ? `<span class="chip">${esc(item.sourceTag)}</span>` : ''}
          ${item.hypes ? `<span class="chip hype">🔥 ${item.hypes} hype</span>` : ''}
          ${item.rating ? `<span class="chip">${item.rating}% IGDB</span>` : ''}
        </div>
        ${(item.developers && item.developers.length) ? `<div class="muted small">Studio: <b>${esc(item.developers.join(', '))}</b></div>` : ''}
        ${chips ? `<div class="chips">${chips}</div>` : ''}
        <p class="radar-peek-sum">${esc(item.summary || 'No summary available yet.')}</p>
        <div class="row" style="margin-top:auto">
          ${existing
            ? `<button type="button" class="btn primary" id="peekOpenBoard">Open on Board (${esc(existing.stage)})</button>`
            : `<button type="button" class="btn" id="peekAddBacklog">+ Backlogged</button><button type="button" class="btn primary" id="peekAddPlanned">+ Planned</button>`}
          <button type="button" class="btn${onWatch ? ' primary' : ''}" id="peekWatchBtn">${onWatch ? '👁 Watchlisted ✓' : '👁 Watchlist'}</button>
          ${item.releaseDate && item.igdbId ? `<button type="button" class="btn${watched ? ' primary' : ''}" id="peekCalBtn">${watched ? '✓ On Calendar' : '📅 Calendar'}</button>` : ''}
          <button type="button" class="btn" id="peekShareBtn" title="Copy formatted message for Discord">🔗 Share (${esc(radarShareInfo(item).source)})</button>
          ${item.steamUrl && safeUrl(item.steamUrl) ? `<a class="btn" href="${esc(safeUrl(item.steamUrl))}" target="_blank" rel="noopener">Steam ↗</a>` : ''}
        </div>
      </div>
    </div>`;
  box.querySelector('[data-close]').onclick = () => closeModal('radarPeekModal');
  if ($('peekOpenBoard')) $('peekOpenBoard').onclick = () => { closeModal('radarPeekModal'); openDetail(existing.id); };
  if ($('peekAddBacklog')) $('peekAddBacklog').onclick = async (e) => { await addCardFromRadar(item, 'Backlogged', e.currentTarget); closeModal('radarPeekModal'); };
  if ($('peekAddPlanned')) $('peekAddPlanned').onclick = async (e) => { await addCardFromRadar(item, 'Planned', e.currentTarget); closeModal('radarPeekModal'); };
  if ($('peekWatchBtn')) $('peekWatchBtn').onclick = () => { toggleRadarWatchlist(item); openRadarPeek(item); };
  if ($('peekCalBtn')) $('peekCalBtn').onclick = () => { toggleReleaseWatch(item); openRadarPeek(item); };
  if ($('peekShareBtn')) $('peekShareBtn').onclick = () => shareRadarGame(item);
  openModal('radarPeekModal');
}

async function loadRadar(force) {
  if (radarState.loading) return;
  radarState.loading = true;
  radarState.error = '';
  renderRadar();
  try {
    radarState.data = await api(`/api/igdb/radar?days=${radarState.days}${force ? '&force=1' : ''}`);
    radarState.loadedDays = radarState.days;
  } catch (e) {
    radarState.error = e.message || 'Could not load Radar from IGDB.';
  }
  radarState.loading = false;
  if (view === 'radar') renderRadar();
}

function radarItemKey(item) {
  if (!item) return '';
  if (item.uid) return String(item.uid);
  if (item.igdbId) return 'igdb:' + item.igdbId;
  if (item.appId) return 'steam:' + item.appId;
  return 'name:' + String(item.name || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}
function isOnRadarWatchlist(item) {
  const k = radarItemKey(item);
  if (!k) return false;
  return (Array.isArray(state.radarWatchlist) ? state.radarWatchlist : []).some((w) => radarItemKey(w) === k || (w.name && item.name && w.name.toLowerCase() === item.name.toLowerCase()));
}
function toggleRadarWatchlist(item) {
  if (!item || !item.name) return;
  state.radarWatchlist = Array.isArray(state.radarWatchlist) ? state.radarWatchlist : [];
  const k = radarItemKey(item);
  const idx = state.radarWatchlist.findIndex((w) => radarItemKey(w) === k || (w.name && w.name.toLowerCase() === item.name.toLowerCase()));
  if (idx >= 0) {
    state.radarWatchlist.splice(idx, 1);
    save(true);
    toast(`Removed "${item.name}" from Watchlist`);
  } else {
    state.radarWatchlist.unshift({
      uid: k,
      igdbId: item.igdbId || null,
      appId: item.appId || null,
      slug: item.slug || null,
      name: item.name,
      source: item.source || 'igdb',
      sourceTag: item.sourceTag || '',
      releaseDate: item.releaseDate || null,
      developers: Array.isArray(item.developers) ? item.developers.slice(0, 2) : [],
      genres: Array.isArray(item.genres) ? item.genres.slice(0, 3) : [],
      platforms: Array.isArray(item.platforms) ? item.platforms.slice(0, 5) : [],
      hypes: item.hypes || null,
      rating: item.rating || null,
      summary: item.summary || '',
      steamUrl: item.steamUrl || null,
      officialUrl: item.officialUrl || null,
      igdbUrl: item.igdbUrl || null,
      coverUrl: item.coverUrl || null,
      fallbackCover: item.fallbackCover || '',
      savedAt: Date.now()
    });
    save(true);
    toast(`Saved "${item.name}" to Radar Watchlist`, { label: 'View Watchlist', fn: () => { radarState.tab = 'watchlist'; renderRadar(); } });
  }
  if (view === 'radar') renderRadar();
}

const discoverState = { data: null, loading: false, error: '', srcFilter: 'all', refreshingWatch: false };
async function loadDiscover(force) {
  if (discoverState.loading) return;
  discoverState.loading = true;
  discoverState.error = '';
  if (view === 'radar' && radarState.tab === 'discover') renderRadar();
  try {
    discoverState.data = await api(`/api/radar/discover${force ? '?force=1' : ''}`);
  } catch (e) {
    discoverState.error = e.message || 'Could not scan external game sources.';
  }
  discoverState.loading = false;
  if (view === 'radar' && radarState.tab === 'discover') renderRadar();
}
async function refreshWatchlistDates() {
  const list = Array.isArray(state.radarWatchlist) ? state.radarWatchlist : [];
  if (!list.length || discoverState.refreshingWatch) return;
  discoverState.refreshingWatch = true;
  renderRadar();
  try {
    const r = await api('/api/radar/refresh-watchlist', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: list })
    });
    let datedCount = 0;
    (Array.isArray(r.updated) ? r.updated : []).forEach((u) => {
      const target = state.radarWatchlist.find((w) => radarItemKey(w) === u.uid);
      if (!target) return;
      if (!target.releaseDate && u.releaseDate) datedCount++;
      Object.assign(target, u);
    });
    save(true);
    toast(datedCount ? `Found ${datedCount} newly announced release date${datedCount === 1 ? '' : 's'}!` : 'Watchlist checked — all dates up to date.');
  } catch (e) {
    toast(e.message || 'Could not refresh Watchlist dates');
  }
  discoverState.refreshingWatch = false;
  if (view === 'radar') renderRadar();
}

async function addCardFromRadar(item, stage, btn) {
  if (!item) return;
  if (item.igdbId) return addFromRadar(item.igdbId, stage, btn);
  const orig = btn ? btn.textContent : '';
  if (btn) { btn.disabled = true; btn.textContent = '…'; }
  try {
    // Try enriching via IGDB search once if connected; otherwise create directly from the Steam/Announced profile
    if (appSettings.igdbConfigured && item.name) {
      const s = await api('/api/igdb/search?q=' + encodeURIComponent(item.name)).catch(() => null);
      const nk = String(item.name).toLowerCase().replace(/[^a-z0-9]/g, '');
      const hit = s && Array.isArray(s.results) ? s.results.find((x) => String(x.name || '').toLowerCase().replace(/[^a-z0-9]/g, '') === nk) : null;
      if (hit && hit.igdbId) {
        await addFromRadar(hit.igdbId, stage, btn);
        return;
      }
    }
    const g = {
      id: uid(),
      name: item.name || 'Untitled Game',
      stage,
      developers: Array.isArray(item.developers) ? item.developers.slice() : [],
      genres: Array.isArray(item.genres) ? item.genres.slice() : [],
      platforms: Array.isArray(item.platforms) ? item.platforms.slice() : [],
      publishers: [],
      releaseDate: item.releaseDate || '',
      summary: item.summary || '',
      cover: item.coverUrl || item.fallbackCover || '',
      coverRemote: item.coverUrl || item.fallbackCover || '',
      playedOn: (item.platforms || []).some((p) => /pc|windows/i.test(p)) ? 'pc' : '',
      hoursPlayed: 0,
      hype: 0,
      sentToHitList: false,
      createdAt: Date.now()
    };
    initGame(g);
    state.games.unshift(g);
    save(true);
    toast(`Added "${g.name}" to ${stage}`);
    if (view === 'radar') renderRadar();
  } catch (e) {
    if (btn) { btn.disabled = false; btn.textContent = orig; }
    toast(e.message || 'Could not add game');
  }
}

async function addFromRadar(igdbId, stage, btn) {
  const orig = btn.textContent;
  btn.disabled = true; btn.textContent = '…';
  try {
    const d = await api('/api/igdb/game/' + igdbId);
    const g = gameFromIgdb(d, { id: uid(), name: d.game.name, stage, playedOn: '', hoursPlayed: 0, hype: 0, sentToHitList: false, createdAt: Date.now() });
    const only = igdbPlatformIds(g); if (only.length === 1) g.playedOn = only[0];
    initGame(g); state.games.unshift(g);
    save(true);
    toast(`Added "${g.name}" to ${stage}`);
    if (view === 'radar') renderRadar();
  } catch (e) {
    btn.disabled = false; btn.textContent = orig;
    toast(e.message || 'Could not add game');
  }
}

function radarDateLabel(iso) {
  if (!iso) return 'TBA';
  const diff = Math.round((new Date(iso + 'T00:00:00') - new Date(todayIso() + 'T00:00:00')) / 86400000);
  if (diff === 0) return 'TODAY';
  if (diff > 0 && diff <= 30) return `IN ${diff}D`;
  const d = new Date(iso + 'T00:00:00');
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function radarMonthLabel(ym) {
  if (!ym || ym === 'TBA') return 'Release Date TBA';
  const d = new Date(ym + '-01T00:00:00');
  return isNaN(d) ? ym : d.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
}

const RADAR_EVENT_KINDS = [
  { id: 'update', label: '⚡ Major Update', color: '#a855f7' },
  { id: 'expansion', label: '✨ Free Expansion', color: '#2ecc71' },
  { id: 'dlc', label: '📦 DLC / Expansion', color: '#3b9eff' },
  { id: 'beta', label: '🧪 Beta / Playtest', color: '#ff8a5b' },
  { id: 'showcase', label: '📺 Showcase / Event', color: '#ffc700' }
];
const steamFeedState = { items: [], loading: false, loadedKey: '', error: '', showForm: false, prefill: null, searchQ: '', searchRes: [], searching: false };

async function loadSteamFeed(force) {
  const watches = Array.isArray(state.steamWatches) ? state.steamWatches : [];
  const key = watches.map((w) => w.appId).sort((a, b) => a - b).join(',');
  if (!key) { steamFeedState.items = []; steamFeedState.loadedKey = ''; steamFeedState.loading = false; return; }
  if (!force && steamFeedState.loadedKey === key && steamFeedState.items.length) return;
  if (steamFeedState.loading) return;
  steamFeedState.loading = true;
  steamFeedState.error = '';
  if (view === 'radar' && radarState.tab === 'updates') renderRadar();
  try {
    const r = await api(`/api/steam/news?appids=${encodeURIComponent(key)}${force ? '&force=1' : ''}`);
    steamFeedState.items = Array.isArray(r.items) ? r.items : [];
    steamFeedState.loadedKey = key;
  } catch (e) {
    steamFeedState.error = e.message || 'Could not load Steam announcements.';
  }
  steamFeedState.loading = false;
  if (view === 'radar' && radarState.tab === 'updates') renderRadar();
}

function renderRadar() {
  const root = $('radarView');
  if (!root) return;
  const isUpdatesTab = radarState.tab === 'updates';
  const isDiscoverTab = radarState.tab === 'discover';
  const isWatchlistTab = radarState.tab === 'watchlist';
  const isIgdbOnlyTab = !isUpdatesTab && !isDiscoverTab && !isWatchlistTab;
  if (!appSettings.igdbConfigured && isIgdbOnlyTab) {
    root.innerHTML = `<div class="radar-page"><div class="radar-empty">
      <h3>IGDB is required for Upcoming &amp; Trending Radar</h3>
      <p>Connect your free Twitch / IGDB credentials in Settings, or switch to <b>Discover &amp; TBA</b>, <b>Watchlist</b>, or <b>Updates &amp; Events</b> which work without IGDB.</p>
      <div class="row" style="justify-content:center">
        <button type="button" class="btn primary" id="radarSetupBtn">Open IGDB Settings</button>
        <button type="button" class="btn" id="radarGoDiscoverBtn">✨ Open Discover &amp; TBA</button>
        <button type="button" class="btn" id="radarGoUpdatesBtn">⚡ Updates &amp; Events</button>
      </div>
    </div></div>`;
    $('radarSetupBtn').onclick = () => openSettings('connections');
    $('radarGoDiscoverBtn').onclick = () => { radarState.tab = 'discover'; renderRadar(); };
    $('radarGoUpdatesBtn').onclick = () => { radarState.tab = 'updates'; renderRadar(); };
    return;
  }
  if (isIgdbOnlyTab && (!radarState.data || radarState.loadedDays !== radarState.days) && !radarState.loading && !radarState.error) {
    loadRadar(false);
    return;
  }
  if (isDiscoverTab && !discoverState.data && !discoverState.loading && !discoverState.error) {
    loadDiscover(false);
    return;
  }
  if (isUpdatesTab) {
    const watches = Array.isArray(state.steamWatches) ? state.steamWatches : [];
    const wKey = watches.map((w) => w.appId).sort((a, b) => a - b).join(',');
    if (wKey && steamFeedState.loadedKey !== wKey && !steamFeedState.loading && !steamFeedState.error) {
      loadSteamFeed(false);
    }
  }

  const platRule = RADAR_PLAT_FILTERS.find((x) => x.id === radarState.plat) || RADAR_PLAT_FILTERS[0];
  let sourceList = [];
  if (isDiscoverTab) {
    const allDisc = (discoverState.data && discoverState.data.items) || [];
    sourceList = discoverState.srcFilter === 'all' ? allDisc : allDisc.filter((x) => x.source === discoverState.srcFilter);
  } else if (isWatchlistTab) {
    sourceList = Array.isArray(state.radarWatchlist) ? state.radarWatchlist : [];
  } else {
    sourceList = radarState.data ? ((radarState.tab === 'trending' ? radarState.data.trending : radarState.data.upcoming) || []) : [];
  }
  const rawList = sourceList.filter((it) => platRule.match(it.platforms || [])).slice();
  const byKey = new Map(sourceList.map((it) => [radarItemKey(it), it]));
  const dir = radarState.tab === 'trending' ? -1 : 1;
  const byDate = (a, b) => {
    if (!a.releaseDate && !b.releaseDate) return (b.hypes || 0) - (a.hypes || 0);
    if (!a.releaseDate) return 1;
    if (!b.releaseDate) return -1;
    const c = a.releaseDate.localeCompare(b.releaseDate) * dir;
    return c !== 0 ? c : (b.hypes || 0) - (a.hypes || 0);
  };
  const byHype = (a, b) => (b.hypes || 0) - (a.hypes || 0);

  const RAD_ICONS = {
    backlog: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/><line x1="12" y1="7" x2="12" y2="13"/><line x1="9" y1="10" x2="15" y2="10"/></svg>',
    planned: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><line x1="12" y1="8" x2="12" y2="16"/><line x1="8" y1="12" x2="16" y2="12"/></svg>',
    watch: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7-11-7-11-7z"/><circle cx="12" cy="12" r="3"/></svg>',
    cal: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>',
    calOn: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><polyline points="9 15 11.5 17.5 16 12.5"/></svg>',
    share: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.6" y1="13.5" x2="15.4" y2="17.5"/><line x1="15.4" y1="6.5" x2="8.6" y2="10.5"/></svg>'
  };

  const renderCard = (item) => {
    const k = radarItemKey(item);
    const existing = state.games.find((g) => (item.igdbId && g.igdbId === item.igdbId) || (g.name && item.name && g.name.toLowerCase() === item.name.toLowerCase()));
    const watchedCal = item.igdbId ? isReleaseWatched(item.igdbId) : false;
    const onWatch = isOnRadarWatchlist(item);
    const dLbl = radarDateLabel(item.releaseDate);
    const isSoon = dLbl === 'TODAY' || dLbl.startsWith('IN ');
    const srcPill = item.sourceTag ? `<span class="radar-pill src-${esc(item.source || '')}">${esc(item.sourceTag)}</span>` : '';
    const hypePill = item.hypes ? `<span class="radar-pill hype">🔥 ${item.hypes}</span>` : (srcPill || (item.rating ? `<span class="radar-pill">${item.rating}%</span>` : ''));
    const dev = (item.developers && item.developers[0]) || (item.genres && item.genres[0]) || (item.source === 'announced' ? 'Newly Announced' : (item.source === 'steam' ? 'Steam Store' : ''));
    const plats = (item.platforms || []).slice(0, 3).join(' · ');
    const artUrls = [item.coverUrl, item.fallbackCover].filter((u) => u && safeUrl(u)).map((u) => cssUrl(u)).join(', ');
    const artStyle = artUrls ? `style="background-image:${artUrls}"` : '';
    const shareInfo = radarShareInfo(item);
    const watchBtn = `<button type="button" class="radar-ico-btn radar-watch-btn${onWatch ? ' on' : ''}" data-rad-watch="${esc(k)}" title="${onWatch ? 'Remove from Radar Watchlist' : 'Save to Radar Watchlist'}" aria-label="Watchlist">${RAD_ICONS.watch}</button>`;
    const calBtn = item.releaseDate && item.igdbId
      ? `<button type="button" class="radar-ico-btn radar-cal-btn${watchedCal ? ' on' : ''}" data-rad-cal="${esc(k)}" title="${watchedCal ? 'Remove release from Calendar' : 'Add release date to Calendar'}" aria-label="Calendar">${watchedCal ? RAD_ICONS.calOn : RAD_ICONS.cal}</button>`
      : '';
    const shareBtn = `<button type="button" class="radar-ico-btn radar-share-btn" data-rad-share="${esc(k)}" title="Copy ${esc(shareInfo.source)} share message for Discord" aria-label="Share">${RAD_ICONS.share}</button>`;
    const actions = existing
      ? `<div class="radar-act-row single"><button type="button" class="radar-tracked" data-rad-open="${esc(existing.id)}" title="Open on Board (${esc(existing.stage)})">✓ ${esc(existing.stage.toUpperCase())}</button></div><div class="radar-act-row">${watchBtn}${calBtn}${shareBtn}</div>`
      : `<div class="radar-act-row"><button type="button" class="radar-ico-btn" data-rad-add="${esc(k)}" data-rad-stage="Backlogged" title="Add to Backlogged" aria-label="Add to Backlogged">${RAD_ICONS.backlog}</button><button type="button" class="radar-ico-btn primary" data-rad-add="${esc(k)}" data-rad-stage="Planned" title="Add to Planned" aria-label="Add to Planned">${RAD_ICONS.planned}</button>${watchBtn}${calBtn}${shareBtn}</div>`;
    return `<article class="radar-card">
      <button type="button" class="radar-art-btn" data-rad-peek="${esc(k)}" title="Click for details">
        <div class="radar-art${artUrls ? '' : ' none'}" ${artStyle}>
          ${artUrls ? '' : esc((item.name || '?')[0].toUpperCase())}
          <div class="radar-badge-top">
            <span class="radar-pill${isSoon ? ' soon' : ''}">${esc(dLbl)}</span>
            ${hypePill}
          </div>
        </div>
      </button>
      <div class="radar-body">
        <button type="button" class="radar-title-btn" data-rad-peek="${esc(k)}"><div class="radar-title" title="${esc(item.name)}">${esc(item.name)}</div></button>
        <div class="radar-sub">${esc(dev || 'TBA')}</div>
        ${plats ? `<div class="radar-sub small">${esc(plats)}</div>` : ''}
        <div class="radar-actions">${actions}</div>
      </div>
    </article>`;
  };

  let bodyHtml = '';
  if (isUpdatesTab) {
    const evts = (Array.isArray(state.radarEvents) ? state.radarEvents : []).slice().sort((a, b) => (a.date || '9999').localeCompare(b.date || '9999'));
    const watches = Array.isArray(state.steamWatches) ? state.steamWatches : [];
    const watchById = new Map(watches.map((w) => [w.appId, w]));
    const pf = steamFeedState.prefill || {};
    const formHtml = steamFeedState.showForm ? `<form id="radEvtForm" class="rad-evt-form">
      <div class="grid2">
        <label>Game / Franchise<input id="revGame" class="field" value="${esc(pf.game || '')}" placeholder="e.g. Marathon, No Man's Sky" required></label>
        <label>Update / Event Title<input id="revTitle" class="field" value="${esc(pf.title || '')}" placeholder="e.g. Major Update, Worlds Part III" required></label>
        <label>Target Date<input id="revDate" class="field" type="date" value="${esc(pf.date || '')}" required></label>
        <label>Type<select id="revKind" class="field">${RADAR_EVENT_KINDS.map((k) => `<option value="${k.id}"${pf.kind === k.id ? ' selected' : ''}>${esc(k.label)}</option>`).join('')}</select></label>
      </div>
      <label>Link <small>(optional — Steam announcement, blog post, trailer)</small><input id="revUrl" class="field" value="${esc(pf.url || '')}" placeholder="https://…"></label>
      <label>Notes <small>(optional)</small><input id="revNotes" class="field" value="${esc(pf.notes || '')}" placeholder="Why it's a big deal / video angle…"></label>
      <div class="row" style="justify-content:space-between;margin:4px 0 0">
        <label class="inline-check"><input type="checkbox" id="revCal" checked> Show on Calendar &amp; Home</label>
        <div class="row" style="margin:0;gap:6px">
          <button type="button" class="btn" id="revCancel">Cancel</button>
          <button type="submit" class="btn primary">Save Update</button>
        </div>
      </div>
    </form>` : '';

    const evtsHtml = evts.length ? `<div class="rad-evt-list">${evts.map((ev) => {
      const kd = RADAR_EVENT_KINDS.find((k) => k.id === ev.kind) || RADAR_EVENT_KINDS[0];
      const dLbl = radarDateLabel(ev.date);
      const isSoon = dLbl === 'TODAY' || dLbl.startsWith('IN ');
      const onCal = ev.onCalendar !== false;
      return `<article class="rad-evt-card" style="--ev-c:${kd.color}">
        <div class="rad-evt-top">
          <span class="rad-evt-kind">${esc(kd.label)}</span>
          <span class="radar-pill${isSoon ? ' soon' : ''}">${esc(dLbl)}${ev.date ? ' · ' + esc(ev.date) : ''}</span>
        </div>
        <div class="rad-evt-title">${ev.game ? `<b>${esc(ev.game)}</b> — ` : ''}${esc(ev.title || 'Update')}</div>
        ${ev.notes ? `<div class="rad-evt-notes">${esc(ev.notes)}</div>` : ''}
        <div class="rad-evt-acts">
          <button type="button" class="btn radar-cal-btn${onCal ? ' on' : ''}" data-rev-cal="${esc(ev.id)}">${onCal ? '✓ On Calendar' : '📅 Calendar'}</button>
          <button type="button" class="btn" data-rev-share="${esc(ev.id)}">🔗 Share</button>
          ${ev.url && safeUrl(ev.url) ? `<a class="btn" href="${esc(safeUrl(ev.url))}" target="_blank" rel="noopener">Open ↗</a>` : ''}
          <button type="button" class="btn danger" data-rev-del="${esc(ev.id)}" style="margin-left:auto">Remove</button>
        </div>
      </article>`;
    }).join('')}</div>` : '<div class="muted small" style="padding:12px 2px">No custom updates tracked yet. Click <b>+ Track Update / Event</b> to pin major free updates, expansions, betas, or showcases (e.g. Marathon Dec 11 update) straight to your Radar &amp; Calendar.</div>';

    const steamResHtml = steamFeedState.searchRes.length ? `<div class="rad-steam-res">${steamFeedState.searchRes.map((it) => {
      const already = watchById.has(it.appId);
      return `<div class="rad-steam-item">
        <div class="row" style="margin:0;gap:8px;min-width:0;flex:1">
          ${it.tinyImage && safeUrl(it.tinyImage) ? `<img src="${esc(safeUrl(it.tinyImage))}" alt="">` : ''}
          <span style="font-weight:700;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(it.name)}</span>
        </div>
        <button type="button" class="btn${already ? '' : ' primary'}" data-sw-add="${it.appId}" data-sw-name="${esc(it.name)}" ${already ? 'disabled' : ''}>${already ? 'Watching ✓' : '+ Watch'}</button>
      </div>`;
    }).join('')}</div>` : '';

    const newsHtml = !watches.length
      ? '<div class="muted small" style="padding:10px 2px">Search and watch live-service or updating games above (like <b>No Man\'s Sky</b>, <b>Marathon</b>, <b>Helldivers 2</b>, <b>Warframe</b>) to pull their official developer announcements directly from Steam — no API key required.</div>'
      : (steamFeedState.loading && !steamFeedState.items.length
        ? '<div class="muted small" style="padding:12px 2px">Fetching official Steam announcements…</div>'
        : (steamFeedState.items.length ? `<div class="rad-news-list">${steamFeedState.items.map((n, i) => {
            const w = watchById.get(n.appId);
            const gName = (w && w.name) || `App ${n.appId}`;
            return `<article class="rad-news-card">
              <div class="rad-news-meta">
                <span class="rad-news-game">${esc(gName)}</span>
                <span>${esc(n.dateIso || '')}</span>
              </div>
              <div class="rad-news-title">${esc(n.title)}</div>
              ${n.snippet ? `<div class="rad-news-snip">${esc(n.snippet)}${n.snippet.length >= 238 ? '…' : ''}</div>` : ''}
              <div class="rad-evt-acts">
                ${safeUrl(n.url) ? `<a class="btn" href="${esc(safeUrl(n.url))}" target="_blank" rel="noopener">Read Announcement ↗</a>` : ''}
                <button type="button" class="btn" data-sn-share="${i}">🔗 Share</button>
                <button type="button" class="btn" data-sn-pin="${i}" title="Save as an upcoming tracked update/event on Radar &amp; Calendar">📅 Pin to Events</button>
              </div>
            </article>`;
          }).join('')}</div>` : `<div class="muted small" style="padding:10px 2px">${esc(steamFeedState.error || 'No recent official announcements found for these games.')}</div>`));

    bodyHtml = `<div class="rad-upd-wrap">
      <section class="rad-upd-sec">
        <div class="rad-upd-head">
          <h3>⚡ Tracked Updates &amp; Events (${evts.length})</h3>
          <button type="button" class="btn primary" id="radNewEvtBtn">${steamFeedState.showForm ? 'Close' : '+ Track Update / Event'}</button>
        </div>
        ${formHtml}
        ${evtsHtml}
      </section>
      <section class="rad-upd-sec">
        <div class="rad-upd-head">
          <h3>📡 Official Steam Dev Feed</h3>
          <button type="button" class="btn" id="radSteamRefBtn" ${steamFeedState.loading ? 'disabled' : ''}>${steamFeedState.loading ? 'Loading…' : '↻ Refresh Feed'}</button>
        </div>
        <div class="row" style="margin:0;gap:6px">
          <input id="radSteamQ" class="field grow" type="search" value="${esc(steamFeedState.searchQ || '')}" placeholder="Search Steam to watch a game (e.g. No Man's Sky, Marathon)…">
          <button type="button" class="btn" id="radSteamSearchBtn">${steamFeedState.searching ? '…' : 'Search'}</button>
        </div>
        ${steamResHtml}
        ${watches.length ? `<div class="rad-watch-bar">${watches.map((w) => `<span class="rad-watch-chip">${esc(w.name)}<button type="button" data-sw-del="${w.appId}" title="Stop watching">✕</button></span>`).join('')}</div>` : ''}
        ${newsHtml}
      </section>
    </div>`;
  } else if (isDiscoverTab && discoverState.loading && !discoverState.data) {
    bodyHtml = '<div class="radar-empty"><p>Scanning live announcements, Steam Upcoming &amp; IGDB TBA…</p></div>';
  } else if (isDiscoverTab && discoverState.error && !discoverState.data) {
    bodyHtml = `<div class="radar-empty"><p class="err">${esc(discoverState.error)}</p><button type="button" class="btn" id="discoverRetryBtn">Try again</button></div>`;
  } else if (isWatchlistTab && !rawList.length) {
    bodyHtml = `<div class="radar-empty">
      <h3>Your Radar Watchlist is empty</h3>
      <p>Click <b>👁 Watch</b> on any Radar or Discover card to save TBA and unreleased games here without cluttering your production Backlog.</p>
      <button type="button" class="btn primary" id="watchGoDiscoverBtn">✨ Browse Discover &amp; TBA</button>
    </div>`;
  } else if (isIgdbOnlyTab && radarState.loading && !radarState.data) {
    bodyHtml = '<div class="radar-empty"><p>Scanning IGDB for hyped releases…</p></div>';
  } else if (isIgdbOnlyTab && radarState.error && !radarState.data) {
    bodyHtml = `<div class="radar-empty"><p class="err">${esc(radarState.error)}</p><button type="button" class="btn" id="radarRetryBtn">Try again</button></div>`;
  } else if (!rawList.length) {
    bodyHtml = '<div class="radar-empty"><p>No games match this platform filter / window.</p></div>';
  } else if (isDiscoverTab) {
    bodyHtml = `<div class="radar-grid sz-${radarState.size}">${rawList.map(renderCard).join('')}</div>`;
  } else if (radarState.sort === 'month') {
    const groups = new Map();
    rawList.sort(byDate).forEach((item) => {
      const key = item.releaseDate ? item.releaseDate.slice(0, 7) : 'TBA';
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(item);
    });
    const keys = [...groups.keys()].sort((a, b) => {
      if (a === 'TBA') return 1;
      if (b === 'TBA') return -1;
      return a.localeCompare(b) * dir;
    });
    bodyHtml = keys.map((k) => {
      const items = groups.get(k);
      return `<section class="radar-month-sec">
        <div class="radar-month-head">
          <h3>${esc(radarMonthLabel(k))}</h3>
          <span>${items.length} ${items.length === 1 ? 'game' : 'games'}</span>
        </div>
        <div class="radar-grid sz-${radarState.size}">${items.map(renderCard).join('')}</div>
      </section>`;
    }).join('');
  } else {
    rawList.sort(radarState.sort === 'date' ? byDate : byHype);
    bodyHtml = `<div class="radar-grid sz-${radarState.size}">${rawList.map(renderCard).join('')}</div>`;
  }

  const watchCount = Array.isArray(state.radarWatchlist) ? state.radarWatchlist.length : 0;
  const dCounts = (discoverState.data && discoverState.data.counts) || { announced: 0, steam: 0, igdbTba: 0 };
  const discSrcBar = isDiscoverTab ? `<div class="seg" role="group" aria-label="Discovery source">
    <button type="button" class="${discoverState.srcFilter === 'all' ? 'on' : ''}" data-disc-src="all">ALL</button>
    <button type="button" class="${discoverState.srcFilter === 'announced' ? 'on' : ''}" data-disc-src="announced">JUST ANNOUNCED (${dCounts.announced})</button>
    <button type="button" class="${discoverState.srcFilter === 'steam' ? 'on' : ''}" data-disc-src="steam">STEAM UPCOMING (${dCounts.steam})</button>
    <button type="button" class="${discoverState.srcFilter === 'igdb_tba' ? 'on' : ''}" data-disc-src="igdb_tba">IGDB TBA (${dCounts.igdbTba})</button>
  </div>` : '';

  root.innerHTML = `<div class="radar-page" data-plat="${esc(isUpdatesTab ? 'all' : platRule.id)}">
    <div class="radar-head">
      <div class="radar-head-left">
        <h2>Game Radar${!isUpdatesTab && platRule.short ? `<span class="radar-plat-tag">${esc(platRule.short)}</span>` : ''}</h2>
        <div class="seg" role="tablist">
          <button type="button" class="${radarState.tab === 'upcoming' ? 'on' : ''}" data-rad-tab="upcoming">UPCOMING HYPE</button>
          <button type="button" class="${radarState.tab === 'trending' ? 'on' : ''}" data-rad-tab="trending">TRENDING RECENT</button>
          <button type="button" class="${radarState.tab === 'discover' ? 'on' : ''}" data-rad-tab="discover">✨ DISCOVER &amp; TBA</button>
          <button type="button" class="${radarState.tab === 'watchlist' ? 'on' : ''}" data-rad-tab="watchlist">👁 WATCHLIST${watchCount ? ` (${watchCount})` : ''}</button>
          <button type="button" class="${radarState.tab === 'updates' ? 'on' : ''}" data-rad-tab="updates">⚡ UPDATES &amp; EVENTS</button>
        </div>
        ${radarState.tab === 'upcoming' ? `<div class="seg" role="group" aria-label="Time window">
          <button type="button" class="${radarState.days === 30 ? 'on' : ''}" data-rad-days="30">30D</button>
          <button type="button" class="${radarState.days === 120 ? 'on' : ''}" data-rad-days="120">4 MO</button>
          <button type="button" class="${radarState.days === 365 ? 'on' : ''}" data-rad-days="365">1 YR</button>
        </div>` : ''}
        ${discSrcBar}
      </div>
      ${isUpdatesTab ? '' : `<div class="radar-head-right">
        ${isDiscoverTab ? '' : `<div class="seg" role="group" aria-label="Sort Radar">
          <button type="button" class="${radarState.sort === 'month' ? 'on' : ''}" data-rad-sort="month">BY MONTH</button>
          <button type="button" class="${radarState.sort === 'date' ? 'on' : ''}" data-rad-sort="date">BY DATE</button>
          <button type="button" class="${radarState.sort === 'hype' ? 'on' : ''}" data-rad-sort="hype">BY HYPE</button>
        </div>`}
        <div class="seg" role="group" aria-label="Poster size">
          <button type="button" class="${radarState.size === 's' ? 'on' : ''}" data-rad-size="s" title="Small posters">S</button>
          <button type="button" class="${radarState.size === 'm' ? 'on' : ''}" data-rad-size="m" title="Medium posters">M</button>
          <button type="button" class="${radarState.size === 'l' ? 'on' : ''}" data-rad-size="l" title="Large posters">L</button>
        </div>
        ${isWatchlistTab
          ? `<button type="button" class="btn" id="watchRefreshBtn" ${discoverState.refreshingWatch || !watchCount ? 'disabled' : ''}>${discoverState.refreshingWatch ? 'Checking…' : '↻ Check Dates'}</button>`
          : (isDiscoverTab
            ? `<button type="button" class="btn" id="discoverRefreshBtn" ${discoverState.loading ? 'disabled' : ''}>${discoverState.loading ? 'Scanning…' : '↻ Scan Now'}</button>`
            : `<button type="button" class="btn" id="radarRefreshBtn" ${radarState.loading ? 'disabled' : ''}>${radarState.loading ? 'Scanning…' : '↻ Refresh'}</button>`)}
      </div>`}
    </div>
    ${isUpdatesTab ? '' : `<div class="radar-filters">
      ${RADAR_PLAT_FILTERS.map((f) => `<button type="button" class="qpill radar-plat-pill${radarState.plat === f.id ? ' on' : ''}" style="--pf-c:${f.color}" data-rad-plat="${f.id}"><span class="radar-plat-dot"></span>${esc(f.label)}</button>`).join('')}
      <span class="muted small" style="margin-left:auto">Click poster to peek · 👁 Watchlist · 📅 Calendar · 🔗 Share</span>
    </div>`}
    ${bodyHtml}
  </div>`;

  if ($('radarRefreshBtn')) $('radarRefreshBtn').onclick = () => loadRadar(true);
  if ($('radarRetryBtn')) $('radarRetryBtn').onclick = () => loadRadar(true);
  if ($('discoverRefreshBtn')) $('discoverRefreshBtn').onclick = () => loadDiscover(true);
  if ($('discoverRetryBtn')) $('discoverRetryBtn').onclick = () => loadDiscover(true);
  if ($('watchRefreshBtn')) $('watchRefreshBtn').onclick = () => refreshWatchlistDates();
  if ($('watchGoDiscoverBtn')) $('watchGoDiscoverBtn').onclick = () => { radarState.tab = 'discover'; renderRadar(); };
  root.querySelectorAll('[data-disc-src]').forEach((b) => {
    b.onclick = () => { discoverState.srcFilter = b.dataset.discSrc; renderRadar(); };
  });
  root.querySelectorAll('[data-rad-tab]').forEach((b) => {
    b.onclick = () => { radarState.tab = b.dataset.radTab; renderRadar(); };
  });
  root.querySelectorAll('[data-rad-days]').forEach((b) => {
    b.onclick = () => {
      radarState.days = +b.dataset.radDays;
      try { localStorage.setItem('chl_radar_days', String(radarState.days)); } catch (e) {}
      loadRadar(false);
    };
  });
  root.querySelectorAll('[data-rad-plat]').forEach((b) => {
    b.onclick = () => {
      radarState.plat = b.dataset.radPlat;
      try { localStorage.setItem('chl_radar_plat', radarState.plat); } catch (e) {}
      renderRadar();
    };
  });
  root.querySelectorAll('[data-rad-sort]').forEach((b) => {
    b.onclick = () => {
      radarState.sort = b.dataset.radSort;
      try { localStorage.setItem('chl_radar_sort', radarState.sort); } catch (e) {}
      renderRadar();
    };
  });
  root.querySelectorAll('[data-rad-size]').forEach((b) => {
    b.onclick = () => {
      radarState.size = b.dataset.radSize;
      try { localStorage.setItem('chl_radar_size', radarState.size); } catch (e) {}
      renderRadar();
    };
  });
  root.querySelectorAll('[data-rad-open]').forEach((b) => {
    b.onclick = () => openDetail(b.dataset.radOpen);
  });
  root.querySelectorAll('[data-rad-add]').forEach((b) => {
    b.onclick = () => { const it = byKey.get(b.dataset.radAdd); if (it) addCardFromRadar(it, b.dataset.radStage, b); };
  });
  root.querySelectorAll('[data-rad-watch]').forEach((b) => {
    b.onclick = () => { const it = byKey.get(b.dataset.radWatch); if (it) toggleRadarWatchlist(it); };
  });
  root.querySelectorAll('[data-rad-cal]').forEach((b) => {
    b.onclick = () => { const it = byKey.get(b.dataset.radCal); if (it) toggleReleaseWatch(it); };
  });
  root.querySelectorAll('[data-rad-share]').forEach((b) => {
    b.onclick = () => { const it = byKey.get(b.dataset.radShare); if (it) shareRadarGame(it); };
  });
  root.querySelectorAll('[data-rad-peek]').forEach((b) => {
    b.onclick = () => { const it = byKey.get(b.dataset.radPeek); if (it) openRadarPeek(it); };
  });

  // Wire Updates & Events + Official Steam Feed controls
  if ($('radNewEvtBtn')) $('radNewEvtBtn').onclick = () => { steamFeedState.showForm = !steamFeedState.showForm; steamFeedState.prefill = null; renderRadar(); };
  if ($('revCancel')) $('revCancel').onclick = () => { steamFeedState.showForm = false; steamFeedState.prefill = null; renderRadar(); };
  if ($('radEvtForm')) $('radEvtForm').onsubmit = (e) => {
    e.preventDefault();
    const game = $('revGame').value.trim();
    const title = $('revTitle').value.trim();
    const date = $('revDate').value.trim();
    if (!title || !date) return;
    state.radarEvents = Array.isArray(state.radarEvents) ? state.radarEvents : [];
    state.radarEvents.push({
      id: 'ev_' + Date.now().toString(36),
      game,
      title,
      date,
      kind: $('revKind').value || 'update',
      url: $('revUrl').value.trim(),
      notes: $('revNotes').value.trim(),
      onCalendar: $('revCal').checked
    });
    steamFeedState.showForm = false;
    steamFeedState.prefill = null;
    save(true); renderRadar();
    toast(`Tracked "${game ? game + ' — ' : ''}${title}" (${date})`);
  };
  root.querySelectorAll('[data-rev-cal]').forEach((b) => {
    b.onclick = () => {
      const ev = (state.radarEvents || []).find((x) => x.id === b.dataset.revCal); if (!ev) return;
      ev.onCalendar = ev.onCalendar === false;
      save(true); renderRadar();
      toast(ev.onCalendar ? 'Shown on Calendar & Home' : 'Hidden from Calendar');
    };
  });
  root.querySelectorAll('[data-rev-share]').forEach((b) => {
    b.onclick = () => {
      const ev = (state.radarEvents || []).find((x) => x.id === b.dataset.revShare); if (!ev) return;
      const name = `${ev.game ? ev.game + ' — ' : ''}${ev.title || 'Update'}`;
      let line = name;
      if (ev.date) {
        const diff = Math.round((new Date(ev.date + 'T00:00:00') - new Date(todayIso() + 'T00:00:00')) / 86400000);
        if (diff === 0) line = `${name} is dropping today`;
        else if (diff === 1) line = `${name} is dropping in 1 day`;
        else if (diff > 1 && diff <= 30) line = `${name} is dropping in ${diff} days`;
        else line = `${name} is dropping on ${formatDmy(ev.date)}`;
      }
      const txt = ev.url && safeUrl(ev.url) ? `${line}\n${ev.url}` : line;
      navigator.clipboard.writeText(txt).then(() => toast('Copied update share message for Discord!')).catch(() => toast('Could not access clipboard'));
    };
  });
  root.querySelectorAll('[data-rev-del]').forEach((b) => {
    b.onclick = () => {
      state.radarEvents = (state.radarEvents || []).filter((x) => x.id !== b.dataset.revDel);
      save(true); renderRadar(); toast('Removed tracked update');
    };
  });
  const doSteamSearch = async () => {
    const q = ($('radSteamQ') ? $('radSteamQ').value : '').trim();
    steamFeedState.searchQ = q;
    if (q.length < 2) { steamFeedState.searchRes = []; renderRadar(); return; }
    steamFeedState.searching = true; renderRadar();
    try {
      const r = await api('/api/steam/search?q=' + encodeURIComponent(q));
      steamFeedState.searchRes = Array.isArray(r.results) ? r.results : [];
    } catch (e) { toast(e.message || 'Steam search failed'); }
    steamFeedState.searching = false; renderRadar();
  };
  if ($('radSteamSearchBtn')) $('radSteamSearchBtn').onclick = doSteamSearch;
  if ($('radSteamQ')) $('radSteamQ').onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); doSteamSearch(); } };
  if ($('radSteamRefBtn')) $('radSteamRefBtn').onclick = () => loadSteamFeed(true);
  root.querySelectorAll('[data-sw-add]').forEach((b) => {
    b.onclick = () => {
      const appId = +b.dataset.swAdd; const name = b.dataset.swName || '';
      if (!appId) return;
      state.steamWatches = Array.isArray(state.steamWatches) ? state.steamWatches : [];
      if (!state.steamWatches.some((w) => w.appId === appId)) state.steamWatches.push({ appId, name });
      steamFeedState.searchRes = []; steamFeedState.searchQ = '';
      save(true); loadSteamFeed(true);
      toast(`Watching official Steam updates for "${name}"`);
    };
  });
  root.querySelectorAll('[data-sw-del]').forEach((b) => {
    b.onclick = () => {
      const appId = +b.dataset.swDel;
      state.steamWatches = (state.steamWatches || []).filter((w) => w.appId !== appId);
      steamFeedState.loadedKey = '';
      save(true);
      if (state.steamWatches.length) loadSteamFeed(true); else { steamFeedState.items = []; renderRadar(); }
    };
  });
  root.querySelectorAll('[data-sn-share]').forEach((b) => {
    b.onclick = () => {
      const it = steamFeedState.items[+b.dataset.snShare]; if (!it) return;
      const w = (state.steamWatches || []).find((x) => x.appId === it.appId);
      const prefix = w && w.name ? `${w.name} — ` : '';
      const txt = it.url ? `${prefix}${it.title}\n${it.url}` : `${prefix}${it.title}`;
      navigator.clipboard.writeText(txt).then(() => toast('Copied Steam announcement for Discord!')).catch(() => toast('Could not access clipboard'));
    };
  });
  root.querySelectorAll('[data-sn-pin]').forEach((b) => {
    b.onclick = () => {
      const it = steamFeedState.items[+b.dataset.snPin]; if (!it) return;
      const w = (state.steamWatches || []).find((x) => x.appId === it.appId);
      steamFeedState.prefill = { game: (w && w.name) || '', title: it.title, date: it.dateIso || todayIso(), kind: 'update', url: it.url || '', notes: it.snippet || '' };
      steamFeedState.showForm = true;
      renderRadar();
    };
  });
}

// ------------------------------------------------------------------ Sibling / Part Links inside Game Editor
function renderSiblings(g) {
  const bar = $('dSiblings');
  if (!bar) return;
  const norm = (s) => String(s || '').trim().toLowerCase();
  const sibs = state.games.filter((x) => {
    if (g.igdbId && x.igdbId && x.igdbId === g.igdbId) return true;
    return norm(x.name) && norm(x.name) === norm(g.name);
  }).sort((a, b) => (a.part || 0) - (b.part || 0));
  if (sibs.length < 2) { bar.classList.add('hidden'); bar.innerHTML = ''; return; }
  bar.classList.remove('hidden');
  bar.innerHTML = `<span class="sib-lbl">Related Parts / Formats</span>` + sibs.map((x) => {
    const st = STAGES.find((s) => s.id === x.stage) || STAGES[0];
    const fmts = PL.gameFormats(x).map((fid) => (formatById(fid) || {}).short || fid.toUpperCase()).join('/');
    const lbl = [x.part > 0 ? `PT ${x.part}` : '', fmts, x.stage].filter(Boolean).join(' · ');
    return `<button type="button" class="sib-chip${x.id === g.id ? ' cur' : ''}" data-sib-id="${esc(x.id)}" ${x.id === g.id ? 'disabled' : ''}><span class="sib-dot" style="background:${st.color}"></span>${esc(lbl || x.name)}</button>`;
  }).join('');
  bar.querySelectorAll('[data-sib-id]').forEach((b) => {
    b.onclick = () => { if (b.dataset.sibId !== openId) openDetail(b.dataset.sibId); };
  });
}

// ------------------------------------------------------------------ Global Command Palette (Ctrl+K)
let cmdIdx = 0, cmdItems = [];
function openCmdPalette() {
  openModal('cmdModal');
  const inp = $('cmdInput');
  inp.value = '';
  cmdIdx = 0;
  renderCmdList('');
  setTimeout(() => inp.focus(), 10);
}
function renderCmdList(q) {
  const s = (q || '').trim().toLowerCase();
  const nav = [
    { label: 'Go to Home', sub: 'Page', run: () => { view = 'home'; renderBoard(); } },
    { label: 'Go to Board', sub: 'Page', run: () => { view = 'board'; renderBoard(); } },
    { label: 'Go to Calendar', sub: 'Page', run: () => { view = 'calendar'; renderBoard(); } },
    { label: 'Go to Stats', sub: 'Page', run: () => { view = 'stats'; renderBoard(); } },
    { label: 'Go to Journal', sub: 'Page', run: () => { view = 'journal'; renderBoard(); } },
    { label: 'Go to Scripts (Vocalscroll Studio)', sub: 'Page', run: () => openScriptsPage('') },
    { label: 'Go to Packaging (Thumbnails & Descriptions)', sub: 'Page', run: () => openThumbnailPage('', -1, 'thumb') },
    { label: 'Go to Game Radar', sub: 'Page', run: () => { view = 'radar'; renderBoard(); } },
    ...(appSettings.showHitList !== false ? [{ label: 'Go to Critical Hit List', sub: 'Page', run: () => { location.href = '/hitlist'; } }] : []),
    { label: '+ Add New Game', sub: 'Action', run: () => openAdd('Backlogged') },
    { label: '🎲 Pick Next Game to Play', sub: 'Action', run: () => openPickNext() },
    { label: '📝 YouTube Description Templates', sub: 'Packaging', run: () => openThumbnailPage('', -1, 'templates') },
    { label: 'Open Settings', sub: 'Action', run: () => openSettings() }
  ];
  const games = state.games.map((g) => ({
    label: g.name + (g.part > 0 ? ` (PT ${g.part})` : ''),
    sub: g.stage,
    color: (STAGES.find((x) => x.id === g.stage) || STAGES[0]).color,
    run: () => openDetail(g.id)
  }));
  const all = s ? [...games, ...nav].filter((x) => x.label.toLowerCase().includes(s) || x.sub.toLowerCase().includes(s)) : [...nav.slice(0, 8), ...games.slice(0, 8)];
  cmdItems = all.slice(0, 14);
  if (cmdIdx >= cmdItems.length) cmdIdx = 0;
  const list = $('cmdList');
  list.innerHTML = cmdItems.length ? cmdItems.map((it, i) => `<button type="button" class="cmd-item${i === cmdIdx ? ' on' : ''}" data-cmd-i="${i}">
    <span class="cmd-item-l">${it.color ? `<span class="sib-dot" style="background:${it.color}"></span>` : ''}<span class="cmd-item-t">${esc(it.label)}</span></span>
    <span class="cmd-item-s">${esc(it.sub)}</span>
  </button>`).join('') : '<div class="muted small" style="padding:14px;text-align:center">No matching games or commands.</div>';
  list.querySelectorAll('[data-cmd-i]').forEach((b) => {
    b.onclick = () => { const it = cmdItems[+b.dataset.cmdI]; closeModal('cmdModal'); if (it) it.run(); };
  });
}
if ($('cmdInput')) {
  $('cmdInput').addEventListener('input', (e) => { cmdIdx = 0; renderCmdList(e.target.value); });
  $('cmdInput').addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); if (cmdItems.length) { cmdIdx = (cmdIdx + 1) % cmdItems.length; renderCmdList($('cmdInput').value); } }
    else if (e.key === 'ArrowUp') { e.preventDefault(); if (cmdItems.length) { cmdIdx = (cmdIdx - 1 + cmdItems.length) % cmdItems.length; renderCmdList($('cmdInput').value); } }
    else if (e.key === 'Enter') { e.preventDefault(); const it = cmdItems[cmdIdx]; closeModal('cmdModal'); if (it) it.run(); }
  });
}

// ------------------------------------------------------------------ v2.6: YouTube Description Templates Studio & Per-Game Builder
const DEFAULT_YT_TEMPLATES = [
  {
    id: 'chl-default',
    name: 'Critical Hit List',
    intro: 'Welcome to Critical Hit List — today we\'re diving into {game}!',
    music: '@Mewmore\nBattle Factory (Pokémon Platinum Remix) [https://www.youtube.com/watch?v=4f7S2hDikFY]',
    sfx: 'My SFX Folder\nEpidemic Sounds',
    links: '',
    hashtags: '#gameplay #gaming #gamingvideos #youtube #gamer #criticalhitlist #review #gamingreview #funny'
  },
  {
    id: 'general-default',
    name: 'General Video',
    intro: '{title}',
    music: '',
    sfx: 'My SFX Folder\nEpidemic Sounds',
    links: '',
    hashtags: '#gameplay #gaming #gamingvideos #youtube #gamer #funny'
  }
];
const DEFAULT_YT_CREDITS = [
  { id: 'cr-mewmore', label: '@Mewmore', text: '@Mewmore', target: 'music' },
  { id: 'cr-mysfx', label: 'My SFX Folder', text: 'My SFX Folder', target: 'sfx' },
  { id: 'cr-epi', label: 'Epidemic Sounds', text: 'Epidemic Sounds', target: 'sfx' }
];

function ytTemplatesOf() {
  if (!Array.isArray(state.ytDescTemplates) || !state.ytDescTemplates.length) {
    state.ytDescTemplates = DEFAULT_YT_TEMPLATES.map((t) => ({ ...t }));
  }
  return state.ytDescTemplates;
}
function ytCreditsOf() {
  if (!Array.isArray(state.ytCreditPresets) || !state.ytCreditPresets.length) {
    state.ytCreditPresets = DEFAULT_YT_CREDITS.map((c) => ({ ...c }));
  }
  return state.ytCreditPresets;
}
function formatYtTrackLine(label, url) {
  const l = String(label || '').trim();
  const u = String(url || '').trim();
  if (l && u) return `${l} [${u}]`;
  return l || u;
}
function normalizeYtTags(...raws) {
  const seen = new Set();
  const out = [];
  raws.forEach((raw) => {
    String(raw || '').split(/[\s,]+/).forEach((tok) => {
      const clean = tok.replace(/^#+/, '').replace(/[^\p{L}\p{N}_]/gu, '').toLowerCase();
      if (!clean || seen.has(clean)) return;
      seen.add(clean);
      out.push('#' + clean);
    });
  });
  return out.join(' ');
}
function resolveYtPlaceholders(text, g) {
  if (!text || !g) return String(text || '');
  const p = planOf(g);
  const winTitle = (p.chosen >= 0 && p.titles[p.chosen]) || p.titles.find(Boolean) || g.name || '';
  const fmts = PL.gameFormats(g).map((fid) => (formatById(fid) || {}).label || fid).join(' / ');
  const map = {
    '{title}': winTitle,
    '{game}': g.name || '',
    '{studio}': studioOf(g) || '',
    '{platform}': P.label(g.playedOn, 'full') || (g.platforms && g.platforms[0]) || '',
    '{year}': yearOf(g) || '',
    '{format}': fmts,
    '{part}': g.part > 0 ? `Part ${g.part}` : ''
  };
  let out = String(text);
  Object.entries(map).forEach(([k, v]) => { out = out.split(k).join(v); });
  return out;
}
function assembleYtDesc(tpl, perGame, g) {
  const t = tpl || ytTemplatesOf()[0];
  const pg = perGame || {};
  const blocks = [];
  const introRaw = (pg.intro && pg.intro.trim()) ? pg.intro : (t.intro || '');
  const intro = resolveYtPlaceholders(introRaw, g).trim();
  if (intro) blocks.push(intro);

  const musicParts = [t.music, pg.extraMusic].map((s) => String(s || '').trim()).filter(Boolean);
  if (musicParts.length) blocks.push('---\nMusic included:\n' + musicParts.join('\n'));

  const sfx = String(t.sfx || '').trim();
  if (sfx) blocks.push('---\nSFX:\n' + sfx);

  const linkParts = [t.links, pg.extraLinks].map((s) => String(s || '').trim()).filter(Boolean);
  if (linkParts.length) blocks.push('---\nLinks:\n' + linkParts.join('\n'));

  const tags = normalizeYtTags(pg.extraTags, t.hashtags);
  if (tags) blocks.push(tags);

  return blocks.join('\n\n');
}
function renderYtPreviewHtml(text) {
  const safe = esc(text || '');
  return safe
    .replace(/^---$/gm, '<span class="ytd-hl-div">---</span>')
    .replace(/\[(https?:\/\/[^\]]+)\]/g, (m, url) => {
      const short = url.replace(/^https?:\/\/(www\.)?/, '').slice(0, 42) + (url.length > 50 ? '…' : '');
      return `<span class="ytd-hl-link" title="${url}">▶ ${short}</span>`;
    })
    .replace(/(^|\s)(@[A-Za-z0-9._-]{2,})/g, '$1<span class="ytd-hl-mention">$2</span>')
    .replace(/(^|\s)(#[\p{L}\p{N}_]+)/gu, '$1<span class="ytd-hl-tag">$2</span>');
}
function fillYtDesc(g) {
  const tpls = ytTemplatesOf();
  const gd = (g && g.ytDesc && typeof g.ytDesc === 'object') ? g.ytDesc : {};
  const tpl = tpls.find((t) => t.id === gd.templateId) || tpls[0];
  return assembleYtDesc(tpl, gd, g);
}

let activeYtTplId = '';
function renderYtTplStudio(hostEl) {
  const host = hostEl || $('pkgTplHost') || $('ytTplStudio'); if (!host) return;
  const tpls = ytTemplatesOf();
  const credits = ytCreditsOf();
  if (!tpls.some((t) => t.id === activeYtTplId)) activeYtTplId = tpls[0].id;
  const cur = tpls.find((t) => t.id === activeYtTplId) || tpls[0];
  const sampleGame = findGame(openId) || state.games[0] || { name: 'Hollow Knight: Silksong', developers: ['Team Cherry'], releaseDate: '2025-09-04', playedOn: 'pc', part: 1 };
  const previewText = assembleYtDesc(cur, null, sampleGame);
  const charCls = previewText.length > 5000 ? ' over' : (previewText.length > 4400 ? ' warn' : '');

  host.innerHTML = `
    <div class="ytd-bar">
      ${tpls.map((t) => `<button type="button" class="ytd-tpl-pill${t.id === cur.id ? ' on' : ''}" data-yt-pick="${esc(t.id)}">${esc(t.name || 'Untitled')}</button>`).join('')}
      <button type="button" class="btn" id="ytTplNew">+ New</button>
      <button type="button" class="btn" id="ytTplDup">Duplicate</button>
      ${tpls.length > 1 ? '<button type="button" class="btn danger" id="ytTplDel">Delete</button>' : ''}
    </div>

    <label>Template name<input id="ytTplName" class="field" value="${esc(cur.name || '')}" placeholder="e.g. Critical Hit List, Supercut…"></label>
    <label>Default intro <small>(optional — supports <code>{title}</code> <code>{game}</code> <code>{studio}</code> <code>{platform}</code> <code>{year}</code> <code>{format}</code> <code>{part}</code>)</small>
      <textarea id="ytTplIntro" class="field pl-notes" rows="2" placeholder="Optional default opening line…">${esc(cur.intro || '')}</textarea>
    </label>

    <label>Music included <small>(default tracks / @handles — YouTube turns <code>@Handle</code> and <code>[https://youtube.com/…]</code> into clickable pills)</small>
      <textarea id="ytTplMusic" class="field pl-notes" rows="3" placeholder="@Mewmore&#10;Battle Factory (Pokémon Platinum Remix) [https://www.youtube.com/watch?v=4f7S2hDikFY]">${esc(cur.music || '')}</textarea>
    </label>
    <div class="ytd-helper">
      <input id="ytAddTrackLbl" class="field grow" placeholder="Track / Artist or @Handle (e.g. Battle Factory Remix)">
      <input id="ytAddTrackUrl" class="field grow" placeholder="YouTube URL (optional, auto-wrapped in […])">
      <button type="button" class="btn" id="ytAddTrackBtn">+ Insert</button>
    </div>

    <div class="ytd-snippets">
      <span class="ytd-snip-lbl">Quick snippets:</span>
      ${credits.map((c) => `<span class="ytd-snip" data-snip-ins="${esc(c.id)}" title="Click to insert into ${c.target === 'sfx' ? 'SFX' : 'Music'}">${esc(c.label)}<button type="button" class="ytd-snip-x" data-snip-del="${esc(c.id)}" title="Remove snippet">✕</button></span>`).join('')}
      <button type="button" class="btn" id="ytSnipAddBtn" style="padding:3px 9px;font-size:11px">+ Save snippet</button>
    </div>

    <label>SFX &amp; standard credits <small>(reusable latter half — e.g. My SFX Folder, Epidemic Sounds)</small>
      <textarea id="ytTplSfx" class="field pl-notes" rows="2" placeholder="My SFX Folder&#10;Epidemic Sounds">${esc(cur.sfx || '')}</textarea>
    </label>

    <label>Attached videos / links <small>(optional — playlists, socials, previous episode links)</small>
      <textarea id="ytTplLinks" class="field pl-notes" rows="2" placeholder="Previous Episode [https://www.youtube.com/watch?v=…]">${esc(cur.links || '')}</textarea>
    </label>

    <label>Base hashtags <small>(space-separated, auto-deduplicated with per-game tags)</small>
      <input id="ytTplTags" class="field" value="${esc(cur.hashtags || '')}" placeholder="#gameplay #gaming #gamingvideos #youtube #criticalhitlist">
    </label>

    <div class="ytd-preview-wrap">
      <div class="ytd-preview-head">
        <span class="ytd-preview-lbl">Live YouTube Preview</span>
        <div class="row" style="margin:0;gap:8px">
          <span class="ytd-chars${charCls}" id="ytTplChars">${previewText.length} / 5,000</span>
          <button type="button" class="btn primary" id="ytTplCopy">Copy Template</button>
        </div>
      </div>
      <div class="ytd-preview" id="ytTplPreview">${renderYtPreviewHtml(previewText)}</div>
    </div>
  `;

  const refreshPrev = () => {
    const txt = assembleYtDesc(cur, null, sampleGame);
    if ($('ytTplPreview')) $('ytTplPreview').innerHTML = renderYtPreviewHtml(txt);
    if ($('ytTplChars')) {
      $('ytTplChars').textContent = `${txt.length} / 5,000`;
      $('ytTplChars').className = 'ytd-chars' + (txt.length > 5000 ? ' over' : (txt.length > 4400 ? ' warn' : ''));
    }
  };
  const bindFld = (id, key) => {
    const el = $(id); if (!el) return;
    el.addEventListener('input', () => { cur[key] = el.value; save(false); refreshPrev(); if (key === 'name') { const pill = host.querySelector(`[data-yt-pick="${cur.id}"]`); if (pill) pill.textContent = el.value || 'Untitled'; } });
  };
  bindFld('ytTplName', 'name');
  bindFld('ytTplIntro', 'intro');
  bindFld('ytTplMusic', 'music');
  bindFld('ytTplSfx', 'sfx');
  bindFld('ytTplLinks', 'links');
  bindFld('ytTplTags', 'hashtags');

  host.querySelectorAll('[data-yt-pick]').forEach((b) => { b.onclick = () => { activeYtTplId = b.dataset.ytPick; renderYtTplStudio(); }; });
  $('ytTplNew').onclick = () => {
    const nt = { id: 'yt_' + Date.now().toString(36), name: 'New Template', intro: '', music: '', sfx: 'My SFX Folder\nEpidemic Sounds', links: '', hashtags: '#gameplay #gaming #youtube' };
    tpls.push(nt); activeYtTplId = nt.id; save(true); renderYtTplStudio();
  };
  $('ytTplDup').onclick = () => {
    const nt = { ...cur, id: 'yt_' + Date.now().toString(36), name: (cur.name || 'Template') + ' Copy' };
    tpls.push(nt); activeYtTplId = nt.id; save(true); renderYtTplStudio();
  };
  if ($('ytTplDel')) $('ytTplDel').onclick = () => {
    if (tpls.length <= 1) return;
    state.ytDescTemplates = tpls.filter((t) => t.id !== cur.id);
    activeYtTplId = state.ytDescTemplates[0].id;
    save(true); renderYtTplStudio(); toast('Template deleted');
  };
  $('ytAddTrackBtn').onclick = () => {
    const line = formatYtTrackLine($('ytAddTrackLbl').value, $('ytAddTrackUrl').value);
    if (!line) return;
    cur.music = cur.music ? (cur.music.trimEnd() + '\n' + line) : line;
    $('ytTplMusic').value = cur.music;
    $('ytAddTrackLbl').value = ''; $('ytAddTrackUrl').value = '';
    save(false); refreshPrev();
  };
  host.querySelectorAll('[data-snip-ins]').forEach((el) => {
    el.onclick = (e) => {
      if (e.target && e.target.closest && e.target.closest('[data-snip-del]')) return;
      const sn = credits.find((c) => c.id === el.dataset.snipIns); if (!sn) return;
      const key = sn.target === 'sfx' ? 'sfx' : 'music';
      cur[key] = cur[key] ? (cur[key].trimEnd() + '\n' + sn.text) : sn.text;
      const ta = $(key === 'sfx' ? 'ytTplSfx' : 'ytTplMusic'); if (ta) ta.value = cur[key];
      save(false); refreshPrev();
    };
  });
  host.querySelectorAll('[data-snip-del]').forEach((b) => {
    b.onclick = (e) => {
      e.stopPropagation();
      state.ytCreditPresets = credits.filter((c) => c.id !== b.dataset.snipDel);
      save(true); renderYtTplStudio();
    };
  });
  $('ytSnipAddBtn').onclick = () => {
    const txt = ($('ytAddTrackLbl').value || '').trim();
    const url = ($('ytAddTrackUrl').value || '').trim();
    const line = formatYtTrackLine(txt, url);
    if (!line) { toast('Type a credit/handle or track + URL in the box above first, then click + Save snippet.'); return; }
    credits.push({ id: 'cr_' + Date.now().toString(36), label: (txt || line).slice(0, 28), text: line, target: 'music' });
    $('ytAddTrackLbl').value = ''; $('ytAddTrackUrl').value = '';
    save(true); renderYtTplStudio(); toast('Saved quick snippet');
  };
  $('ytTplCopy').onclick = () => {
    const txt = assembleYtDesc(cur, null, sampleGame);
    navigator.clipboard.writeText(txt).then(() => toast('Template description copied!')).catch(() => toast('Could not access clipboard'));
  };
}

function renderGameYtDesc(g, hostEl) {
  const host = hostEl || $('pkgDescHost') || $('plDescBody'); if (!host || !g) return;
  const tpls = ytTemplatesOf();
  const credits = ytCreditsOf();
  if (!g.ytDesc || typeof g.ytDesc !== 'object') g.ytDesc = { templateId: tpls[0].id, intro: '', extraMusic: '', extraLinks: '', extraTags: '' };
  const gd = g.ytDesc;
  if (!tpls.some((t) => t.id === gd.templateId)) gd.templateId = tpls[0].id;
  const curTpl = () => tpls.find((t) => t.id === gd.templateId) || tpls[0];
  const fullText = () => assembleYtDesc(curTpl(), gd, g);
  const txt0 = fullText();
  const charCls = txt0.length > 5000 ? ' over' : (txt0.length > 4400 ? ' warn' : '');
  if ($('plDescSum')) $('plDescSum').textContent = (gd.intro || gd.extraMusic || gd.extraTags) ? curTpl().name : 'template ready';

  host.innerHTML = `
    <div class="ytd-builder">
      <div class="ytd-bar" style="justify-content:space-between">
        <label class="inline" style="margin:0">Template
          <select id="gYtTpl" class="field">${tpls.map((t) => `<option value="${esc(t.id)}"${t.id === gd.templateId ? ' selected' : ''}>${esc(t.name)}</option>`).join('')}</select>
        </label>
        <button type="button" class="btn" id="gYtManageTpls">⚙ Manage Templates</button>
      </div>

      <label>Video intro / blurb <small>(unique top half for this video — leave blank to use template intro)</small>
        <textarea id="gYtIntro" class="field pl-notes" rows="3" placeholder="Welcome to episode 1 of Critical Hit List…">${esc(gd.intro || '')}</textarea>
      </label>

      <label>Video-specific music / tracks <small>(appended to Music included)</small>
        <textarea id="gYtMusic" class="field pl-notes" rows="2" placeholder="Silksong OST - Red Maiden&#10;Track Name [https://www.youtube.com/watch?v=…]">${esc(gd.extraMusic || '')}</textarea>
      </label>
      <div class="ytd-helper">
        <input id="gYtTrkLbl" class="field grow" placeholder="Track / Artist or @Handle">
        <input id="gYtTrkUrl" class="field grow" placeholder="YouTube URL (optional)">
        <button type="button" class="btn" id="gYtTrkAdd">+ Insert</button>
      </div>
      ${credits.length ? `<div class="ytd-snippets"><span class="ytd-snip-lbl">Quick insert:</span>${credits.map((c) => `<button type="button" class="ytd-snip" data-g-snip="${esc(c.id)}">+ ${esc(c.label)}</button>`).join('')}</div>` : ''}

      <label>Attached videos / links <small>(optional, for this video)</small>
        <input id="gYtLinks" class="field" value="${esc(gd.extraLinks || '')}" placeholder="Watch Part 1 [https://www.youtube.com/watch?v=…]">
      </label>

      <div class="ytd-helper">
        <input id="gYtTags" class="field grow" value="${esc(gd.extraTags || '')}" placeholder="Game-specific hashtags (e.g. #silksong #hollowknight #soulslike)">
        <button type="button" class="btn" id="gYtAutoTags" title="Suggest hashtags from this game's title, studio, and genres">+ Auto tags</button>
      </div>

      <div class="ytd-preview-wrap">
        <div class="ytd-preview-head">
          <span class="ytd-preview-lbl">Final YouTube Description</span>
          <div class="row" style="margin:0;gap:8px">
            <span class="ytd-chars${charCls}" id="gYtChars">${txt0.length} / 5,000</span>
            <button type="button" class="btn primary" id="gYtCopyBtn">Copy YouTube Description</button>
          </div>
        </div>
        <div class="ytd-preview" id="gYtPreview">${renderYtPreviewHtml(txt0)}</div>
      </div>
    </div>
  `;

  const update = () => {
    const t = fullText();
    if ($('gYtPreview')) $('gYtPreview').innerHTML = renderYtPreviewHtml(t);
    if ($('gYtChars')) {
      $('gYtChars').textContent = `${t.length} / 5,000`;
      $('gYtChars').className = 'ytd-chars' + (t.length > 5000 ? ' over' : (t.length > 4400 ? ' warn' : ''));
    }
    if ($('plDescSum')) $('plDescSum').textContent = (gd.intro || gd.extraMusic || gd.extraTags) ? curTpl().name : 'template ready';
    touch(g);
  };
  $('gYtTpl').onchange = () => { gd.templateId = $('gYtTpl').value; update(); };
  $('gYtIntro').oninput = () => { gd.intro = $('gYtIntro').value; update(); };
  $('gYtMusic').oninput = () => { gd.extraMusic = $('gYtMusic').value; update(); };
  $('gYtLinks').oninput = () => { gd.extraLinks = $('gYtLinks').value; update(); };
  $('gYtTags').oninput = () => { gd.extraTags = $('gYtTags').value; update(); };
  $('gYtTrkAdd').onclick = () => {
    const line = formatYtTrackLine($('gYtTrkLbl').value, $('gYtTrkUrl').value);
    if (!line) return;
    gd.extraMusic = gd.extraMusic ? (gd.extraMusic.trimEnd() + '\n' + line) : line;
    $('gYtMusic').value = gd.extraMusic;
    $('gYtTrkLbl').value = ''; $('gYtTrkUrl').value = '';
    update();
  };
  host.querySelectorAll('[data-g-snip]').forEach((b) => {
    b.onclick = () => {
      const sn = credits.find((c) => c.id === b.dataset.gSnip); if (!sn) return;
      gd.extraMusic = gd.extraMusic ? (gd.extraMusic.trimEnd() + '\n' + sn.text) : sn.text;
      $('gYtMusic').value = gd.extraMusic;
      update();
    };
  });
  $('gYtAutoTags').onclick = () => {
    const slug = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    const sug = [slug(g.name), ...(g.developers || []).slice(0, 1).map(slug), ...(g.genres || []).slice(0, 2).map(slug), slug(g.series)].filter((x) => x.length >= 2).map((x) => '#' + x);
    gd.extraTags = normalizeYtTags(gd.extraTags, sug.join(' '));
    $('gYtTags').value = gd.extraTags;
    update();
  };
  $('gYtManageTpls').onclick = () => { tcState.pkgTab = 'templates'; renderThumbnailPage(); };
  $('gYtCopyBtn').onclick = () => {
    navigator.clipboard.writeText(fullText()).then(() => toast('YouTube description copied to clipboard!')).catch(() => toast('Could not access clipboard'));
  };
}

if ($('plCopyDescBtn')) {
  $('plCopyDescBtn').onclick = () => {
    const g = findGame(openId); if (!g) return;
    const text = fillYtDesc(g);
    navigator.clipboard.writeText(text).then(() => toast('YouTube description copied to clipboard!')).catch(() => toast('Could not access clipboard'));
  };
}

// ------------------------------------------------------------------ v2.5: Export A/B Thumbnail Poll PNG
async function exportAbPollPng(g) {
  const p = planOf(g);
  const thumbs = p.thumbs.map((src, i) => ({ src: safeUrl(src), idx: i })).filter((x) => x.src);
  if (!thumbs.length) { toast('Attach at least one thumbnail first.'); return; }
  const loadImg = (url) => new Promise((res) => {
    const im = new Image(); im.crossOrigin = 'anonymous';
    im.onload = () => res(im); im.onerror = () => res(null); im.src = url;
  });
  const imgs = (await Promise.all(thumbs.map((t) => loadImg(t.src)))).map((im, k) => ({ im, idx: thumbs[k].idx })).filter((x) => x.im);
  if (!imgs.length) { toast('Could not render thumbnail images.'); return; }

  const count = imgs.length;
  const pad = 28, gap = 22, headH = 68;
  const cardW = count === 1 ? 640 : (count === 2 ? 540 : 400);
  const cardH = Math.round(cardW * 9 / 16);
  const W = pad * 2 + cardW * count + gap * (count - 1);
  const H = headH + cardH + pad + 44;

  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const ctx = cv.getContext('2d');
  ctx.fillStyle = '#0f0f0f'; ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#f1f1f1'; ctx.font = '700 22px system-ui, Segoe UI, sans-serif';
  const titleTxt = (tcState.titleText || '').trim() || g.name || 'Thumbnail Poll';
  ctx.fillText(titleTxt.slice(0, 82), pad, 42);

  imgs.forEach(({ im, idx }, k) => {
    const x = pad + k * (cardW + gap);
    const y = headH;
    ctx.drawImage(im, x, y, cardW, cardH);
    ctx.strokeStyle = 'rgba(255,255,255,0.18)'; ctx.lineWidth = 2; ctx.strokeRect(x, y, cardW, cardH);
    // Label pill below each version
    ctx.fillStyle = '#ffc700'; ctx.font = '800 18px system-ui, Segoe UI, sans-serif';
    ctx.fillText(`VERSION ${idx + 1}`, x, y + cardH + 28);
  });

  const slug = String(g.name || 'poll').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'poll';
  const a = document.createElement('a');
  a.href = cv.toDataURL('image/png');
  a.download = `ab-poll-${slug}.png`;
  document.body.appendChild(a); a.click(); a.remove();
  toast(`Saved ab-poll-${slug}.png`);
}

// ------------------------------------------------------------------ v2.5: "What Should I Play Next?" Picker
const pickNextState = { own: '', fmt: '', maxH: 0, pickedId: '' };
function openPickNext() {
  renderPickNext();
  openModal('pickNextModal');
}
function renderPickNext() {
  const box = $('pickNextBody');
  if (!box) return;
  const pool = state.games.filter((g) => (g.stage === 'Backlogged' || g.stage === 'Planned') &&
    (!pickNextState.own || g.ownership === pickNextState.own) &&
    (!pickNextState.fmt || PL.gameFormats(g).includes(pickNextState.fmt)) &&
    (!pickNextState.maxH || ((g.ttb && (g.ttb.normally || g.ttb.hastily)) || 999) <= pickNextState.maxH)
  );
  const picked = pool.find((g) => g.id === pickNextState.pickedId) || null;
  const ownOpts = `<option value="">Any ownership</option>` + ownershipsOf().map((o) => `<option value="${esc(o.id)}"${pickNextState.own === o.id ? ' selected' : ''}>${esc(o.label)}</option>`).join('');
  const fmtOpts = `<option value="">Any format</option>` + formatsOf().map((f) => `<option value="${esc(f.id)}"${pickNextState.fmt === f.id ? ' selected' : ''}>${esc(f.label)}</option>`).join('');

  let resHtml = `<div class="muted small">Matches <b>${pool.length}</b> ${pool.length === 1 ? 'game' : 'games'} in Backlogged / Planned. Hit <b>Roll</b>!</div>`;
  if (picked) {
    const beat = picked.ttb && (picked.ttb.normally || picked.ttb.hastily || picked.ttb.completely);
    const artStyle = safeUrl(picked.cover) ? `style="background-image:${cssUrl(picked.cover)}"` : '';
    resHtml = `<div class="pn-card">
      <div class="pn-cover" ${artStyle}>${safeUrl(picked.cover) ? '' : esc((picked.name || '?')[0].toUpperCase())}</div>
      <div class="pn-info">
        <div class="pn-name">${esc(picked.name)}</div>
        <div class="muted small">${esc(studioOf(picked) || picked.stage)}${beat ? ` · ~${hrs(beat)} to beat` : ''}${picked.hype ? ' · ' + '🔥'.repeat(Math.min(5, Math.round(picked.hype))) : ''}</div>
        <div class="row" style="margin:6px 0 0">
          <button type="button" class="btn primary" id="pnStartRec">Move to Recording</button>
          <button type="button" class="btn" id="pnOpen">Open Game</button>
        </div>
      </div>
    </div>`;
  }

  box.innerHTML = `
    <div class="sheet-head"><h3>🎲 WHAT SHOULD I PLAY NEXT?</h3><button class="x" data-close>✕</button></div>
    <div class="pn-filters">
      <label>Ownership<select id="pnOwn" class="field">${ownOpts}</select></label>
      <label>Format<select id="pnFmt" class="field">${fmtOpts}</select></label>
      <label>Max Time-to-Beat<select id="pnMaxH" class="field">
        <option value="0"${pickNextState.maxH === 0 ? ' selected' : ''}>Any length</option>
        <option value="8"${pickNextState.maxH === 8 ? ' selected' : ''}>Short (≤ 8 hrs)</option>
        <option value="15"${pickNextState.maxH === 15 ? ' selected' : ''}>Medium (≤ 15 hrs)</option>
        <option value="30"${pickNextState.maxH === 30 ? ' selected' : ''}>Long (≤ 30 hrs)</option>
      </select></label>
    </div>
    <div class="pn-result">${resHtml}</div>
    <div class="row end" style="margin-top:14px">
      <span class="muted small" style="margin-right:auto">${pool.length} eligible ${pool.length === 1 ? 'game' : 'games'}</span>
      <button type="button" class="btn primary" id="pnRollBtn" ${pool.length ? '' : 'disabled'}>🎲 ROLL ${picked ? 'AGAIN' : ''}</button>
    </div>`;

  box.querySelector('[data-close]').onclick = () => closeModal('pickNextModal');
  $('pnOwn').onchange = (e) => { pickNextState.own = e.target.value; pickNextState.pickedId = ''; renderPickNext(); };
  $('pnFmt').onchange = (e) => { pickNextState.fmt = e.target.value; pickNextState.pickedId = ''; renderPickNext(); };
  $('pnMaxH').onchange = (e) => { pickNextState.maxH = +e.target.value; pickNextState.pickedId = ''; renderPickNext(); };
  $('pnRollBtn').onclick = () => {
    if (!pool.length) return;
    const choices = pool.length > 1 ? pool.filter((x) => x.id !== pickNextState.pickedId) : pool;
    const pick = choices[Math.floor(Math.random() * choices.length)];
    pickNextState.pickedId = pick.id;
    renderPickNext();
  };
  if ($('pnOpen') && picked) $('pnOpen').onclick = () => { closeModal('pickNextModal'); openDetail(picked.id); };
  if ($('pnStartRec') && picked) $('pnStartRec').onclick = () => {
    setStage(picked, 'Recording'); save(true); renderBoard(); closeModal('pickNextModal');
    toast(`Moved "${picked.name}" to Recording!`);
  };
}

if ($('pickNextBtn')) $('pickNextBtn').onclick = openPickNext;
if ($('bulkToggle')) $('bulkToggle').onclick = () => setBulkMode(!bulkMode);

// ------------------------------------------------------------------ v3.0.1: Top-Level SCRIPTS Studio & Compact Card Vocalscroll Viewer
const VS = typeof CHL_VOCALSCROLL !== 'undefined' ? CHL_VOCALSCROLL : null;
const vocalscrollWebUrl = () => (appSettings && appSettings.vocalscrollUrl && safeUrl(appSettings.vocalscrollUrl)) || 'https://vocalscroll.com';
const SCR_READER_THEMES = [
  { id: 'dark', label: 'Dark', dot: '#0c0e14' },
  { id: 'light', label: 'Light', dot: '#f6f7f9' },
  { id: 'nord', label: 'Nord', dot: '#4c566a' },
  { id: 'catppuccin', label: 'Rose Gold', dot: '#f2cdcd' }
];
const SCR_READER_FONTS = {
  sans:      { label: 'Sans-Serif (Clean)', stack: "'Inter', 'Segoe UI', system-ui, sans-serif" },
  serif:     { label: 'Serif (Georgia)', stack: "'Georgia', 'Cambria', 'Times New Roman', serif" },
  editorial: { label: 'Editorial (Trebuchet)', stack: "'Trebuchet MS', 'Segoe UI', sans-serif" },
  tech:      { label: 'Tech (Rajdhani)', stack: "'Rajdhani', 'Segoe UI', sans-serif" },
  mono:      { label: 'Monospace (Consolas)', stack: "'Cascadia Code', 'Consolas', monospace" }
};
const VOCALSCROLL_AI_PROMPT = `Format the following YouTube script for the Vocalscroll teleprompter app using these exact rules:
1. Mark major acts/sections with "# ACT X: SECTION TITLE" on their own lines.
2. Wrap all visual/editing/SFX cues (e.g. {CLIP: ...}, {SFX: ...}, {X}, {EDIT: ...}) in [color=gray]...[/color].
3. Wrap key punchlines or high-emphasis delivery lines in [color=yellow]...[/color].
4. Wrap spicy/caution lines or fact-check notes in [color=red]...[/color].
5. Keep all spoken words intact — return ONLY the formatted script ready to paste into Vocalscroll.`;

const scriptState = {
  gameId: '',
  libQuery: '',
  mode: 'read', // read | edit
  leftOpen: (() => { try { return localStorage.getItem('chl_scr_left') !== '0'; } catch (e) { return true; } })(),
  rightOpen: (() => { try { return localStorage.getItem('chl_scr_right') !== '0'; } catch (e) { return true; } })(),
  readerTheme: (() => { try { const v = localStorage.getItem('chl_scr_rtheme'); return ['dark', 'light', 'nord', 'catppuccin'].includes(v) ? v : 'dark'; } catch (e) { return 'dark'; } })(),
  readerFont: (() => { try { const v = localStorage.getItem('chl_scr_rfont'); return SCR_READER_FONTS[v] ? v : 'sans'; } catch (e) { return 'sans'; } })(),
  readerSize: (() => { try { const v = +localStorage.getItem('chl_scr_rsz'); return (v >= 14 && v <= 24) ? v : 17; } catch (e) { return 17; } })(),
  showPrompt: false,
  wpm: (() => { try { const v = +localStorage.getItem('chl_vs_wpm'); return [130, 155, 175].includes(v) ? v : 155; } catch (e) { return 155; } })(),
  syncing: false,
  collapsedStages: (() => { try { const a = JSON.parse(localStorage.getItem('chl_scr_collapsed') || '[]'); return new Set(Array.isArray(a) ? a : []); } catch (e) { return new Set(); } })()
};

function openScriptsPage(gameId) {
  if (gameId) scriptState.gameId = gameId;
  if (!$('detailModal').classList.contains('hidden')) closeModal('detailModal');
  view = 'scripts';
  try { localStorage.setItem('chl_view', view); } catch (e) {}
  renderBoard();
}

async function launchVocalscrollApp() {
  const target = (appSettings && appSettings.vocalscrollAppPath) ? appSettings.vocalscrollAppPath.trim() : '';
  if (!window.chlDesktop || !window.chlDesktop.launch) {
    window.open(vocalscrollWebUrl(), '_blank', 'noopener');
    return;
  }
  if (!target) {
    if (window.chlDesktop.pickLauncher) {
      const picked = await window.chlDesktop.pickLauncher();
      if (!picked) return;
      await putJson('/api/settings', { vocalscrollAppPath: picked });
      await loadSettings();
      const res = await window.chlDesktop.launch(picked);
      if (res && res.error) toast(res.error);
      else toast('Saved Vocalscroll app shortcut & launched!');
      return;
    }
    toast('Set your Vocalscroll shortcut path in Settings → Workflow first.');
    return;
  }
  const res = await window.chlDesktop.launch(target);
  if (res && res.error) toast('Could not launch Vocalscroll app: ' + res.error);
}

if ($('setVsAppPick')) {
  $('setVsAppPick').onclick = async () => {
    if (!window.chlDesktop || !window.chlDesktop.pickLauncher) return;
    const p = await window.chlDesktop.pickLauncher();
    if (p && $('setVsApp')) $('setVsApp').value = p;
  };
}
if ($('vsSaveBtn')) {
  $('vsSaveBtn').onclick = async () => {
    try {
      await putJson('/api/settings', {
        vocalscrollAppPath: ($('setVsApp') && $('setVsApp').value.trim()) || '',
        vocalscrollUrl: ($('setVsUrl') && $('setVsUrl').value.trim()) || 'https://vocalscroll.com'
      });
      await loadSettings();
      toast('Vocalscroll launch settings saved');
    } catch (e) { toast(e.message); }
  };
}

async function importScriptForGame(g) {
  if (!g) return false;
  const src = String(g.scriptUrl || '').trim();
  if (!src) { toast('Paste a Google Docs link or local .txt/.md file path first.'); return false; }
  scriptState.syncing = true;
  if (view === 'scripts') renderScriptsPage();
  if (openId === g.id) renderCardScriptMini(g);
  try {
    let imported = '';
    if (/docs\.google\.com\/document\/d\//i.test(src)) {
      const r = await api('/api/script/gdoc?url=' + encodeURIComponent(src));
      imported = r.text || '';
    } else if (/^https?:\/\//i.test(src)) {
      throw new Error('Only Google Docs links or local .txt/.md files can be imported directly. You can also paste your script straight into the editor.');
    } else {
      const r = await api('/api/script/local?path=' + encodeURIComponent(src));
      imported = r.text || '';
    }
    g.scriptText = imported.trim();
    g.scriptSyncedAt = Date.now();
    g.updatedAt = Date.now();
    save(true);
    toast(`Imported script for "${g.name}"!`);
    return true;
  } catch (e) {
    toast(e.message || 'Could not import script', null, 8000);
    return false;
  } finally {
    scriptState.syncing = false;
    if (view === 'scripts') renderScriptsPage();
    if (openId === g.id) renderCardScriptMini(g);
  }
}

function copyAiPromptForGame(g) {
  const txt = (g && g.scriptText) ? g.scriptText.trim() : '';
  if (!txt) { toast('Import or paste your draft script first.'); return; }
  const prompt = `${VOCALSCROLL_AI_PROMPT}\n\n---\n${txt}`;
  navigator.clipboard.writeText(prompt)
    .then(() => toast('Copied AI formatting prompt + script — paste into Gemini/Claude, then paste the result back here!'))
    .catch(() => toast('Could not access clipboard'));
}

function copyGameScript(g) {
  const txt = (g && g.scriptText) ? g.scriptText.trim() : '';
  if (!txt) { toast('No script saved for this game yet.'); return; }
  navigator.clipboard.writeText(txt)
    .then(() => toast(`Copied "${g.name}" script — ready to paste into Vocalscroll!`))
    .catch(() => toast('Could not access clipboard'));
}

// Compact script viewer & Vocalscroll controls inside the Game Card Drawer (collapsed tab)
function renderCardScriptMini(g) {
  const box = $('dScriptMini');
  if (!box || !g) return;
  const text = String(g.scriptText || '');
  const hasText = !!text.trim();
  const stats = VS ? VS.analyzeScript(text, scriptState.wpm) : { words: 0, cueCount: 0, sections: [], runtime: '0m' };
  const hasLink = !!(g.scriptUrl && g.scriptUrl.trim());
  const webUrl = vocalscrollWebUrl();
  const hasApp = !!(appSettings && appSettings.vocalscrollAppPath);
  const sumMeta = $('dScriptSumMeta');
  if (sumMeta) {
    sumMeta.textContent = hasText ? `${stats.words.toLocaleString()}w · ${stats.runtime}` : (hasLink ? 'Doc linked' : '');
  }

  box.innerHTML = `
    ${hasText && VS ? `<div class="d-scr-viewer">${VS.renderPreviewHtml(text, esc)}</div>` : ''}
    <div class="d-scr-acts">
      <button type="button" class="btn" id="dScrSyncBtn" ${scriptState.syncing || !hasLink ? 'disabled' : ''} title="Import plain text from the linked Google Doc or local .txt/.md file">${scriptState.syncing ? 'Syncing…' : '↻ Sync Doc'}</button>
      <button type="button" class="btn primary" id="dScrCopyBtn" ${hasText ? '' : 'disabled'}>Copy for Vocalscroll</button>
      ${window.chlDesktop ? `<button type="button" class="btn" id="dScrAppBtn" title="${hasApp ? 'Launch Vocalscroll desktop shortcut' : 'Pick your Vocalscroll desktop shortcut (.lnk / .exe)'}">▶ Vocalscroll App</button>` : ''}
      <a class="btn" href="${esc(webUrl)}" target="_blank" rel="noopener" title="Open Vocalscroll website">Vocalscroll Web ↗</a>
      <button type="button" class="btn" id="dScrFullBtn" style="margin-left:auto">Open Scripts Tab ↗</button>
    </div>`;

  if ($('dScrSyncBtn')) $('dScrSyncBtn').onclick = () => importScriptForGame(g);
  if ($('dScrCopyBtn')) $('dScrCopyBtn').onclick = () => copyGameScript(g);
  if ($('dScrAppBtn')) $('dScrAppBtn').onclick = () => launchVocalscrollApp();
  if ($('dScrFullBtn')) $('dScrFullBtn').onclick = () => openScriptsPage(g.id);
}

// Full Top-Level SCRIPTS Studio — Option 2 Studio Desk (3-Pane with Smooth Sliding Rails & Reader Themes)
function renderScriptsPage() {
  const root = $('scriptsView');
  if (!root) return;
  let activeGame = scriptState.gameId ? findGame(scriptState.gameId) : null;
  if (!activeGame && state.games.length) {
    activeGame = state.games.find((g) => g.stage === 'Writing' || g.stage === 'Recording' || (g.scriptText && g.scriptText.trim())) || state.games.find((g) => !ARCHIVED.includes(g.stage)) || state.games[0];
    scriptState.gameId = activeGame ? activeGame.id : '';
  }

  const lq = (scriptState.libQuery || '').trim().toLowerCase();
  const stagePriority = ['Writing', 'Recording', 'Editing', 'Reviewing', 'Scheduled', 'Planned', 'Backlogged', 'Published', 'Shelved', 'Cancelled'];
  const stageOrder = stagePriority.filter((id) => STAGES.some((s) => s.id === id));
  const filteredGames = state.games.filter((g) => !lq || g.name.toLowerCase().includes(lq) || (g.stage || '').toLowerCase().includes(lq) || (g.part ? ('part ' + g.part).includes(lq) : false));

  let libHtml = '';
  stageOrder.forEach((stName) => {
    const grp = filteredGames.filter((g) => g.stage === stName);
    if (!grp.length) return;
    const stObj = STAGES.find((s) => s.id === stName);
    const col = stObj ? stObj.color : '#8b93a7';
    const isCollapsed = !lq && scriptState.collapsedStages.has(stName);
    libHtml += `<button type="button" class="th-group-lbl${isCollapsed ? ' collapsed' : ''}" data-scr-grp="${esc(stName)}" aria-expanded="${!isCollapsed}"><span class="th-group-dot" style="background:${col}"></span><span>${esc(stName)} (${grp.length})</span><span class="th-group-chev">▾</span></button>`;
    if (isCollapsed) return;
    libHtml += `<div class="th-lib-list">` + grp.map((g) => {
      const hasScr = !!(g.scriptText && g.scriptText.trim());
      const st = hasScr && VS ? VS.analyzeScript(g.scriptText, scriptState.wpm) : null;
      const isOn = activeGame && activeGame.id === g.id;
      const lbl = g.name + (g.part > 0 ? ` · P${g.part}` : '');
      const covSrc = (g.icon && safeUrl(g.icon)) || (g.logo && safeUrl(g.logo)) || (g.banner && safeUrl(g.banner)) || '';
      const covCls = 'pkg-lib-cover' + (g.icon && safeUrl(g.icon) ? ' is-icon' : (g.logo && safeUrl(g.logo) ? ' is-logo' : ''));
      return `<button type="button" class="th-lib-item${isOn ? ' on' : ''}" data-scr-game="${esc(g.id)}">
        <div class="${covCls}">${covSrc ? `<img src="${esc(covSrc)}" alt="" loading="lazy">` : esc((g.name || '?')[0].toUpperCase())}</div>
        <div class="th-lib-meta">
          <div class="th-lib-title" title="${esc(lbl)}">${esc(lbl)}</div>
          <div class="th-lib-sub"><span class="pkg-dot${hasScr ? ' ok' : ''}">${hasScr ? `${st.words}w · ${st.runtime}` : 'no script'}</span>${g.scriptUrl ? '<span class="pkg-dot" style="margin-left:4px">doc</span>' : ''}</div>
        </div>
      </button>`;
    }).join('') + '</div>';
  });
  if (!libHtml) libHtml = '<div class="muted small" style="padding:14px 4px;text-align:center">No games on your board yet.</div>';

  const webUrl = vocalscrollWebUrl();
  const hasApp = !!(appSettings && appSettings.vocalscrollAppPath);
  const text = activeGame ? String(activeGame.scriptText || '') : '';
  const stats = activeGame && VS ? VS.analyzeScript(text, scriptState.wpm) : { words: 0, cueCount: 0, sections: [], runtime: '0m' };
  const titleLbl = activeGame ? (activeGame.name + (activeGame.part > 0 ? ` · Part ${activeGame.part}` : '')) : 'No game selected';
  const fontStack = (SCR_READER_FONTS[scriptState.readerFont] || SCR_READER_FONTS.sans).stack;

  const centerHtml = !activeGame
    ? `<div class="th-empty-page">
        <h3 style="margin:0;font-family:'Orbitron',sans-serif">VOCALSCROLL SCRIPT STUDIO</h3>
        <p>Add a game to your board to read, edit, and store Vocalscroll teleprompter scripts locally.</p>
      </div>`
    : (scriptState.mode === 'edit'
      ? `<div class="scr-stage-inner">
          <div class="scr-fmt-bar">
            <span class="muted small" style="margin-right:2px">Manual tag:</span>
            <button type="button" class="scr-tag-btn y" data-vs-wrap="yellow">Yellow</button>
            <button type="button" class="scr-tag-btn r" data-vs-wrap="red">Red</button>
            <button type="button" class="scr-tag-btn g" data-vs-wrap="gray">Gray {Cue}</button>
            <button type="button" class="scr-tag-btn" data-vs-wrap="section"># Section</button>
          </div>
          <textarea id="scrEditor" class="scr-editor" placeholder="# ACT 1: COLD OPEN&#10;&#10;Click ↻ Sync from Doc in the Inspector, or paste your Vocalscroll-ready script here…">${esc(text)}</textarea>
        </div>`
      : `<div class="scr-stage-inner">
          <div id="scrPreview" class="scr-reader">${text.trim() && VS ? VS.renderPreviewHtml(text, esc) : '<div class="muted" style="text-align:center;padding:64px 16px">No script saved for this video yet.<br><br>Click <b>↻ Sync from Doc</b> in the Inspector or switch to <b>EDIT</b> to paste your Vocalscroll script.</div>'}</div>
        </div>`);

  const inspectorHtml = activeGame ? `
    <div class="scr-insp-sec">
      <div class="scr-insp-lbl">Runtime &amp; Pace</div>
      <div class="scr-rt-box">
        <span class="scr-rt-big" id="scrRuntimePill">${esc(stats.runtime)}</span>
        <span class="scr-rt-sub" id="scrWordsPill">${stats.words.toLocaleString()}w · ${stats.cueCount} cues</span>
      </div>
      <select id="scrWpmSel" class="field" style="padding:6px 9px;font-size:13px">
        <option value="130"${scriptState.wpm === 130 ? ' selected' : ''}>130 WPM (Slow)</option>
        <option value="155"${scriptState.wpm === 155 ? ' selected' : ''}>155 WPM (Normal)</option>
        <option value="175"${scriptState.wpm === 175 ? ' selected' : ''}>175 WPM (Fast)</option>
      </select>
    </div>

    <div class="scr-insp-sec">
      <div class="scr-insp-lbl">Reader Viewability</div>
      <div class="scr-theme-swatches">
        ${SCR_READER_THEMES.map((t) => `<button type="button" class="scr-th-btn${scriptState.readerTheme === t.id ? ' on' : ''}" data-scr-rtheme="${t.id}"><span class="scr-th-dot" style="background:${t.dot}"></span>${esc(t.label)}</button>`).join('')}
      </div>
      <select id="scrFontSel" class="field" style="padding:6px 9px;font-size:13px" title="Reader font style">
        ${Object.entries(SCR_READER_FONTS).map(([k, v]) => `<option value="${k}"${scriptState.readerFont === k ? ' selected' : ''}>${esc(v.label)}</option>`).join('')}
      </select>
      <div class="scr-sz-row">
        <button type="button" class="btn" id="scrSzDown" title="Smaller text">A-</button>
        <span class="scr-sz-val" id="scrSzVal">${scriptState.readerSize}px</span>
        <button type="button" class="btn" id="scrSzUp" title="Larger text">A+</button>
      </div>
    </div>

    ${stats.sections.length ? `<div class="scr-insp-sec">
      <div class="scr-insp-lbl">Act Outline (${stats.sections.length})</div>
      <div class="scr-outline">${stats.sections.map((s, i) => `<button type="button" class="scr-sec-pill" data-vs-jump="${i}" title="${esc(s.title)}">${esc(s.title)}</button>`).join('')}</div>
    </div>` : ''}

    <div class="scr-insp-sec">
      <div class="scr-insp-lbl">Google Doc &amp; AI Prompt</div>
      <input id="scrDocUrl" class="field" style="padding:6px 9px;font-size:13px" value="${esc(activeGame.scriptUrl || '')}" placeholder="Google Docs link or .txt/.md…" autocomplete="off" spellcheck="false">
      <div class="scr-btn-row">
        <button type="button" class="btn primary grow" id="scrSyncBtn" ${scriptState.syncing ? 'disabled' : ''}>${scriptState.syncing ? 'Syncing…' : '↻ Sync Doc'}</button>
        ${activeGame.scriptUrl && safeUrl(activeGame.scriptUrl) ? `<a class="btn" href="${esc(safeUrl(activeGame.scriptUrl))}" target="_blank" rel="noopener" title="Open Google Doc">Doc ↗</a>` : ''}
      </div>
      <div class="scr-btn-row">
        <button type="button" class="btn grow" id="scrAiPromptBtn" title="Copy AI formatting prompt + script">🤖 Copy Prompt</button>
        <button type="button" class="btn" id="scrShowPromptBtn" title="${scriptState.showPrompt ? 'Hide AI prompt text' : 'View AI prompt text'}">${scriptState.showPrompt ? 'Hide' : '👁'}</button>
      </div>
      ${scriptState.showPrompt ? `<div class="scr-prompt-box">${esc(VOCALSCROLL_AI_PROMPT)}</div>` : ''}
    </div>

    <div class="scr-insp-sec">
      <div class="scr-insp-lbl">Launch Vocalscroll</div>
      ${window.chlDesktop ? `<button type="button" class="btn" id="scrAppBtn" style="width:100%" title="${hasApp ? 'Launch Vocalscroll desktop shortcut' : 'Pick your Vocalscroll desktop shortcut (.lnk / .exe)'}">▶ Vocalscroll App</button>` : ''}
      <a class="btn" href="${esc(webUrl)}" target="_blank" rel="noopener" style="width:100%">Vocalscroll Web ↗</a>
      <div class="scr-btn-row">
        <button type="button" class="btn grow" id="scrDlBtn">⬇ .txt</button>
        ${window.chlDesktop ? `<button type="button" class="btn" id="scrSetAppBtn" title="Configure Vocalscroll app shortcut">⚙</button>` : ''}
        <button type="button" class="btn" id="scrOpenGameBtn">Card</button>
      </div>
    </div>` : '';

  root.innerHTML = `<div class="scr-desk">
    <div class="scr-desk-bar">
      <div class="scr-desk-bar-l">
        <button type="button" class="btn" id="scrToggleLeft">${scriptState.leftOpen ? '◧ Hide Videos' : '◧ Videos'}</button>
        <span class="scr-desk-title" title="${esc(titleLbl)}">${esc(titleLbl)}</span>
      </div>
      <div class="scr-desk-bar-r">
        <div class="seg" role="tablist">
          <button type="button" class="${scriptState.mode === 'read' ? 'on' : ''}" data-scr-mode="read">READ</button>
          <button type="button" class="${scriptState.mode === 'edit' ? 'on' : ''}" data-scr-mode="edit">EDIT</button>
        </div>
        <button type="button" class="btn primary" id="scrCopyBtn" ${activeGame ? '' : 'disabled'}>Copy for Vocalscroll</button>
        <button type="button" class="btn" id="scrToggleRight">${scriptState.rightOpen ? 'Hide Inspector ◨' : 'Inspector ◨'}</button>
      </div>
    </div>
    <div class="scr-desk-body">
      <aside id="scrLeftRail" class="scr-rail-left${scriptState.leftOpen ? '' : ' collapsed'}">
        <div class="scr-rail-inner">
          <input type="search" id="scrLibFilter" class="pkg-filter" value="${esc(scriptState.libQuery || '')}" placeholder="Filter videos…">
          ${libHtml}
        </div>
      </aside>
      <main id="scrStage" class="scr-stage" data-rtheme="${esc(scriptState.readerTheme)}" style="--scr-font:${fontStack};--scr-sz:${scriptState.readerSize}px">
        ${centerHtml}
      </main>
      <aside id="scrRightRail" class="scr-rail-right${scriptState.rightOpen ? '' : ' collapsed'}">
        <div class="scr-rail-inner">${inspectorHtml}</div>
      </aside>
    </div>
  </div>`;

  // Smooth in-place sliding panel toggles (NO DOM wipe so CSS width/opacity transition slides smoothly!)
  if ($('scrToggleLeft')) $('scrToggleLeft').onclick = () => {
    scriptState.leftOpen = !scriptState.leftOpen;
    try { localStorage.setItem('chl_scr_left', scriptState.leftOpen ? '1' : '0'); } catch (e) {}
    if ($('scrLeftRail')) $('scrLeftRail').classList.toggle('collapsed', !scriptState.leftOpen);
    $('scrToggleLeft').textContent = scriptState.leftOpen ? '◧ Hide Videos' : '◧ Videos';
  };
  if ($('scrToggleRight')) $('scrToggleRight').onclick = () => {
    scriptState.rightOpen = !scriptState.rightOpen;
    try { localStorage.setItem('chl_scr_right', scriptState.rightOpen ? '1' : '0'); } catch (e) {}
    if ($('scrRightRail')) $('scrRightRail').classList.toggle('collapsed', !scriptState.rightOpen);
    $('scrToggleRight').textContent = scriptState.rightOpen ? 'Hide Inspector ◨' : 'Inspector ◨';
  };

  // Wire left sidebar (in-place filter — zero DOM wipe while typing!)
  if ($('scrLibFilter')) {
    $('scrLibFilter').oninput = (e) => {
      scriptState.libQuery = e.target.value;
      const q = (scriptState.libQuery || '').trim().toLowerCase();
      root.querySelectorAll('#scrLeftRail .pkg-grp').forEach((grp) => {
        let vis = 0;
        grp.querySelectorAll('.pkg-game-btn').forEach((btn) => {
          const hit = !q || (btn.textContent || '').toLowerCase().includes(q);
          btn.style.display = hit ? '' : 'none';
          if (hit) vis++;
        });
        grp.style.display = vis ? '' : 'none';
      });
    };
  }
  root.querySelectorAll('[data-scr-grp]').forEach((b) => {
    b.onclick = () => {
      const st = b.dataset.scrGrp;
      if (scriptState.collapsedStages.has(st)) scriptState.collapsedStages.delete(st);
      else scriptState.collapsedStages.add(st);
      try { localStorage.setItem('chl_scr_collapsed', JSON.stringify([...scriptState.collapsedStages])); } catch (err) {}
      renderScriptsPage();
    };
  });
  root.querySelectorAll('[data-scr-game]').forEach((b) => {
    b.onclick = () => { scriptState.gameId = b.dataset.scrGame; renderScriptsPage(); };
  });
  if (!activeGame) return;

  // Wire live viewability controls (instant in-place CSS updates!)
  root.querySelectorAll('[data-scr-rtheme]').forEach((b) => {
    b.onclick = () => {
      scriptState.readerTheme = b.dataset.scrRtheme;
      try { localStorage.setItem('chl_scr_rtheme', scriptState.readerTheme); } catch (err) {}
      if ($('scrStage')) $('scrStage').setAttribute('data-rtheme', scriptState.readerTheme);
      root.querySelectorAll('[data-scr-rtheme]').forEach((x) => x.classList.toggle('on', x === b));
    };
  });
  if ($('scrFontSel')) $('scrFontSel').onchange = (e) => {
    scriptState.readerFont = SCR_READER_FONTS[e.target.value] ? e.target.value : 'sans';
    try { localStorage.setItem('chl_scr_rfont', scriptState.readerFont); } catch (err) {}
    if ($('scrStage')) $('scrStage').style.setProperty('--scr-font', SCR_READER_FONTS[scriptState.readerFont].stack);
  };
  const applyReaderSize = (next) => {
    scriptState.readerSize = Math.max(14, Math.min(24, next));
    try { localStorage.setItem('chl_scr_rsz', String(scriptState.readerSize)); } catch (err) {}
    if ($('scrStage')) $('scrStage').style.setProperty('--scr-sz', scriptState.readerSize + 'px');
    if ($('scrSzVal')) $('scrSzVal').textContent = scriptState.readerSize + 'px';
  };
  if ($('scrSzDown')) $('scrSzDown').onclick = () => applyReaderSize(scriptState.readerSize - 1);
  if ($('scrSzUp')) $('scrSzUp').onclick = () => applyReaderSize(scriptState.readerSize + 1);

  const updateLiveStats = () => {
    const txt = activeGame.scriptText || '';
    const st = VS ? VS.analyzeScript(txt, scriptState.wpm) : { words: 0, cueCount: 0, sections: [], runtime: '0m' };
    if ($('scrRuntimePill')) $('scrRuntimePill').textContent = st.runtime;
    if ($('scrWordsPill')) $('scrWordsPill').textContent = `${st.words.toLocaleString()}w · ${st.cueCount} cues`;
  };

  if ($('scrDocUrl')) $('scrDocUrl').oninput = (e) => { activeGame.scriptUrl = e.target.value.trim(); activeGame.updatedAt = Date.now(); save(false); };
  if ($('scrSyncBtn')) $('scrSyncBtn').onclick = () => importScriptForGame(activeGame);
  if ($('scrAiPromptBtn')) $('scrAiPromptBtn').onclick = () => copyAiPromptForGame(activeGame);
  if ($('scrShowPromptBtn')) $('scrShowPromptBtn').onclick = () => { scriptState.showPrompt = !scriptState.showPrompt; renderScriptsPage(); };
  if ($('scrAppBtn')) $('scrAppBtn').onclick = () => launchVocalscrollApp();
  if ($('scrSetAppBtn')) $('scrSetAppBtn').onclick = () => openSettings('workflow');
  if ($('scrCopyBtn')) $('scrCopyBtn').onclick = () => copyGameScript(activeGame);
  if ($('scrOpenGameBtn')) $('scrOpenGameBtn').onclick = () => openDetail(activeGame.id);
  if ($('scrWpmSel')) $('scrWpmSel').onchange = (e) => {
    scriptState.wpm = +e.target.value || 155;
    try { localStorage.setItem('chl_vs_wpm', String(scriptState.wpm)); } catch (err) {}
    updateLiveStats();
  };
  root.querySelectorAll('[data-scr-mode]').forEach((b) => {
    b.onclick = () => { scriptState.mode = b.dataset.scrMode; renderScriptsPage(); };
  });
  root.querySelectorAll('[data-vs-jump]').forEach((b) => {
    b.onclick = () => {
      if (scriptState.mode !== 'read') { scriptState.mode = 'read'; renderScriptsPage(); }
      const target = root.querySelector(`[data-vs-sec="${b.dataset.vsJump}"]`);
      if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    };
  });
  if ($('scrDlBtn')) $('scrDlBtn').onclick = () => {
    const txt = (activeGame.scriptText || '').trim();
    if (!txt) { toast('No script to export yet.'); return; }
    const blob = new Blob([txt], { type: 'text/plain;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${(activeGame.name || 'script').replace(/[^a-z0-9_-]+/gi, '_')}_vocalscroll.txt`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1500);
  };
  if ($('scrEditor')) {
    const ta = $('scrEditor');
    ta.addEventListener('input', () => {
      activeGame.scriptText = ta.value;
      activeGame.updatedAt = Date.now();
      save(false);
      updateLiveStats();
    });
  }
  root.querySelectorAll('[data-vs-wrap]').forEach((b) => {
    b.onclick = () => {
      const ta = $('scrEditor'); if (!ta) return;
      const s = ta.selectionStart, e = ta.selectionEnd;
      const sel = ta.value.slice(s, e) || 'text';
      const kind = b.dataset.vsWrap;
      let rep = sel;
      if (kind === 'section') rep = `# ${sel.replace(/^#+\s*/, '')}`;
      else if (kind === 'gray') rep = `[color=gray]${sel.startsWith('{') ? sel : '{' + sel + '}'}[/color]`;
      else rep = `[color=${kind}]${sel}[/color]`;
      ta.value = ta.value.slice(0, s) + rep + ta.value.slice(e);
      ta.focus();
      ta.selectionStart = s; ta.selectionEnd = s + rep.length;
      activeGame.scriptText = ta.value;
      activeGame.updatedAt = Date.now();
      save(false);
      updateLiveStats();
    };
  });
  syncDiscordPresence();
}
