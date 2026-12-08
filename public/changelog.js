'use strict';
// Critical Hit Studio release notes — displayed in Settings → Changelog.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api; else root.CHL_CHANGELOG = api;
}(typeof self !== 'undefined' ? self : this, function () {
  return [
    {
      version: '3.3.3',
      title: 'Reorderable Checklists & Custom Game Icon Picker',
      items: [
        'Added drag-and-drop reordering (⠿ handle) to per-stage checklists inside Game Detail entries so custom and default items can be arranged in any order without deleting.',
        'Added a Square Icon preview slot and "Icon…" SteamGridDB picker button to the Artwork section of every entry (automatically used in Packaging, Scripts, and reset with Reset art).'
      ]
    },
    {
      version: '3.3.2',
      title: 'Zero-Flicker Cancel Drop Zone',
      items: [
        'Replaced the Sortable drop container on the floating Cancel zone with strict top-layer hit-testing (z-index: 95) that freezes column ghost-hovering behind it while hovering, eliminating flicker.',
        'Shortened the drop zone label to "Cancel this Entry".'
      ]
    },
    {
      version: '3.3.1',
      title: 'Collapsible Entry Script Tab & Drag-to-Cancel Drop Zone',
      items: [
        'Moved the Script & Vocalscroll section inside Game Detail entries into a clean collapsible tab (collapsed by default) and removed the permanent "No local script saved yet" banner.',
        'Added a floating bottom Drop Zone whenever you hold/drag a Board card — drop any entry (or multi-part stack) onto it to move it straight to Cancelled, with a one-click Undo toast.'
      ]
    },
    {
      version: '3.3.0',
      title: 'Fluidity & Performance Engine Overhaul',
      items: [
        'Eliminated full-DOM wipes during live filtering on the Board, Packaging sidebar, and Scripts sidebar — typing in search boxes now updates visibility in place in <1ms with zero scroll jumps or image re-decoding.',
        'Upgraded the local server with in-memory caching for settings and planner state, non-blocking async atomic disk writes/backups, and ETag / 304 Not Modified + immutable font caching for static assets.',
        'Shrank Hit List page payload by 71% (696 KB → 201 KB) by moving inlined base64 fonts and SortableJS into cached static assets while keeping all Hit List fonts working offline and in OBS.',
        'Added CSS layout/paint containment, lazy async image decoding, removed expensive nested backdrop-filter blurs on scrolling ISAC columns/cards, and enabled crisp ready-to-show Electron window startup.'
      ]
    },
    {
      version: '3.2.1',
      title: 'Unified Hit List Dual Navigation Shell',
      items: [
        'Moved the Modern Left Rail & Classic Workflow Pillars navigation shell into shared topbar.css and updated Hit List so it runs on the exact same navigation foundation as the rest of Critical Hit Studio (including Scripts & Packaging links, shared rail expand state, and the Avatar menu with live Modern/Classic switching).',
        'Record Mode and OBS Display Mode automatically hide the left rail as well, keeping the Hit List board and broadcast overlay untouched.'
      ]
    },
    {
      version: '3.2.0',
      title: 'Dual Navigation Redesign (Modern Left Rail & Classic Workflow Pillars)',
      items: [
        'Added two switchable navigation layouts — Modern (Slim collapsible left icon rail, default) and Classic (Grouped Workflow Pillars top bar: PLAN, PRODUCE, DISCOVER, STATS) — switchable live from Settings → Appearance or directly inside the Avatar menu.',
        'Decluttered the top-right header across both layouts with a clickable Ctrl+K Quick Jump pill, a compact live Synced/IGDB status dot, and a unified Avatar dropdown menu holding IGDB status, Nav Layout toggle, Settings, YouTube Studio, Channel link, and Changelog.'
      ]
    },
    {
      version: '3.1.1',
      title: 'Scripts Viewport Scaling, Compact Prompt Controls & Themed Scrollbars',
      items: [
        'Fixed Scripts page viewport scaling so the outer page never scrolls — the 3-pane Studio Desk locks cleanly to any window resolution with independent inner pane scrolling.',
        'Styled thin, theme-aware scrollbars across the Scripts Desk (matching Dark, Light, Nord, and Rose Gold Catppuccin themes) and app view panes instead of default white browser scrollbars.',
        'Compacted the Inspector 🤖 Copy Prompt + 👁 buttons onto a crisp single row so they no longer wrap or feel cramped.'
      ]
    },
    {
      version: '3.1.0',
      title: 'Studio Desk 3-Pane Scripts UI, Sliding Panels & Reader Themes',
      items: [
        'Redesigned the SCRIPTS tab into a spacious 3-pane Studio Desk layout (collapsible left Videos rail, wide centered Reader / Editor canvas, collapsible right Inspector) with smooth sliding panel animations.',
        'Added Reader Viewability customization right in the Inspector: 4 reading themes (Dark, Light, Nord, Rose Gold Catppuccin), 5 fonts (Sans-Serif, Serif Georgia, Editorial, Tech, Monospace), and A- / A+ font sizing (14px–24px).',
        'Added a 👁 View toggle right next to 🤖 Copy AI Prompt so you can inspect the exact Vocalscroll AI prompt before copying.'
      ]
    },
    {
      version: '3.0.1',
      title: 'Clean Script Import, AI Prompt Helper & Dual Vocalscroll Launcher',
      items: [
        'Removed automatic rule-based script adaptation so Google Docs imports and pasted AI-formatted Vocalscroll scripts stay completely untouched while still rendering live in the colored Teleprompter Preview.',
        'Added a one-click 🤖 Copy AI Prompt button in the Scripts tab to copy your draft + Vocalscroll formatting instructions straight to Gemini/Claude.',
        'Added dual Vocalscroll launch options everywhere (Scripts tab & Game Card): ▶ Vocalscroll App (launches your local PC/PWA .lnk or .exe shortcut, configurable in Settings → Workflow) alongside Vocalscroll Web ↗.'
      ]
    },
    {
      version: '3.0.0',
      title: 'Vocalscroll Script Studio & In-Card Script Viewer',
      items: [
        'Added a dedicated top-level SCRIPTS tab — a full Vocalscroll Teleprompter Script Studio with collapsible video sidebar, Split / Edit / Teleprompter Preview modes, clickable Act rundown navigation, spoken word count & estimated read time (excluding edit cues), and Discord Rich Presence support.',
        'Added direct Google Docs script syncing (↻ Sync from Doc) plus Smart Rich Paste (Ctrl+V directly from Google Docs) that automatically converts headings into # Section markers, {CLIP}/{SFX}/{X} cues into [color=gray]...[/color], yellow highlights into [color=yellow]...[/color], and red warnings/(CHECK:) notes into [color=red]...[/color].',
        'Added a compact Vocalscroll Script mini-viewer right inside every game card drawer with Sync Doc, Adapt, Copy for Vocalscroll, Open Vocalscroll ↗, and Open Scripts Tab ↗ — all saved locally per game.'
      ]
    },
    {
      version: '2.9.3',
      title: 'Ownership & Hype Alignment Fix, Xbone Rename & Custom Font Styles',
      items: [
        'Fixed alignment between ownership labels and the hype fire meter under board posters, and switched ownership labels to a bolder, clearer font.',
        'Renamed the Xbox One platform label and pill to Xbone / XBONE (still matching "Xbox One" from IGDB automatically).',
        'Added Font Styles in Settings → Appearance with 6 live-previewing overall presets (Studio Default, Clean Modern, Tactical HUD, Editorial Calm, Arcade Bold, Terminal Mono) plus individual custom font overrides for Headers, Body, Card Titles, Ownership/Badges, and Notes/Journal.'
      ]
    },
    {
      version: '2.9.2',
      title: 'Ownership Label Fit & Packaging Sidebar/Toggle Polish',
      items: [
        'Fixed long custom ownership labels (like "Borrowed") getting cut off under board card posters by switching to crisp condensed typography with clean wrapping.',
        'Fixed the Dark Mode / Light Mode toggle in Packaging so both buttons fill the full width evenly with no trailing blank space.',
        'Made every production stage section (Editing, Writing, Planned, etc.) in the Packaging video sidebar collapsible with remembered state.',
        'Replaced cramped portrait posters in the Packaging sidebar with square SteamGridDB game icons (or clean logos) whenever a video has no thumbnails yet.'
      ]
    },
    {
      version: '2.9.1',
      title: 'Fix Discover & TBA Error + Clean Icon-Only Radar Card Buttons',
      items: [
        'Fixed "igdbClient.configured is not a function" error that prevented the Discover & TBA tab from loading.',
        'Replaced cluttered text buttons on Radar cards with a sleek single-row SVG icon bar (Backlog, Planned, Watchlist, Calendar, Share) with hover tooltips and zero text wrapping.'
      ]
    },
    {
      version: '2.9.0',
      title: 'Multi-Source Auto-Discovery Radar (Just Announced, Steam & IGDB TBA) + Watchlist',
      items: [
        'Added a new ✨ DISCOVER & TBA tab on Game Radar that automatically builds real game cards (never raw articles) from 3 sources — zero extra API keys: live game announcements parsed & resolved via Steam/IGDB (JUST ANNOUNCED), Steam Storefront Coming Soon & New Releases (STEAM UPCOMING), and undated high-hype IGDB reveals (IGDB TBA).',
        'Added a dedicated 👁 WATCHLIST tab inside Radar so you can save TBA and unreleased game profiles with one click (👁 Watch) without cluttering your Board Backlog, plus a ↻ Check Dates button that automatically queries Steam and IGDB for newly announced release dates.',
        'Board actions (+ Backlog / + Planned), Quick Peek, and Discord Share now work seamlessly on both IGDB and non-IGDB (Steam / newly announced) game cards.'
      ]
    },
    {
      version: '2.8.8',
      title: 'Fix Simple Mode Card Layout',
      items: [
        'Fixed a layout regression in Simple Mode where the game poster stacked above the logo/title instead of sitting cleanly side-by-side.'
      ]
    },
    {
      version: '2.8.7',
      title: 'Discord Rich Presence Artwork Picker (SteamGridDB Square Icons)',
      items: [
        'Added a Game Artwork Style selector under Settings → Connections → Discord Rich Presence: choose between Square Icon (auto-fetched from SteamGridDB with IGDB poster fallback), Game Poster (IGDB), or Critical Hit Studio Logo Only — alongside the spoiler-free privacy toggle.'
      ]
    },
    {
      version: '2.8.6',
      title: 'One-Click Discord Rich Presence & Dynamic Game Poster Artwork',
      items: [
        'Baked in the official Critical Hit Studio Discord Application ID so Discord Rich Presence works out of the box with a single toggle (zero setup required).',
        'When editing or packaging a specific game, Discord Rich Presence now displays that game\'s poster as the main image with the Critical Hit Studio logo badge in the bottom-right corner — automatically reverting to the full CHS logo when browsing other views or in spoiler-free mode.'
      ]
    },
    {
      version: '2.8.5',
      title: 'Discord Rich Presence & Formatted Share Messages',
      items: [
        'Added built-in Discord Rich Presence (Settings → Connections → Discord Rich Presence) with zero extra dependencies — shows your live studio activity on Discord with an optional spoiler-free toggle to hide active game titles.',
        'Upgraded Radar, Updates & Events, and Steam Dev Feed Share buttons to copy clean, Discord-ready messages (e.g. "[GAME] is releasing in X days / on DD/MM/YYYY" + Steam Store / IGDB link on the next line).'
      ]
    },
    {
      version: '2.8.0',
      title: 'Radar Updates & Events Tracker + Official Steam Dev Feed',
      items: [
        'Added a new ⚡ UPDATES & EVENTS tab on Game Radar for tracking major free updates, expansions, betas, and showcases (like the Dec 11 Marathon update or No Man\'s Sky free expansions) — synced directly to Calendar, .ics export, and the Home "Coming Up Soon" strip.',
        'Added a zero-setup Official Steam Dev Feed: search and watch any updating or live-service game on Steam (no API key required) to pull official developer announcements, share them to Discord, or pin any announced update to your Calendar in one click.'
      ]
    },
    {
      version: '2.7.1',
      title: 'Radar Platform Themes, Fixed Action Buttons & Steam/Discord Share',
      items: [
        'Added thematic platform styling on Game Radar: switching between PC (Steam Cyan), PlayStation (Sony Blue), Xbox (Xbox Green), Switch (Nintendo Red), and All Platforms dynamically accents the page glow, headers, active pills, and card hover borders.',
        'Rebuilt the Radar card button footer into a fixed-grid two-row layout so toggling 📅 Calendar / ✓ Tracked never shifts or misaligns neighboring buttons at any poster size.',
        'Added a 🔗 Share button on every Radar card and Quick Peek modal that copies a Discord-ready link — preferring the official Steam Store page when available (via IGDB websites), with automatic fallback to Official Site or IGDB.'
      ]
    },
    {
      version: '2.7.0',
      title: 'All-in-One Packaging Hub (Thumbnails, Descriptions & Templates)',
      items: [
        'Renamed the THUMBNAIL page to PACKAGING — a unified post-production hub for wrapping edited videos for YouTube.',
        'Unified the left video sidebar so you can pick any video on your board (grouped by stage, filterable, with thumbnail & description status badges) and seamlessly switch between 🖼 THUMBNAILS, 📝 DESCRIPTION, and 📋 TEMPLATES for that exact video.',
        'Moved the YouTube Description Templates Studio and per-video Description Builder directly into the Packaging hub, with quick shortcuts from Settings and every game card.'
      ]
    },
    {
      version: '2.6.0',
      title: 'YouTube Description Templates Studio & Per-Video Description Builder',
      items: [
        'Added a dedicated YouTube Description Templates Studio (Settings → YouTube, or Ctrl+K → YouTube Description Templates) supporting multiple named templates with structured Intro, Music included, SFX & standard credits, Attached videos / links, and Base hashtags.',
        'Added a YouTube link & credit helper (+ Insert) that formats Track [https://youtube.com/…] video pills and @Channel handles in exact YouTube syntax, plus a Quick Snippets bar for one-click reusable credits (e.g. @Mewmore, My SFX Folder, Epidemic Sounds).',
        'Added a collapsible YOUTUBE DESCRIPTION builder right inside every game card drawer (with per-video intro, extra music/tracks, + Auto tags, live YouTube-formatted preview with 5,000-character counter, and one-click Copy YouTube Description).'
      ]
    },
    {
      version: '2.5.6',
      title: 'Fluid Card-Fan Transitions & App-Wide Motion Polish',
      items: [
        'Opening a multi-part card fan now smoothly fades out the redundant PART 1 / N PARTS badge & cover stamp, glides the play button left to clear the right-edge part bar, and smoothly scales down the game logo to fit.',
        'Added fluid, hardware-accelerated transitions across the app (view switches, modal pop-ins, toast & bulk bar slide-ups, and tactile button/card hover & press feedback) with full prefers-reduced-motion support.'
      ]
    },
    {
      version: '2.5.5',
      title: 'Floating Card Fan, Right-Edge Part Tabs & Tactile Hover Pull-Out',
      items: [
        'Fanned multi-part card stacks now float cleanly above column headers and edges with zero clipping while remaining anchored in the exact same position.',
        'Added crisp right-edge part number tabs (P1, P2, P3…) peeking out of the fanned hand, and simplified the duplicate cards behind Part 1 so every part is immediately clear and easy to click.',
        'Hovering a fanned card now gently tugs it outward along its own angle — like pulling a card from a real hand — instead of straightening it out.'
      ]
    },
    {
      version: '2.5.4',
      title: 'Anchored Smooth Card Fan Animation & Natural Part Layering',
      items: [
        'Multi-part card stacks now smoothly animate open and closed right in place without re-rendering the board or shifting the column — the left-edge fan button stays anchored right where you clicked, centered on the middle card.',
        'Tightened the vertical overlap between fanned cards so they stay compact and close together like a real hand of playing cards.',
        'Natural card layering: Part 1 is always on the top layer, Part 2 underneath, Part 3 underneath that (hover any card to bring it forward and select it).'
      ]
    },
    {
      version: '2.5.3',
      title: 'Playing-Card Vertical Fan & Subtle Format Eyebrow',
      items: [
        'Refined the Video Format indicator on board cards to a subtle 2px top accent hairline + quiet micro-label text (with a tiny colored dot, no pill box or heavy bar) so formats are clear without visual noise.',
        'Upgraded the in-place multi-part card fan to match a real playing-card hand: cards overlap vertically with Part 1 angled upward behind, the middle part straight and forward in front, and the final part angled downward behind — hover any part to straighten and select it.'
      ]
    },
    {
      version: '2.5.2',
      title: 'In-Place Vertical Card Fan & Unmistakable Video Format Badges',
      items: [
        'Replaced the pop-out fan overlay with an in-place vertical fan right on the board: clicking a stacked deck\'s left edge lifts the deck slightly and fans Part 1 (top), middle parts, and the last part (bottom) vertically from the right edge.',
        'Removed the stacked-card bottom edge from individual part cards so only a collapsed multi-part stack looks like a deck of cards.',
        'Made the top Video Format ribbon (🏆 HIT LIST, 🎬 SUPERCUT, ⚡ BITE, 😂 FUNNY) always visible with bold pill badges whenever a format is assigned, and removed the faint background glow so formats never collide with stage colors.'
      ]
    },
    {
      version: '2.5.1',
      title: 'Card Clipping Fix & Collapsible Multi-Part Card Stacks',
      items: [
        'Fixed a flexbox regression where columns with many cards squished and clipped card pills/studios instead of scrolling smoothly.',
        'Combined multi-part videos of the same game in the same column into a single stacked card deck to declutter the board — click the left-edge spine on the stack to fan out all parts like a hand of cards and pick any part.'
      ]
    },
    {
      version: '2.5.0',
      title: 'Distinctive Format & Part Cards, YouTube Templates, A/B Poll PNG, Pick Next, Bulk Select & Multi-List Hit List',
      items: [
        'Distinctive Planner Cards: Color-coded top format ribbons with icons (🏆 HIT LIST, 🎬 SUPERCUT, ⚡ BITE, 😂 FUNNY) and dual-color ribbons for multi-format cards, plus stacked-deck edges, high-contrast PART X/Y badges, and P# poster stamps for multi-part series.',
        'YouTube Upload Speed-Ups: Added a reusable YouTube Description Template in Settings → YouTube with one-click "Copy YT Description" inside Packaging, plus "Export A/B PNG" in the Thumbnail Checker for instant Discord poll images.',
        'Backlog & Board Power Tools: Added column sorting (Hype, Shortest/Longest Time-to-Beat, Release Date, Target Date) on Backlogged & Planned, a "🎲 Pick Next" roller modal, and ☑ Bulk Multi-Select mode to move, tag, or shelve multiple cards at once.',
        'Home & Journal Upgrades: Added a "📅 Releasing Soon" alert strip on Home for Radar games launching within 7 days, and added 📌 Pin to Top + interactive Markdown checklists (- [ ]) in the Studio Journal.',
        'Hit List Profiles & Fixes: Added multiple named Hit List profiles (switch between Main, GOTY, Horror, etc. with live OBS sync), fixed the OLED Black theme, and fixed the 5-tab Mobile Companion bottom navigation.'
      ]
    },
    {
      version: '2.4.0',
      title: 'A/B Thumbnail Compare, Radar Calendar Reminders, Ctrl+K Palette, OLED Theme & Mobile Parity',
      items: [
        'Thumbnail Checker: Added A/B Feed Compare view (compare V1/V2/V3 side-by-side in a mock YouTube Home grid), YouTube Light/Dark Mode toggle, and Grayscale + Squint Blur readability checks.',
        'Game Radar: Added Platform filter pills (PC, PlayStation, Xbox, Switch), Time Window toggle (30D / 4 MO / 1 YR), Quick Peek preview modal with IGDB summary, and one-click 📅 Add to Calendar to track specific game release dates directly on your Calendar.',
        'Home & Daily Flow: Added live checklist progress bars and target-date countdown badges to Home cards, a Global Command Palette (Ctrl+K) to jump to any game or page instantly, and Related Parts / Formats quick-switcher chips inside the Game Editor.',
        'Themes & Backup: Added the new OLED Black theme (true pitch-black canvas) and one-click Full Studio Backup Export / Restore in Settings → Data & Backup.',
        'Mobile Companion App: Added the Home spotlight (Recording / Writing / Editing with checklist progress) and Radar tab (live IGDB upcoming hype on Wi-Fi + synced Calendar release reminders on the go).'
      ]
    },
    {
      version: '2.3.1',
      title: 'Hit List Sizing Fix, Instant Home Launch & Radar Sorting/Resizing',
      items: [
        'Fixed squeezed Hit List header buttons (such as PREP ENTRY) and oversized/cramped Board Controls sidebar typography with explicit, clean sizing.',
        'Eliminated the sub-second board/header flash on startup by injecting the startup view server-side before the first paint (and redirecting straight to Hit List when configured as your start page).',
        'Upgraded Game Radar with By Month (grouped monthly sections), By Date, and By Hype sorting, plus S / M / L poster size controls.'
      ]
    },
    {
      version: '2.3.0',
      title: 'Home Landing Page, Game Radar, Hit List Sidebar & Scratchpad Polish',
      items: [
        'Added a full-screen Home landing page on launch (with no top header clutter) highlighting your active videos in Recording, Writing, and Editing, plus large hoverable workspace tiles below for Board, Calendar, Stats, Journal, Thumbnail, Radar, and Hit List.',
        'Added "Open on launch" in Settings → Appearance so you can start on Home or jump straight into any page (Board, Calendar, Stats, Journal, Thumbnail, Radar, or Hit List). Clicking the Cr logo returns to Home anytime.',
        'Added the RADAR page powered by your existing IGDB connection: browse the most hyped upcoming releases (next 4 months) and trending recent releases (last 45 days), with one-click + Backlog and + Planned imports.',
        'De-cluttered the Hit List header bar by moving SFX Mute and Background/Chroma controls into the sidebar, and reorganized Board Controls into 6 clean, collapsible sections.',
        'Fixed the Scratchpad font inside the Game Editor to a calm, comfortable note-taking font (13.5px Inter/system sans, normal weight, relaxed line height).'
      ]
    },
    {
      version: '2.2.3',
      title: 'Visual Polish & Redesigned Cr App Icon',
      items: [
        'Redesigned the Critical Hit Studio Cr icon in a crisp Adobe Creative Suite style (sharp crimson border, deep dark interior, centered Cr) across Windows, header, and Android.',
        'Fixed vertical pill/chip text alignment and lightened scrollbars to clean light grey in the Discord theme.',
        'Theme-styled studio names on board cards: Discord formats studios as @handles (e.g. Bloober Team → @blooberteam), and ISAC // SHD formats them in ALL_CAPS_WITH_UNDERSCORES.'
      ]
    },
    {
      version: '2.2.2',
      title: 'Standalone THUMBNAIL Checker Page',
      items: [
        'Moved the YouTube Thumbnail Safe-Area & Multi-Device Checker out of the Game Editor modal into its own top-level THUMBNAIL tab in the header.',
        'Browse every thumbnail imported into Critical Hit Studio in a left-hand library, sorted either By Stage (e.g. Editing → HIT LIST - DISPATCH) or By Import Date, plus + Import for standalone tests.',
        'Added a one-click "Open in Thumbnail Checker ↗" button inside Packaging (and clicking any attached thumbnail jumps straight to it) so the Game Editor stays clean and uncluttered.'
      ]
    },
    {
      version: '2.2.1',
      title: 'Full YouTube Thumbnail Safe-Area & Multi-Device Checker',
      items: [
        'Upgraded the in-editor Thumbnail Preview into a full YouTube Thumbnail Checker with 5 live views: Safe Area, Desktop Home, Desktop Sidebar (168px), Mobile Feed, and TV Preview.',
        'Added toggleable YouTube overlays: 10% Text Safe Margins, Duration Badge (Standard / Long-form / LIVE / Custom), Desktop Hover Actions (Watch Later + Queue), and Watched Progress Bar.',
        'One-click title candidate switcher (T1 / T2 / T3) + live title testing alongside your real channel avatar and handle.'
      ]
    },
    {
      version: '2.2.0',
      title: 'Thumbnail Previews, Multi-Format / Parts & One-Click Updater',
      items: [
        'Attach up to 3 thumbnail versions (PNG/JPG/WebP) inside Packaging with winner picker and a built-in YouTube feed card preview.',
        'Multi-format toggle pills per card (tag a recording game as both Hit List & Supercut), plus one-click Split into separate cards and + Add Part (PT 1 / PT 2 badge, without double-counting Hours Played).',
        'Built-in GitHub Releases Updater: automatic update badge in the top bar, one-click Download & Install on Windows, and APK update alerts on Android.',
        'Moved the Public Hype indicator under Ownership on the left of board cards as fire symbols (🔥).'
      ]
    },
    {
      version: '2.1.0',
      title: 'Mobile Companion App & Cloud Sync',
      items: [
        'Mobile Companion UI (/mobile) & Android .apk build pipeline via Capacitor + GitHub Actions.',
        'Press-and-hold 8-icon + center ✕ floating stage mover (plus one-tap ⇄ move button) with haptic feedback and Undo.',
        'Bottom tab bar (Board, Calendar, Journal, Stats), floating + button, and focused mobile Game Sheet (no desktop/OBS clutter).',
        'Optional real-time Firebase Cloud Sync (Email/Password login) in Settings → Data & Backup and on Mobile, with automatic PC ↔ Phone poster sync.',
        'Added this in-app Changelog tab in Settings.'
      ]
    },
    {
      version: '2.0.0 – 2.0.2',
      title: 'Themes & Quick-Filter Polish',
      items: [
        'Added 3 distinct UI themes in Settings → Appearance: Vanilla, ISAC // SHD (The Division 2 frosted-glass HUD), and Discord (Dark + Blurple).',
        'Themes apply server-side with zero load flash and style only the Planner and Hit List top header—leaving the Hit List board and OBS overlay untouched.',
        'Moved Filter, Hide Archived, and Simple Mode controls to the right side of the quick-filter bar and improved pill contrast across ISAC and Discord themes.'
      ]
    },
    {
      version: '1.9.3',
      title: 'Spoiler-Free VS Cards & Simple Board Mode',
      items: [
        'Head-to-Head (VS) overlay now displays only the banner and centered logo for a clean, spoiler-free reveal.',
        'Added 3 live-switchable victor animations (mirrored to OBS): Knockout Smash, Golden Coronation, and Critical Hit Slash.',
        'Added Simple Mode toggle on the Planner board to strip every card down to poster + title/logo + studio only.'
      ]
    },
    {
      version: '1.9.2',
      title: 'Collapsible Editor & Staged VS Reveals',
      items: [
        'Made every section in the Game Editor collapsible.',
        'Removed 9:16 Vertical Reveal Mode from the Hit List.',
        'Added staged Head-to-Head (VS) intros (press V to fly in contenders one at a time) and victor crowning (hotkeys 1 / 2).'
      ]
    },
    {
      version: '1.9.1',
      title: '2-Pane Settings & Essentials Reorder',
      items: [
        'Redesigned Settings into a clean 2-pane sidebar modal (Appearance, Workflow, YouTube, IGDB & Art, Data & Backup).',
        'Reordered Essentials quick-launch rows: App Launch → Script → Project / Footage Folder.',
        'Locked app branding to Critical Hit Studio.'
      ]
    },
    {
      version: '1.9.0',
      title: 'Personalization, Quick-Filters, Recap & VS Compare',
      items: [
        'Customizable Vanilla accent colour, optional Hit List tab toggle, and optional Numeric Scores toggle (off by default).',
        'Editable Video Formats and Ownership labels, plus a 2-step Quick Setup wizard on empty boards.',
        'Added Quick-Filter bar (Video Format pills + Platform & Series dropdowns), Series grouping, Project/Footage folder picker, and Import Recent YouTube Uploads.',
        'Added Monthly & Year-End Recap card in Stats with Copy Recap.',
        'Introduced the Head-to-Head (VS) Compare overlay on the Critical Hit List.'
      ]
    },
    {
      version: '1.8.4 – 1.8.5',
      title: 'Channel Avatar, Local Scripts & Public Uploads Picker',
      items: [
        'Added local caching for your linked YouTube channel avatar in the top bar (Channel Avatar → YouTube Studio → Settings).',
        'Added toggle for the video buffer bar in Settings (off by default).',
        'Added local PC script file picker (Browse…) alongside Google Docs links, plus a public YouTube uploads dropdown in Publishing.',
        'Fixed a regex escape bug in planner.js (v1.8.5).'
      ]
    },
    {
      version: '1.8.3',
      title: 'YouTube Channel Linking & 50/50 Advanced Layout',
      items: [
        'Balanced the Advanced Game Editor into a clean 50/50 two-column layout.',
        'Added YouTube channel linking (@handle or URL) with top-bar handle, deep-linked YouTube Studio button, per-video Studio ↗ link, and Stats channel snapshot.'
      ]
    },
    {
      version: '1.8.1 – 1.8.2',
      title: 'De-bloating the Editor',
      items: [
        'Stripped out manual Moments timestamping, clip-budget trackers, Video Plan, Beat Outline, and After It\'s Up bloat.',
        'Replaced with an optional collapsible Scratchpad (auto-migrating any legacy moments) with Your Take and Cold Open inside.',
        'Streamlined Simple mode to Essentials + Game Details and replaced the inline editor Journal box with a one-click JOURNAL IT button.'
      ]
    },
    {
      version: '1.8.0',
      title: 'Video Formats, Journal & Google Calendar Export',
      items: [
        'Introduced Video Formats, Simple/Advanced editor modes, standalone Journal tab, .ics Google Calendar export, and automatic logo margin trimming.',
        'Removed Viewer Requests.'
      ]
    },
    {
      version: '1.6.0 – 1.7.0',
      title: 'Award Layouts, Held Pop Animation & Pipeline Insights',
      items: [
        'Added per-entry Hit List award layouts (3 looks: Laurel, Medal, Neon Hex), held pop-in animation (hotkey A), arrow-key panning, and uniform 92px entry rows.',
        'Added days-in-stage alerts for Writing/Editing, upload schedule slots, and "Where the time goes" Stats.',
        'Added the red Cr app icon, version display in the top bar, and zero-flicker font loading.'
      ]
    },
    {
      version: '1.3.0 – 1.5.0',
      title: 'Foundation: Awards, SteamGridDB, Launchers & IGDB',
      items: [
        'Added Hit List Special Awards, SteamGridDB poster/banner/logo picker, game launcher shortcuts, Calendar drag-and-drop, and customizable board card chips.',
        'Added IGDB theme-aware genre ordering, stage checklists, YouTube video stats, Stats view, and 10-second Delete Undo.'
      ]
    }
  ];
}));
