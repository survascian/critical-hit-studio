'use strict';
// Vocalscroll Teleprompter converter, Google Docs HTML parser, visual preview renderer & runtime analyzer.
// Shared between browser (window.CHL_VOCALSCROLL) and Node tests (module.exports).
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CHL_VOCALSCROLL = api;
})(typeof self !== 'undefined' ? self : this, function () {

  function parseCssColor(raw) {
    const s = String(raw || '').trim().toLowerCase();
    if (!s) return null;
    if (s === 'yellow' || s === 'gold') return [255, 215, 0];
    if (s === 'red' || s === 'crimson') return [230, 50, 50];
    if (s === 'gray' || s === 'grey' || s === 'silver') return [140, 140, 140];
    const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/.exec(s);
    if (hex) {
      let h = hex[1];
      if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
      return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
    }
    const rgb = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/.exec(s);
    if (rgb) return [+rgb[1], +rgb[2], +rgb[3]];
    return null;
  }

  // Classify an RGB color into Vocalscroll tag colors: 'yellow' | 'red' | 'gray' | null (normal text)
  function classifyColor(rgb) {
    if (!rgb) return null;
    const [r, g, b] = rgb;
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    const diff = max - min;
    // Pure black/near-black or pure white/near-white = default normal body text
    if (max < 48 || min > 228) return null;
    // Low saturation mid-tones = gray (edit cues / stage directions)
    if (diff < 28 && max >= 75 && max <= 205) return 'gray';
    // Yellow / gold / amber highlight
    if (r >= 170 && g >= 135 && b <= 120 && (r - b) >= 65) return 'yellow';
    // Red / coral / crimson warning or spicy highlight
    if (r >= 155 && g <= 115 && b <= 115 && (r - g) >= 55 && (r - b) >= 55) return 'red';
    return null;
  }

  function formatSection(title, style) {
    const clean = String(title || '').replace(/^#+\s*/, '').replace(/^\[\[?/, '').replace(/\]?\]$/, '').trim();
    if (!clean) return '';
    if (style === 'brackets') return `[${clean}]`;
    if (style === 'double') return `[[${clean}]]`;
    return `# ${clean}`;
  }

  // Parse Google Docs <style> rules like `.c4{color:#e06666;font-weight:700}` into a class->color map
  function extractClassColors(html) {
    const map = Object.create(null);
    const styleBlocks = String(html || '').match(/<style\b[^>]*>([\s\S]*?)<\/style>/gi) || [];
    styleBlocks.forEach((blk) => {
      const css = blk.replace(/<\/?style[^>]*>/gi, '');
      const re = /\.([a-zA-Z0-9_-]+)\s*\{([^}]*)\}/g;
      let m;
      while ((m = re.exec(css))) {
        const cls = m[1];
        const body = m[2];
        const bgM = /background-color\s*:\s*([^;]+)/i.exec(body);
        const fgM = /(?:^|;)\s*color\s*:\s*([^;]+)/i.exec(body);
        const bgCol = bgM ? classifyColor(parseCssColor(bgM[1])) : null;
        const fgCol = fgM ? classifyColor(parseCssColor(fgM[1])) : null;
        const pick = bgCol || fgCol;
        if (pick) map[cls] = pick;
      }
    });
    return map;
  }

  // Convert rich HTML (from Google Docs export or Ctrl+V clipboard) into Vocalscroll text
  function htmlToVocalscroll(html, opts) {
    const style = (opts && opts.sectionStyle) || 'hash';
    if (typeof DOMParser === 'undefined') {
      const stripped = String(html || '').replace(/<style[\s\S]*?<\/style>/gi, '').replace(/<[^>]+>/g, '\n');
      return adaptPlainToVocalscroll(stripped, opts);
    }
    const clsColors = extractClassColors(html);
    const doc = new DOMParser().parseFromString(String(html || ''), 'text/html');
    const body = doc.body;
    if (!body) return '';

    const colorOfEl = (el) => {
      if (!el || el.nodeType !== 1) return null;
      const st = el.getAttribute('style') || '';
      const bgM = /background-color\s*:\s*([^;]+)/i.exec(st);
      const fgM = /(?:^|;)\s*color\s*:\s*([^;]+)/i.exec(st);
      const bgCol = bgM ? classifyColor(parseCssColor(bgM[1])) : null;
      const fgCol = fgM ? classifyColor(parseCssColor(fgM[1])) : null;
      if (bgCol) return bgCol;
      if (fgCol) return fgCol;
      const clsList = (el.getAttribute('class') || '').split(/\s+/).filter(Boolean);
      for (const c of clsList) if (clsColors[c]) return clsColors[c];
      return null;
    };

    const walkInline = (node, inheritedColor) => {
      if (!node) return '';
      if (node.nodeType === 3) {
        const txt = node.nodeValue || '';
        if (!txt.trim()) return txt;
        if (inheritedColor) return `[color=${inheritedColor}]${txt}[/color]`;
        return txt;
      }
      if (node.nodeType !== 1) return '';
      const tag = node.tagName.toUpperCase();
      if (tag === 'BR') return '\n';
      if (tag === 'STYLE' || tag === 'SCRIPT') return '';
      const myCol = colorOfEl(node) || inheritedColor;
      let out = '';
      for (const ch of node.childNodes) out += walkInline(ch, myCol);
      return out;
    };

    const lines = [];
    const blocks = body.querySelectorAll('h1, h2, h3, h4, p, li, div');
    const visited = new Set();
    const isLeafBlock = (el) => !el.querySelector('h1, h2, h3, h4, p, li');

    blocks.forEach((el) => {
      if (visited.has(el) || !isLeafBlock(el)) return;
      visited.add(el);
      const tag = el.tagName.toUpperCase();
      const raw = walkInline(el, null)
        .replace(/\[\/color\](\s*)\[color=([a-z]+)\]/g, (m, sp, c, off, str) => {
          // Merge adjacent identical color tags
          const prev = str.slice(0, off).match(/\[color=([a-z]+)\][^[]*$/);
          return (prev && prev[1] === c) ? sp : m;
        })
        .replace(/\u00a0/g, ' ')
        .trim();
      if (!raw) return;
      if (/^H[1-4]$/.test(tag)) {
        const plain = raw.replace(/\[\/?color(?:=[^\]]+)?\]/gi, '').trim();
        if (plain) lines.push('\n' + formatSection(plain, style));
      } else {
        lines.push(raw);
      }
    });

    const combined = lines.length ? lines.join('\n\n') : (body.textContent || '');
    return adaptPlainToVocalscroll(combined, opts);
  }

  // Adapt plain or partially-tagged script text into clean Vocalscroll format
  function adaptPlainToVocalscroll(text, opts) {
    const style = (opts && opts.sectionStyle) || 'hash';
    const rawLines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
    const out = [];

    for (let i = 0; i < rawLines.length; i++) {
      let line = rawLines[i].trimEnd();
      const trimmed = line.trim();
      if (!trimmed) {
        if (out.length && out[out.length - 1] !== '') out.push('');
        continue;
      }

      // Already a section marker or looks like an ACT / CHAPTER heading
      const existingSec = /^(?:#+\s+(.+)|\[\[([^\]]+)\]\]|\[([^\]]+)\])$/.exec(trimmed);
      const actHeading = /^(ACT\s+\d+\s*[:\-–—].+|CHAPTER\s+\d+\s*[:\-–—].+|PART\s+\d+\s*[:\-–—].+|(?:COLD OPEN|INTRO|OUTRO)\s*[:\-–—].*)$/i.exec(trimmed);
      if (existingSec && !/^\[color=/i.test(trimmed)) {
        const secName = (existingSec[1] || existingSec[2] || existingSec[3] || '').trim();
        if (out.length && out[out.length - 1] !== '') out.push('');
        out.push(formatSection(secName, style));
        out.push('');
        continue;
      }
      if (actHeading && trimmed.length <= 90) {
        if (out.length && out[out.length - 1] !== '') out.push('');
        out.push(formatSection(trimmed.toUpperCase(), style));
        out.push('');
        continue;
      }

      // Wrap untagged {CUE} / {CLIP: ...} / {X} / {SFX: ...} in [color=gray]...[/color]
      line = line.replace(/(?:\[color=gray\])?(\{[^}\n]{1,220}\})(?:\[\/color\])?/gi, '[color=gray]$1[/color]');

      // Wrap untagged (CHECK: ...) notes in [color=red]...[/color]
      line = line.replace(/(?:\[color=red\])?(\(CHECK[^)\n]{0,120}\))(?:\[\/color\])?/gi, '[color=red]$1[/color]');

      // Collapse any accidentally nested identical color tags
      line = line.replace(/\[color=([a-z]+)\]\s*\[color=\1\]/gi, '[color=$1]').replace(/\[\/color\]\s*\[\/color\]/gi, '[/color]');

      out.push(line);
    }

    return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  }

  function analyzeScript(text, wpm) {
    const speed = Math.max(80, Math.min(260, Number(wpm) || 155));
    const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
    const sections = [];
    let cueCount = 0;
    const spokenLines = [];

    lines.forEach((line, idx) => {
      const t = line.trim();
      if (!t) return;
      const secM = /^(?:#+\s+(.+)|\[\[([^\]]+)\]\]|\[((?!color=|\/color)[^\]]+)\])$/.exec(t);
      if (secM) {
        sections.push({ idx, title: (secM[1] || secM[2] || secM[3] || '').trim() });
        return;
      }
      const cues = t.match(/\[color=gray\][\s\S]*?\[\/color\]|\{[^}]+\}/gi);
      if (cues) cueCount += cues.length;
      const spoken = t
        .replace(/\[color=gray\][\s\S]*?\[\/color\]/gi, ' ')
        .replace(/\{[^}]+\}/g, ' ')
        .replace(/\[\/?color(?:=[^\]]+)?\]/gi, ' ')
        .trim();
      if (spoken) spokenLines.push(spoken);
    });

    const words = spokenLines.join(' ').split(/\s+/).filter(Boolean).length;
    const totalSec = Math.round((words / speed) * 60);
    const mins = Math.floor(totalSec / 60);
    const secs = totalSec % 60;
    const runtime = words === 0 ? '0m' : (mins > 0 ? `~${mins}m ${String(secs).padStart(2, '0')}s` : `~${secs}s`);
    return { words, cueCount, sections, runtime, wpm: speed };
  }

  function renderPreviewHtml(text, escFn) {
    const esc = escFn || ((s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])));
    const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
    let secIdx = 0;
    return lines.map((line) => {
      const t = line.trim();
      if (!t) return '<div class="vs-gap"></div>';
      const secM = /^(?:#+\s+(.+)|\[\[([^\]]+)\]\]|\[((?!color=|\/color)[^\]]+)\])$/.exec(t);
      if (secM) {
        const title = (secM[1] || secM[2] || secM[3] || '').trim();
        return `<div class="vs-sec" data-vs-sec="${secIdx++}">${esc(title)}</div>`;
      }
      const safe = esc(line).replace(/\[color=([a-z]+)\]([\s\S]*?)\[\/color\]/gi, (m, col, inner) => {
        const c = col.toLowerCase();
        const cls = (c === 'yellow' || c === 'red' || c === 'gray' || c === 'grey' || c === 'green' || c === 'blue' || c === 'cyan') ? `vs-c-${c === 'grey' ? 'gray' : c}` : 'vs-c-yellow';
        return `<span class="${cls}">${inner}</span>`;
      });
      return `<p class="vs-p">${safe}</p>`;
    }).join('');
  }

  return { htmlToVocalscroll, adaptPlainToVocalscroll, analyzeScript, renderPreviewHtml, formatSection, classifyColor };
});
