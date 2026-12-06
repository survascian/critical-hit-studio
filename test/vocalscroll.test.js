'use strict';
// Unit tests for Vocalscroll converter, cue/color tagging, section formatting & spoken runtime analysis.
const assert = require('assert');
const VS = require('../public/vocalscroll.js');

// 1. Plain script adaptation: ACT headings, {cues}, (CHECK:) notes
const raw = `ACT 1: COLD OPEN

PHANTOM BLADE ZERO...is the Anti-Sekiro. {FLEX ALERT}

You can pause! {CLIP: eating pizza}

They give you (CHECK: 6 or 7?) puppet shows.`;

const adapted = VS.adaptPlainToVocalscroll(raw, { sectionStyle: 'hash' });
assert(adapted.includes('# ACT 1: COLD OPEN'), 'ACT heading converted to #');
assert(adapted.includes('[color=gray]{FLEX ALERT}[/color]'), 'cue wrapped in gray');
assert(adapted.includes('[color=gray]{CLIP: eating pizza}[/color]'), 'CLIP cue wrapped in gray');
assert(adapted.includes('[color=red](CHECK: 6 or 7?)[/color]'), 'CHECK note wrapped in red');

// 2. Idempotency (running adapt twice never double-wraps tags)
const adapted2 = VS.adaptPlainToVocalscroll(adapted, { sectionStyle: 'hash' });
assert.strictEqual(adapted2, adapted, 'adaptPlainToVocalscroll is idempotent');

// 3. Alternative section styles
const br = VS.adaptPlainToVocalscroll('# ACT 2: COMBAT\nHello world', { sectionStyle: 'brackets' });
assert(br.startsWith('[ACT 2: COMBAT]'), 'brackets section style works');
const dbl = VS.adaptPlainToVocalscroll('# ACT 2: COMBAT\nHello world', { sectionStyle: 'double' });
assert(dbl.startsWith('[[ACT 2: COMBAT]]'), 'double brackets section style works');

// 4. Color classifier (Google Docs yellow, red, gray, normal black/white)
assert.strictEqual(VS.classifyColor([255, 215, 0]), 'yellow');
assert.strictEqual(VS.classifyColor([224, 102, 102]), 'red');
assert.strictEqual(VS.classifyColor([153, 153, 153]), 'gray');
assert.strictEqual(VS.classifyColor([0, 0, 0]), null);
assert.strictEqual(VS.classifyColor([255, 255, 255]), null);

// 5. Spoken word count excludes section markers & gray edit cues
const stats = VS.analyzeScript('# ACT 1: INTRO\nOne two three four [color=gray]{CLIP: ignore these five words}[/color] five.', 150);
assert.strictEqual(stats.words, 5, 'spoken word count excludes gray cues and section headers');
assert.strictEqual(stats.cueCount, 1, 'counts cues accurately');
assert.strictEqual(stats.sections.length, 1, 'extracts sections');

// 6. Visual preview renders color spans & section anchors
const html = VS.renderPreviewHtml('# ACT 1: INTRO\n[color=yellow]Boom[/color] [color=gray]{X}[/color]');
assert(html.includes('data-vs-sec="0"'), 'preview includes section jump target');
assert(html.includes('vs-c-yellow'), 'preview renders yellow span');
assert(html.includes('vs-c-gray'), 'preview renders gray span');

console.log('ALL PASSED (Vocalscroll adapter, colors, idempotency, spoken runtime & preview)');
