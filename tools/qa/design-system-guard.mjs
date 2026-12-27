#!/usr/bin/env node
/**
 * Design-system guard.
 *
 * Fails when a page stylesheet uses a raw colour, spacing step, font size,
 * radius, shadow or border width that already has a --iv-* token in
 * styles/design-tokens.css. Token values equal the replaced values, so the
 * token must be used instead of the literal. See DESIGN.md.
 *
 *   node tools/qa/design-system-guard.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const TOKEN_FILE = 'styles/design-tokens.css';
export const PAGE_CSS = [
  'pages.css',
  'site-chrome.css',
  'analytics-chart.css',
  'styles/index.css',
  'styles/blueprint.css',
  'styles/monthly-report.css',
  'styles/wait-times.css',
  'styles/refusal-guide.css',
  'styles/seasonal.css',
  'styles/agent-widget.css',
  'styles/accuracy.css',
  'styles/bulk.css',
  'styles/coverage.css',
];

const COLOR_RE = /#[0-9a-fA-F]{8}\b|#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3,4}\b|(?:rgba?|hsla?|oklch)\([^()]*\)/g;
const DIM_RE = /(?<![\w.#-])(-?(?:\d+\.?\d*|\.\d+)(?:px|rem|em|%|pt))(?![\w-])/g;
const DIM_NO_PCT_RE = /(?<![\w.#-])(-?(?:\d+\.?\d*|\.\d+)(?:px|rem|em|pt))(?![\w-])/g;
const FONT_SHORTHAND_RE = /(?<![\w-])((?:\d+\.?\d*|\.\d+)(?:px|rem|em|pt))(?=\s*(?:\/|var\(|[A-Za-z]))/;
const SPACING_PROPS = new Set('margin margin-top margin-right margin-bottom margin-left padding padding-top padding-right padding-bottom padding-left gap row-gap column-gap outline-offset'.split(' '));
const BORDER_WIDTH_PROPS = new Set('border border-top border-right border-bottom border-left border-width border-top-width border-right-width border-bottom-width border-left-width outline outline-width'.split(' '));
const KEYWORDS = new Set(['none', 'inherit', 'initial', 'unset', 'revert', 'auto', 'transparent', 'currentcolor', 'highlight', 'invert']);
const CATEGORIES = [
  ['color', /^--c\d+$/],
  ['spacing', /^--s\d+$/],
  ['font-size', /^--t\d+$/],
  ['radius', /^--r\d+$/],
  ['border', /^--b\d+$/],
  ['shadow', /^--e\d+$/],
];

function stripComments(text) {
  return text.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '));
}

function dimZero(token) {
  const m = /^-?((?:\d+\.?\d*|\.\d+))/.exec(token);
  return Boolean(m) && Number(m[1]) === 0;
}

/** Run fn on the parts of a CSS value outside quoted strings and url(). */
function mapOutside(text, fn) {
  const out = [];
  let buf = '';
  let i = 0;
  const flush = () => { if (buf) { out.push(fn(buf)); buf = ''; } };
  while (i < text.length) {
    const ch = text[i];
    if (ch === '"' || ch === "'") {
      flush();
      let j = i + 1;
      while (j < text.length) {
        if (text[j] === '\\') { j += 2; continue; }
        if (text[j] === ch) { j += 1; break; }
        j += 1;
      }
      out.push(text.slice(i, j));
      i = j;
      continue;
    }
    if (text.slice(i, i + 4).toLowerCase() === 'url(' && (i === 0 || !/[A-Za-z0-9_-]/.test(text[i - 1]))) {
      flush();
      let j = i + 4;
      let depth = 1;
      let quote = '';
      while (j < text.length) {
        const c = text[j];
        if (quote) {
          if (c === '\\') { j += 2; continue; }
          if (c === quote) quote = '';
        } else if (c === '"' || c === "'") {
          quote = c;
        } else if (c === '(') {
          depth += 1;
        } else if (c === ')') {
          depth -= 1;
          if (depth === 0) { j += 1; break; }
        }
        j += 1;
      }
      out.push(text.slice(i, j));
      i = j;
      continue;
    }
    buf += ch;
    i += 1;
  }
  flush();
  return out.join('');
}

