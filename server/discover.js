'use strict';
// Multi-source automatic game discovery (zero extra API keys):
// 1) Steam Public Storefront (Coming Soon & New/Trending) -> real game cards
// 2) Live Announcement Parser (Gematsu RSS) -> extracts game titles & resolves them via Steam/IGDB into real game cards (never raw articles)
// 3) Watchlist date-checker -> checks Steam/IGDB to see if TBA games have received release dates

const UA = 'CriticalHitStudio/2.9';

function decodeXml(s) {
  return String(s || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#039;|&#39;|&apos;/g, "'")
    .replace(/&#8211;|&#x2013;/g, '–')
    .replace(/&#8212;|&#x2014;/g, '—')
    .replace(/&#8217;|&#x2019;/g, "'")
    .replace(/&#8220;|&#8221;/g, '"')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normKey(name) {
  return String(name || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

async function fetchJsonTimeout(url, ms = 7000) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), ms);
  try {
    const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: ac.signal });
    if (!r.ok) return null;
    return await r.json();
  } catch (e) { return null; }
  finally { clearTimeout(t); }
}

async function fetchTextTimeout(url, ms = 7000) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), ms);
  try {
    const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/rss+xml, application/xml, text/xml, */*' }, signal: ac.signal });
    if (!r.ok) return '';
    return await r.text();
  } catch (e) { return ''; }
  finally { clearTimeout(t); }
}

function parseSteamDate(raw) {
  if (!raw) return null;
  if (typeof raw === 'number' && raw > 1000000000) return new Date(raw * 1000).toISOString().slice(0, 10);
  const s = String(raw).trim();
  if (!s || /coming soon|tba|tbd|to be announced|q[1-4]\s*\d{4}/i.test(s)) return null;
  // Require a specific day (e.g. "Dec 11, 2026" or "11 Dec, 2026") so vague "2026" stays TBA
  if (!/\d{1,2}/.test(s) || !/\d{4}/.test(s)) return null;
  const d = new Date(s);
  if (isNaN(d.getTime())) return null;
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function steamPortraitUrl(appId) {
  return `https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/${appId}/library_600x900.jpg`;
}

// 1) Steam Storefront Coming Soon & New/Trending
async function fetchSteamStorefront() {
  const j = await fetchJsonTimeout('https://store.steampowered.com/api/featuredcategories/?cc=US&l=english', 7000);
  if (!j || typeof j !== 'object') return [];
  const out = [];
  const seen = new Set();
  const pushList = (list, sourceTag) => {
    (Array.isArray(list) ? list : []).forEach((it) => {
      const appId = Number(it && it.id);
      const name = String((it && it.name) || '').trim();
      if (!appId || !name || seen.has(appId)) return;
      seen.add(appId);
      const plats = [];
      if (it.windows_available) plats.push('PC (Windows)');
      if (it.mac_available) plats.push('Mac');
      if (it.linux_available) plats.push('Linux');
      if (!plats.length) plats.push('PC');
      out.push({
        uid: `steam:${appId}`,
        appId,
        igdbId: null,
        name,
        source: 'steam',
        sourceTag,
        releaseDate: parseSteamDate(it.release_date),
        developers: [],
        genres: [],
        platforms: plats,
        hypes: null,
        rating: null,
        summary: '',
        steamUrl: `https://store.steampowered.com/app/${appId}`,
        officialUrl: null,
        igdbUrl: null,
        coverUrl: steamPortraitUrl(appId),
        fallbackCover: it.large_capsule_image || it.header_image || ''
      });
    });
  };
  pushList(j.coming_soon && j.coming_soon.items, 'STEAM UPCOMING');
  pushList(j.new_releases && j.new_releases.items, 'STEAM NEW');
  return out;
}

// Extract game title + platforms from announcement headlines (Gematsu format)
const ANNOUNCE_RE = /\b(announced|launches|launching|coming to|revealed|reveal trailer|teaser trailer|announcement trailer|debut trailer|release date|releases in|set for)\b/i;
const SKIP_RE = /\b(sales|famitsu|media create|review|interview|podcast|maintenance|patch notes|hotfix|update \d|ver\.|version \d|dlc|costume|soundtrack|merch|figure|anime|manga|movie|film|tv series)\b/i;

function extractGameFromHeadline(rawTitle) {
  const title = decodeXml(rawTitle);
  if (!title || !ANNOUNCE_RE.test(title) || SKIP_RE.test(title)) return null;
  let game = title
    .replace(/\s+(?:announced|revealed|confirmed|launches|launching|coming|releases|releasing|set|delayed|gets|receives)\b.*$/i, '')
    .replace(/\s+[–—-]\s+(?:announcement|reveal|teaser|debut|gameplay|official|launch|release|overview|first|new)\b.*$/i, '')
    .replace(/\s*:\s*(?:announcement|reveal|teaser|debut|gameplay)\s+trailer.*$/i, '')
    .replace(/^(?:rumor|report|new game|indie)\s*:\s*/i, '')
    .trim();
  // Strip trailing punctuation
  game = game.replace(/[:–—\-.,;!?]+$/, '').trim();
  if (game.length < 2 || game.length > 72) return null;
  // Detect platforms mentioned in the headline
  const plats = [];
  if (/\b(ps5|ps4|playstation)\b/i.test(title)) plats.push('PlayStation');
  if (/\b(xbox|xsx|series x)\b/i.test(title)) plats.push('Xbox');
  if (/\b(switch\s*2|switch|nintendo)\b/i.test(title)) plats.push('Nintendo Switch');
  if (/\b(pc|steam|epic games)\b/i.test(title)) plats.push('PC');
  return { name: game, headline: title, platforms: plats };
}

