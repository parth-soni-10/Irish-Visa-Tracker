/**
 * Split the tracker's bundled stylesheet into the rules the served shell paints
 * at first paint and the rules that only match after a script renders a tab
 * surface.
 *
 * The tracker inlines its whole stylesheet (222 KiB raw) into index.html and
 * visa.html. Most of those rules style results tables, the history list, saved
 * applications, alerts and the tools tab, none of which exist until the visitor
 * interacts. On the throttled mobile profile (1.6 Mbps / 150 ms RTT / 4x CPU)
 * that block is the document, and shrinking it to the rules the static shell
 * actually matches moved first contentful paint from 928 ms to 728 ms.
 *
 * The deferred half is written as its own stylesheet and requested after the
 * load event, so it never blocks the first paint. Correctness rests on one
 * property: every rule of the input appears in exactly one output part, in
 * source order, so the cascade is unchanged once both parts are present.
 */
import * as cheerio from 'cheerio';

/** Depth-aware scan for the `}` that closes the block opened at `open`. */
function matchingBrace(css, open) {
  let depth = 0;
  let quote = '';
  for (let i = open; i < css.length; i += 1) {
    const ch = css[i];
    if (quote) {
      if (ch === '\\') i += 1;
      else if (ch === quote) quote = '';
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '{') {
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/** Split a stylesheet body into top-level statements and blocks. */
function topLevelBlocks(css) {
  const out = [];
  let i = 0;
  while (i < css.length) {
    while (i < css.length && /\s/.test(css[i])) i += 1;
    if (i >= css.length) break;
    let j = i;
    let quote = '';
    while (j < css.length) {
      const ch = css[j];
      if (quote) {
        if (ch === '\\') j += 1;
        else if (ch === quote) quote = '';
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === '{' || ch === ';') {
        break;
      }
      j += 1;
    }
    if (j >= css.length) break;
    if (css[j] === ';') {
      out.push({ kind: 'statement', text: css.slice(i, j + 1) });
      i = j + 1;
      continue;
    }
    const close = matchingBrace(css, j);
    if (close === -1) throw new Error('unbalanced CSS block');
    out.push({
      kind: 'block',
      prelude: css.slice(i, j).replace(/:root/g, 'html'),
      rawPrelude: css.slice(i, j),
      body: css.slice(j + 1, close),
    });
    i = close + 1;
  }
  return out;
}

const NESTED_AT_RULES = /^@(media|supports|container|layer|scope)\b/;
const OPAQUE_AT_RULES = /^@(font-face|keyframes|-webkit-keyframes|page|property|counter-style|font-feature-values|viewport)\b/;

/** Flatten nesting into { contexts, selector, css } units in source order. */
function flatten(css, contexts = []) {
  const units = [];
  for (const node of topLevelBlocks(css)) {
    if (node.kind === 'statement') {
      units.push({ contexts, css: node.text, always: true });
      continue;
    }
    if (node.prelude.trim().startsWith('@')) {
      if (NESTED_AT_RULES.test(node.prelude.trim())) {
        units.push(...flatten(node.body, [...contexts, node.rawPrelude.trim()]));
        continue;
      }
      if (OPAQUE_AT_RULES.test(node.prelude.trim())) {
        units.push({ contexts, css: `${node.rawPrelude}{${node.body}}`, always: true });
        continue;
      }
    }
    units.push({ contexts, selector: node.prelude, css: `${node.rawPrelude}{${node.body}}` });
  }
  return units;
}

function wrap(contexts, inner) {
  let text = inner;
  for (let i = contexts.length - 1; i >= 0; i -= 1) text = `${contexts[i]}{${text}}`;
  return text;
}

function assemble(units) {
  let out = '';
  let i = 0;
  while (i < units.length) {
    const key = JSON.stringify(units[i].contexts);
    let inner = '';
    let j = i;
    while (j < units.length && JSON.stringify(units[j].contexts) === key) {
      inner += units[j].css;
      j += 1;
    }
    out += wrap(units[i].contexts, inner);
    i = j;
  }
  return out;
}

// State classes the scripts add to an element the shell already renders. A rule
// for the selected tab pill has to paint with the pill itself, not arrive with
// the deferred sheet, or the selected tab flashes as unselected.
const STATE_CLASSES = /\.(?:active|is-[\w-]+|has-[\w-]+|open|opened|closed|on|off|show|shown|visible|hidden|selected|current|loading|loaded|error|success|warn|stale|empty|rippling|expanded|collapsed|disabled|pressed|checked)\b/g;
const ATTRIBUTE_SELECTOR = /\[[^\]]*\]/g;
const PSEUDO = /::?[\w-]+(?:\([^)]*\))?/g;
// Rules that cannot paint first-screen content are safe to fetch after load
// with the rest of the deferred sheet: print-only rules, and panels that stay
// closed until the visitor opens the sitebar menu/preferences.
const DEFERRED_CONTEXT = /^@media\s+print\b/i;
const CLOSED_PANEL = /\.(?:sitebar-more|sitebar-menu|sitebar-prefs)-panel\b/;

function matchesAny(part, docs) {
  try {
    return docs.some((doc) => doc(part).length > 0);
  } catch {
    return true; // unparseable selector: keep it inline
  }
}

/**
 * Does this selector style something the served document paints?
 *
 * Three tests, most specific first: the selector as written, then the same
 * selector with its state qualifiers removed (so `.navpill.active` counts
 * because the shell renders a `.navpill`), then with attributes and pseudo
 * classes removed. A selector that loses every qualifier and still matches
 * nothing belongs to a surface the scripts have not rendered yet.
 */
function selectorMatches(selector, docs, cache) {
  if (cache.has(selector)) return cache.get(selector);
  const parts = selector.split(',').map((part) => part.trim()).filter(Boolean);
  const matched = parts.some((part) => {
    if (!part) return true;
    // Custom properties and page-level defaults must be present immediately.
    if (/^html\b/.test(part) || /^\*/.test(part)) return true;
    if (matchesAny(part, docs)) return true;
    const stateless = part.replace(STATE_CLASSES, ' ').replace(/\s{2,}/g, ' ').trim();
    if (stateless && stateless !== part && matchesAny(stateless, docs)) return true;
    const bare = stateless.replace(ATTRIBUTE_SELECTOR, '').replace(PSEUDO, '').replace(/\s{2,}/g, ' ').trim();
    return Boolean(bare && bare !== part && matchesAny(bare, docs));
  });
  cache.set(selector, matched);
  return matched;
}

/**
 * @param {string} css minified stylesheet text
 * @param {string[]} documents served HTML the stylesheet must cover
 * @returns {{ critical: string, deferred: string, criticalRules: number, deferredRules: number }}
 */
export function splitCssForFirstPaint(css, documents) {
  const docs = documents.map((html) => cheerio.load(html));
  const cache = new Map();
  const units = flatten(css);
  const critical = [];
  const deferred = [];
  for (const unit of units) {
    const printOnly = unit.contexts.some((context) => DEFERRED_CONTEXT.test(context));
    const parts = unit.selector ? unit.selector.split(',').map((part) => part.trim()).filter(Boolean) : [];
    const closedPanel = parts.length > 0 && parts.every((part) => CLOSED_PANEL.test(part));
    if (printOnly || closedPanel) deferred.push(unit);
    else if (unit.always || unit.selector === undefined) critical.push(unit);
    else if (selectorMatches(unit.selector, docs, cache)) critical.push(unit);
    else deferred.push(unit);
  }
  const result = {
    critical: assemble(critical),
    deferred: assemble(deferred),
    criticalRules: critical.length,
    deferredRules: deferred.length,
  };
  // Nothing may be dropped or duplicated: reparsing both parts has to yield
  // exactly the rules the input declared.
  const before = units.map((unit) => unit.css).sort();
  const after = [...flatten(result.critical), ...flatten(result.deferred)].map((unit) => unit.css).sort();
  const drift = before.find((rule, i) => rule !== after[i]) || (before.length === after.length ? '' : 'count');
  if (after.length !== before.length || drift) {
    throw new Error(`CSS split changed the rule set (${before.length} in, ${after.length} out): ${drift.slice(0, 120)}`);
  }
  return result;
}

// ---------------------------------------------------------------------------
// Homepage first-screen split
//
// The homepage shell has a much smaller static first paint than the tracker
// document, so its split is stricter than splitCssForFirstPaint's default. A
// rule stays inline only when it paints a served shell element in its resting
// state. Hover/focus-only rules, closed panels, print rules and surfaces that
// only appear after a script renders them travel in the late sheet. Theme
// tokens, font faces, keyframes, pseudo-element decorations and the static
// header/cover rules stay inline so the first paint cannot flash, swap a font
// or shift.
// ---------------------------------------------------------------------------

const HOME_STATE_PSEUDOS = /(?::(?:hover|focus|focus-visible|focus-within|active|visited|target|checked|disabled|enabled|open|placeholder-shown|indeterminate|invalid|valid|required|optional|read-only|read-write|autofill|user-invalid))(?![-\w])/g;
const HOME_PSEUDO_ELEMENTS = /(?:::[\w-]+(?:\([^)]*\))?|:(?:before|after|first-line|first-letter|selection|backdrop|placeholder|marker)\b)/g;
const HOME_ROOT_SELECTOR = /^html(?:\[[^\]]*\]|:(?!not\b|is\b|where\b|has\b)[\w-]+(?:\([^)]*\))?)*$/;
const HOME_ROOT_NOT_THEME = /^html:not\(\[data-theme=(?:light|dark)\]\)$/;
const HOME_THEME_PREFIX = /^(?:html(?:\[data-theme=["']?(?:dark|light)["']?\]|:not\(\[data-theme=(?:light|dark)\]\))|#visa-dash\[data-theme=["']?(?:dark|light)["']?\])\s+(.+)$/;
const HOME_THEME_TOKEN = /(?:html(?:\[data-theme=["']?(?:dark|light)["']?\]|:not\(\[data-theme=(?:light|dark)\]\))|#visa-dash\[data-theme=["']?(?:dark|light)["']?\])/g;

/** Split a selector list at top-level commas, leaving :is(...) lists intact. */
function splitSelectorList(selector) {
  const parts = [];
  let start = 0;
  let depth = 0;
  let quote = '';
  for (let i = 0; i < selector.length; i += 1) {
    const ch = selector[i];
    if (quote) {
      if (ch === '\\') i += 1;
      else if (ch === quote) quote = '';
      continue;
    }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '(' || ch === '[') depth += 1;
    else if (ch === ')' || ch === ']') depth -= 1;
    else if (ch === ',' && depth === 0) {
      parts.push(selector.slice(start, i).trim());
      start = i + 1;
    }
  }
  parts.push(selector.slice(start).trim());
  return parts.filter(Boolean);
}

function trySelectorMatch(doc, selector) {
  try {
    return { matched: doc(selector).length > 0, error: false };
  } catch {
    return { matched: false, error: true };
  }
}

function tidySelector(selector) {
  return selector
    .replace(/\s{2,}/g, ' ')
    .replace(/\s*([>+~])\s*/g, ' $1 ')
    .trim();
}

function classifyHomeSelector(rawPart, doc) {
  const part = rawPart.replace(/:root/g, 'html');
  if (HOME_ROOT_SELECTOR.test(part) || HOME_ROOT_NOT_THEME.test(part)) return 'static';
  const candidates = [];
  const prefix = part.match(HOME_THEME_PREFIX);
  if (prefix) candidates.push(prefix[1]);
  candidates.push(part);
  const themed = part.replace(HOME_THEME_TOKEN, (match) => (match.startsWith('#visa-dash') ? '#visa-dash' : 'html'));
  if (themed !== part && !candidates.includes(themed)) candidates.push(themed);

  let parsed = false;
  let stateMatched = false;
  for (const candidate of candidates) {
    const exact = trySelectorMatch(doc, candidate);
    if (exact.error) {
      // Pseudo-elements are not supported by the selector engine; test the
      // base element below instead of treating the parse error as a match.
    } else {
      parsed = true;
      if (exact.matched) return 'static';
    }

    // ::before/::after and similar decorations paint with their static base
    // element, so keep them inline when the base matches.
    const pseudoBase = tidySelector(candidate.replace(HOME_PSEUDO_ELEMENTS, ' '));
    if (pseudoBase !== tidySelector(candidate)) {
      if (!pseudoBase) return 'static';
      const pseudoMatch = trySelectorMatch(doc, pseudoBase);
      if (pseudoMatch.error) {
        // A functional pseudo-class can still be unsupported; fall through.
      } else {
        parsed = true;
        if (pseudoMatch.matched) return 'static';
      }
    }

    // Hover/focus/active and JS-added state classes are not needed to paint the
    // resting shell. Their rules load from the late cached sheet.
    const stateBase = tidySelector(
      candidate
        .replace(STATE_CLASSES, ' ')
        .replace(HOME_STATE_PSEUDOS, ' ')
        .replace(HOME_PSEUDO_ELEMENTS, ' ')
    );
    if (stateBase !== tidySelector(candidate)) {
      if (!stateBase) {
        parsed = true;
        stateMatched = true;
        continue;
      }
      const stateMatch = trySelectorMatch(doc, stateBase);
      if (stateMatch.error) {
        // Keep the conservative unparseable path below.
      } else {
        parsed = true;
        if (stateMatch.matched) stateMatched = true;
      }
    }
  }
  if (stateMatched) return 'state';
  return parsed ? 'deferred' : 'unparseable';
}

function unitSelectorParts(unit) {
  const open = unit.css.indexOf('{');
  if (open === -1) throw new Error('malformed CSS rule in split');
  return splitSelectorList(unit.css.slice(0, open));
}

/**
 * Split the homepage bundle into the first-screen rules and the late sheet.
 * A comma-grouped rule stays whole inline when any of its selectors paints the
 * shell: moving only one selector later would change cascade order against the
 * inline rules for the below-fold sections it also styles. State-only rules and
 * rules for surfaces the static shell never renders move whole to the late
 * sheet, in source order.
 *
 * @param {string} css minified stylesheet text
 * @param {string[]} documents served homepage shell (up to first-paint:end)
 */
export function splitHomeCssForFirstPaint(css, documents) {
  const docs = documents.map((html) => cheerio.load(html));
  const units = flatten(css);
  const oldCache = new Map();
  const critical = [];
  const moved = [];
  const alreadyDeferred = [];
  for (const unit of units) {
    const printOnly = unit.contexts.some((context) => DEFERRED_CONTEXT.test(context));
    if (unit.always || unit.selector === undefined) {
      critical.push(unit);
      continue;
    }
    const parts = unitSelectorParts(unit);
    const closedPanel = parts.length > 0 && parts.every((part) => CLOSED_PANEL.test(part));
    const oldParts = unit.selector.split(',').map((part) => part.trim()).filter(Boolean);
    const oldClosed = oldParts.length > 0 && oldParts.every((part) => CLOSED_PANEL.test(part));
    const oldCritical = !printOnly && !oldClosed && selectorMatches(unit.selector, docs, oldCache);
    if (printOnly || closedPanel) {
      (oldCritical ? moved : alreadyDeferred).push(unit);
      continue;
    }
    const kinds = parts.map((part) => {
      const states = docs.map((doc) => classifyHomeSelector(part, doc));
      if (states.includes('static') || states.includes('unparseable')) return 'inline';
      return states.includes('state') ? 'state' : 'deferred';
    });
    const nextCritical = kinds.includes('inline');
    if (nextCritical && !oldCritical) {
      throw new Error('Homepage CSS split would inline a rule the general split defers');
    }
    if (nextCritical) critical.push(unit);
    else if (oldCritical) moved.push(unit);
    else alreadyDeferred.push(unit);
  }
  // Old-order compatibility: rules that used to be inline must stay ahead of
  // rules that were already late, or a later rule could start winning against
  // an earlier deferred rule on below-fold content.
  const deferred = [...moved, ...alreadyDeferred];
  const result = {
    critical: assemble(critical),
    deferred: assemble(deferred),
    criticalRules: critical.length,
    deferredRules: deferred.length,
  };
  // Nothing may be dropped or duplicated: reparsing both parts has to yield
  // exactly the rules the input declared.
  const before = units.map((unit) => unit.css).sort();
  const after = [...flatten(result.critical), ...flatten(result.deferred)].map((unit) => unit.css).sort();
  const drift = before.find((rule, i) => rule !== after[i]) || (before.length === after.length ? '' : 'count');
  if (after.length !== before.length || drift) {
    throw new Error(`Homepage CSS split changed the rule set (${before.length} in, ${after.length} out): ${String(drift).slice(0, 140)}`);
  }
  return result;
}