function isSpacingProp(prop) {
  if (SPACING_PROPS.has(prop)) return true;
  return prop.startsWith('--') &&
    /(space|gap|gutter|pad|margin|offset)/i.test(prop) &&
    !/(padding|page|paper|graph)/i.test(prop);
}
function isRadiusProp(prop) {
  return (prop.startsWith('border') && prop.endsWith('radius')) ||
    (prop.startsWith('--') && (prop.startsWith('--r-') || /radius/i.test(prop)));
}
function isFontSizeProp(prop) {
  return prop === 'font-size' ||
    (prop.startsWith('--') && (/^--.*type/i.test(prop) || /font-size/i.test(prop)));
}
function isBorderWidthProp(prop) {
  return BORDER_WIDTH_PROPS.has(prop) || (prop.startsWith('border-') && prop.endsWith('-width'));
}

function declarations(text) {
  const out = [];
  const n = text.length;
  const skip = (i, end) => {
    while (i < end) {
      if (/\s/.test(text[i])) i += 1;
      else if (text.slice(i, i + 2) === '/*') {
        const j = text.indexOf('*/', i + 2);
        i = j < 0 ? end : j + 2;
      } else break;
    }
    return i;
  };
  const findClose = (i, end) => {
    let depth = 1;
    let quote = '';
    while (i < end) {
      const c = text[i];
      if (quote) {
        if (c === '\\') { i += 2; continue; }
        if (c === quote) quote = '';
      } else if (c === '"' || c === "'") {
        quote = c;
      } else if (c === '/' && text[i + 1] === '*') {
        const k = text.indexOf('*/', i + 2);
        i = k < 0 ? end : k + 2;
        continue;
      } else if (c === '{') depth += 1;
      else if (c === '}') {
        depth -= 1;
        if (depth === 0) return i;
      }
      i += 1;
    }
    return end;
  };
  const scan = (i, end, depth) => {
    while (i < end) {
      i = skip(i, end);
      if (i >= end) break;
      const start = i;
      let quote = '';
      let paren = 0;
      let colon = -1;
      let brace = -1;
      let semi = -1;
      let j = i;
      while (j < end) {
        const c = text[j];
        if (quote) {
          if (c === '\\') { j += 2; continue; }
          if (c === quote) quote = '';
        } else if (c === '/' && text[j + 1] === '*') {
          const k = text.indexOf('*/', j + 2);
          j = k < 0 ? end : k + 2;
          continue;
        } else if (c === '"' || c === "'") {
          quote = c;
        } else if (c === '(') {
          paren += 1;
        } else if (c === ')') {
          if (paren > 0) paren -= 1;
        } else if (paren === 0) {
          if (c === ':' && colon < 0) colon = j;
          else if (c === '{') { brace = j; break; }
          else if (c === ';' || c === '}') { semi = j; break; }
        }
        j += 1;
      }
      if (brace >= 0) {
        const close = findClose(brace + 1, end);
        scan(brace + 1, close, depth + 1);
        i = close + 1;
        continue;
      }
      const stop = semi >= 0 ? semi : end;
      if (colon >= 0) {
        const prop = text.slice(start, colon).trim();
        if (/^(--[A-Za-z0-9_-]+|-?[A-Za-z][A-Za-z0-9-]*)$/.test(prop)) {
          const line = text.slice(0, start).split('\n').length;
          out.push({ prop, value: text.slice(colon + 1, stop), line });
        }
      }
      i = stop < end ? stop + 1 : end;
    }
  };
  scan(0, n, 0);
  return out;
}