async function steamLookupByName(name) {
  const j = await fetchJsonTimeout(`https://store.steampowered.com/api/storesearch/?term=${encodeURIComponent(name)}&l=english&cc=US`, 5000);
  const items = j && Array.isArray(j.items) ? j.items : [];
  if (!items.length) return null;
  const target = normKey(name);
  const hit = items.find((x) => normKey(x.name) === target)
    || items.find((x) => normKey(x.name).startsWith(target) || target.startsWith(normKey(x.name)));
  if (!hit || !hit.id) return null;
  return {
    appId: Number(hit.id),
    name: String(hit.name || name),
    steamUrl: `https://store.steampowered.com/app/${hit.id}`,
    coverUrl: steamPortraitUrl(hit.id),
    fallbackCover: hit.tiny_image || ''
  };
}

async function fetchSteamAppDetails(appId) {
  const j = await fetchJsonTimeout(`https://store.steampowered.com/api/appdetails?appids=${appId}&cc=US&l=english`, 5000);
  const entry = j && j[String(appId)];
  if (!entry || !entry.success || !entry.data) return null;
  const d = entry.data;
  return {
    name: d.name || '',
    summary: decodeXml(d.short_description || ''),
    developers: Array.isArray(d.developers) ? d.developers.slice(0, 2) : [],
    genres: Array.isArray(d.genres) ? d.genres.map((g) => g.description).filter(Boolean).slice(0, 3) : [],
    releaseDate: parseSteamDate(d.release_date && d.release_date.date),
    fallbackCover: d.header_image || ''
  };
}