export function collectTokenValues(tokenCss) {
  const maps = {};
  for (const [name] of CATEGORIES) maps[name] = new Map();
  const clean = stripComments(tokenCss);
  for (const match of clean.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;{}]+);/gi)) {
    const token = match[1];
    const value = match[2].trim();
    if (/var\(/i.test(value)) continue;
    for (const [name, pattern] of CATEGORIES) {
      if (pattern.test(token)) {
        maps[name].set(value, token);
        break;
      }
    }
  }
  return maps;
}

export function auditCss(css, tokens, label = 'css') {
  const clean = stripComments(css);
  const violations = [];
  const add = (line, kind, value, token) => violations.push({ file: label, line, kind, value, token });
  for (const { prop, value, line } of declarations(clean)) {
    const m = /\s*!important\s*$/i.exec(value);
    const core = (m ? value.slice(0, m.index) : value).trim();
    if (!core) continue;
    mapOutside(core, (chunk) => {
      for (const c of chunk.matchAll(COLOR_RE)) {
        const token = tokens.color.get(c[0]);
        if (token) add(line, 'color', c[0], token);
      }
      return chunk;
    });
    if (prop === 'box-shadow' || prop === 'text-shadow') {
      if (!KEYWORDS.has(core.toLowerCase())) {
        const token = tokens.shadow.get(core);
        if (token) add(line, 'shadow', core, token);
      }
      continue;
    }
    if (isSpacingProp(prop)) {
      mapOutside(core, (chunk) => {
        for (const d of chunk.matchAll(DIM_RE)) {
          if (dimZero(d[1])) continue;
          const token = tokens.spacing.get(d[1]);
          if (token) add(line, 'spacing', d[1], token);
        }
        return chunk;
      });
    } else if (isFontSizeProp(prop)) {
      mapOutside(core, (chunk) => {
        for (const d of chunk.matchAll(DIM_RE)) {
          if (dimZero(d[1])) continue;
          const token = tokens['font-size'].get(d[1]);
          if (token) add(line, 'font-size', d[1], token);
        }
        return chunk;
      });
    } else if (prop === 'font') {
      const d = FONT_SHORTHAND_RE.exec(mapOutside(core, (x) => x));
      if (d && !dimZero(d[1])) {
        const token = tokens['font-size'].get(d[1]);
        if (token) add(line, 'font-size', d[1], token);
      }
    } else if (isRadiusProp(prop)) {
      mapOutside(core, (chunk) => {
        for (const d of chunk.matchAll(DIM_RE)) {
          if (dimZero(d[1])) continue;
          const token = tokens.radius.get(d[1]);
          if (token) add(line, 'radius', d[1], token);
        }
        return chunk;
      });
    } else if (isBorderWidthProp(prop)) {
      mapOutside(core, (chunk) => {
        for (const d of chunk.matchAll(DIM_NO_PCT_RE)) {
          if (dimZero(d[1])) continue;
          const token = tokens.border.get(d[1]);
          if (token) add(line, 'border', d[1], token);
        }
        return chunk;
      });
    }
  }
  return violations;
}

export function findRawTokenUses({ root = ROOT } = {}) {
  const tokenCss = fs.readFileSync(path.join(root, TOKEN_FILE), 'utf8');
  const tokens = collectTokenValues(tokenCss);
  const violations = [];
  for (const rel of PAGE_CSS) {
    const file = path.join(root, rel);
    if (!fs.existsSync(file)) continue;
    violations.push(...auditCss(fs.readFileSync(file, 'utf8'), tokens, rel));
  }
  return violations;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const violations = findRawTokenUses();
  if (violations.length) {
    for (const v of violations) {
      console.error(`${v.file}:${v.line}: raw ${v.kind} ${v.value} has token ${v.token}`);
    }
    console.error(`Design-system guard: ${violations.length} raw value(s) with an existing token.`);
    process.exit(1);
  }
  console.log('Design-system guard: no raw values where a token exists.');
}