// 2) Live Announcement Parser -> Resolved Real Game Cards (no raw articles)
async function fetchAnnouncedGames(igdbClient) {
  const xml = await fetchTextTimeout('https://www.gematsu.com/feed', 7000);
  if (!xml) return [];
  const itemMatches = xml.match(/<item\b[\s\S]*?<\/item>/gi) || [];
  const candidates = [];
  const seenNames = new Set();

  for (const block of itemMatches) {
    const tMatch = block.match(/<title>([\s\S]*?)<\/title>/i);
    const lMatch = block.match(/<link>([\s\S]*?)<\/link>/i);
    const dMatch = block.match(/<description>([\s\S]*?)<\/description>/i);
    const imgMatch = block.match(/(?:<media:content[^>]+url=["']([^"']+)["']|<enclosure[^>]+url=["']([^"']+)["']|<img[^>]+src=["'](https:\/\/[^"']+\.(?:jpg|jpeg|png|webp))[^"']*["'])/i);
    if (!tMatch) continue;
    const parsed = extractGameFromHeadline(tMatch[1]);
    if (!parsed) continue;
    const nk = normKey(parsed.name);
    if (!nk || seenNames.has(nk)) continue;
    seenNames.add(nk);
    candidates.push({
      ...parsed,
      articleUrl: lMatch ? decodeXml(lMatch[1]) : '',
      desc: dMatch ? decodeXml(dMatch[1]).slice(0, 220) : '',
      articleImg: imgMatch ? (imgMatch[1] || imgMatch[2] || imgMatch[3] || '') : ''
    });
    if (candidates.length >= 12) break;
  }

  // Resolve each candidate into a real game card via Steam Store (+ IGDB if configured)
  const resolved = await Promise.all(candidates.map(async (c) => {
    const [stHit, igHits] = await Promise.all([
      steamLookupByName(c.name),
      (igdbClient && igdbClient.configured()) ? igdbClient.search(c.name).catch(() => []) : Promise.resolve([])
    ]);
    const target = normKey(c.name);
    const igHit = (Array.isArray(igHits) ? igHits : []).find((x) => normKey(x.name) === target)
      || (Array.isArray(igHits) ? igHits[0] : null);
    // Only trust IGDB hit if title closely matches
    const validIg = igHit && (normKey(igHit.name).includes(target) || target.includes(normKey(igHit.name))) ? igHit : null;

    const plats = [...new Set([
      ...(validIg && Array.isArray(validIg.platforms) ? validIg.platforms : []),
      ...c.platforms,
      ...(stHit ? ['PC'] : [])
    ])];

    return {
      uid: validIg ? `igdb:${validIg.igdbId}` : (stHit ? `steam:${stHit.appId}` : `ann:${target}`),
      igdbId: validIg ? validIg.igdbId : null,
      appId: stHit ? stHit.appId : null,
      slug: validIg ? validIg.slug : null,
      name: (validIg && validIg.name) || (stHit && stHit.name) || c.name,
      source: 'announced',
      sourceTag: 'JUST ANNOUNCED',
      releaseDate: (validIg && validIg.releaseDate) || null,
      developers: (validIg && validIg.developers) || [],
      genres: (validIg && validIg.genres) || [],
      platforms: plats,
      hypes: (validIg && validIg.hypes) || null,
      rating: null,
      summary: c.desc || c.headline,
      steamUrl: stHit ? stHit.steamUrl : null,
      officialUrl: c.articleUrl || null,
      igdbUrl: (validIg && validIg.slug) ? `https://www.igdb.com/games/${validIg.slug}` : null,
      coverUrl: (validIg && validIg.coverUrl ? validIg.coverUrl.replace('/t_cover_small/', '/t_cover_big/') : null)
        || (stHit ? stHit.coverUrl : null)
        || (c.articleImg || null),
      fallbackCover: (stHit && stHit.fallbackCover) || c.articleImg || ''
    };
  }));

  return resolved;
}

// Combined multi-source discovery pipeline
async function discoverGames(igdbClient) {
  const [announced, steamList, igdbTba] = await Promise.all([
    fetchAnnouncedGames(igdbClient).catch(() => []),
    fetchSteamStorefront().catch(() => []),
    (igdbClient && igdbClient.configured() && typeof igdbClient.radarTba === 'function')
      ? igdbClient.radarTba().catch(() => [])
      : Promise.resolve([])
  ]);

  // Deduplicate by normalized game name, preserving richest metadata
  const byName = new Map();
  const addCard = (card) => {
    const k = normKey(card && card.name);
    if (!k) return;
    if (!byName.has(k)) {
      byName.set(k, { ...card });
      return;
    }
    const cur = byName.get(k);
    if (!cur.igdbId && card.igdbId) cur.igdbId = card.igdbId;
    if (!cur.appId && card.appId) cur.appId = card.appId;
    if (!cur.steamUrl && card.steamUrl) cur.steamUrl = card.steamUrl;
    if (!cur.igdbUrl && card.igdbUrl) cur.igdbUrl = card.igdbUrl;
    if (!cur.releaseDate && card.releaseDate) cur.releaseDate = card.releaseDate;
    if (!cur.coverUrl && card.coverUrl) cur.coverUrl = card.coverUrl;
    if (!cur.fallbackCover && card.fallbackCover) cur.fallbackCover = card.fallbackCover;
    if ((!cur.developers || !cur.developers.length) && card.developers && card.developers.length) cur.developers = card.developers;
    if ((!cur.genres || !cur.genres.length) && card.genres && card.genres.length) cur.genres = card.genres;
    if (!cur.summary && card.summary) cur.summary = card.summary;
    if (!cur.hypes && card.hypes) cur.hypes = card.hypes;
    if (card.platforms && card.platforms.length) {
      cur.platforms = [...new Set([...(cur.platforms || []), ...card.platforms])];
    }
  };

  announced.forEach(addCard);
  steamList.forEach(addCard);
  (Array.isArray(igdbTba) ? igdbTba : []).forEach((g) => addCard({
    uid: `igdb:${g.igdbId}`,
    ...g,
    source: 'igdb_tba',
    sourceTag: 'IGDB TBA'
  }));

  const items = [...byName.values()];
  return {
    items,
    counts: {
      announced: items.filter((x) => x.source === 'announced').length,
      steam: items.filter((x) => x.source === 'steam').length,
      igdbTba: items.filter((x) => x.source === 'igdb_tba').length
    },
    fetchedAt: Date.now()
  };
}

// Refresh release dates for saved Watchlist items (checks IGDB & Steam)
async function refreshWatchlistItems(list, igdbClient) {
  const arr = (Array.isArray(list) ? list : []).slice(0, 25);
  const updated = [];
  for (const item of arr) {
    if (!item || !item.name) continue;
    let patch = null;
    if (item.igdbId && igdbClient && igdbClient.configured()) {
      try {
        const d = await igdbClient.detail(item.igdbId);
        if (d && d.game) {
          patch = {
            uid: item.uid,
            releaseDate: d.game.releaseDate || item.releaseDate || null,
            hypes: d.game.igdbHypes || item.hypes || null,
            summary: d.game.summary || item.summary || ''
          };
        }
      } catch (e) { /* best effort */ }
    }
    if ((!patch || !patch.releaseDate) && item.appId) {
      const sd = await fetchSteamAppDetails(item.appId);
      if (sd) {
        patch = {
          uid: item.uid,
          releaseDate: sd.releaseDate || (patch && patch.releaseDate) || item.releaseDate || null,
          developers: sd.developers.length ? sd.developers : (item.developers || []),
          genres: sd.genres.length ? sd.genres : (item.genres || []),
          summary: sd.summary || (patch && patch.summary) || item.summary || ''
        };
      }
    }
    if (!patch && !item.appId && !item.igdbId) {
      const st = await steamLookupByName(item.name);
      if (st) {
        const sd = await fetchSteamAppDetails(st.appId);
        patch = {
          uid: item.uid,
          appId: st.appId,
          steamUrl: st.steamUrl,
          coverUrl: item.coverUrl || st.coverUrl,
          releaseDate: (sd && sd.releaseDate) || item.releaseDate || null,
          summary: (sd && sd.summary) || item.summary || ''
        };
      }
    }
    if (patch) updated.push(patch);
  }
  return updated;
}

module.exports = { discoverGames, refreshWatchlistItems, extractGameFromHeadline, parseSteamDate };
