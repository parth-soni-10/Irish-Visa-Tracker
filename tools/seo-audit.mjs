#!/usr/bin/env node
/**
 * SEO and content audit for the built tree.
 *
 * It fails on the things a search engine will punish and a reader will notice:
 * duplicate titles/descriptions, a missing canonical, an image without alt text,
 * hreflang duplicates, and a noindex page still listed in the sitemap. Thin
 * copy, title length and description length are warnings for a human review,
 * not build failures.
 *
 *   node tools/seo-audit.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(file, out);
    else if (entry.name.endsWith('.html')) out.push(file);
  }
  return out;
}

const textOf = (html) => html
  .replace(/<script\b[\s\S]*?<\/script[^>]*>/gi, ' ')
  .replace(/<style\b[\s\S]*?<\/style[^>]*>/gi, ' ')
  .replace(/<[^>]+>/g, ' ')
  .replace(/\s+/g, ' ')
  .trim();

export function auditSeo(distDir = path.join(ROOT, '.pages-dist')) {
  const failures = [];
  const warnings = [];
  const pages = walk(distDir).map((file) => {
    const html = fs.readFileSync(file, 'utf8');
    const route = `/${path.relative(distDir, file).split(path.sep).join('/')}`
      .replace(/\/index\.html$/, '/')
      .replace(/\.html$/, '');
    const title = (html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '';
    const description = (html.match(/<meta[^>]+name="description"[^>]+content="([^"]*)"/i) || [])[1] || '';
    const canonical = (html.match(/<link[^>]+rel="canonical"[^>]+href="([^"]*)"/i) || [])[1] || '';
    const robots = (html.match(/<meta[^>]+name="robots"[^>]+content="([^"]*)"/i) || [])[1] || '';
    const hreflang = [...html.matchAll(/<link[^>]+hreflang="([^"]+)"/gi)].map((match) => match[1]);
    const images = [...html.matchAll(/<img\b[^>]*>/gi)].map((match) => match[0]);
    const reviewed = (html.match(/Last reviewed:[^<]*<time[^>]+datetime="([^"]+)"/i) || [])[1] || '';
    const genericAnchors = [...html.matchAll(/<a\b[^>]*>([^<]{0,30})<\/a>/gi)]
      .filter((match) => /^(here|read more|click here|learn more|more)$/i.test(match[1].trim())).length;
    return {
      file: path.relative(distDir, file).split(path.sep).join('/'),
      route,
      title: textOf(title),
      description,
      canonical,
      noindex: /noindex/i.test(robots),
      hreflang,
      images,
      reviewed,
      genericAnchors,
      textLength: textOf(html).length,
    };
  });

  const sitemapFile = path.join(distDir, 'sitemap.xml');
  const sitemap = fs.existsSync(sitemapFile) ? fs.readFileSync(sitemapFile, 'utf8') : '';
  const sitemapRoutes = new Set([...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => {
    try { return new URL(match[1]).pathname.replace(/\/$/, '') || '/'; } catch { return ''; }
  }));

  const titles = new Map();
  const descriptions = new Map();
  for (const page of pages) {
    const errorPage = /^404(?:-internal)?\.html$/.test(page.file);
    if (!page.title) failures.push(`${page.file}: missing title`);
    if (!page.description) failures.push(`${page.file}: missing description`);
    if (!errorPage && !page.canonical) failures.push(`${page.file}: missing canonical`);
    if (page.title && !errorPage) {
      const key = page.title.toLowerCase();
      if (titles.has(key)) failures.push(`${page.file}: duplicate title with ${titles.get(key)}`);
      else titles.set(key, page.file);
      if (page.title.length < 20 || page.title.length > 70) warnings.push(`${page.file}: title is ${page.title.length} chars`);
    }
    if (page.description && !errorPage) {
      const key = page.description.toLowerCase();
      if (descriptions.has(key)) failures.push(`${page.file}: duplicate description with ${descriptions.get(key)}`);
      else descriptions.set(key, page.file);
      if (page.description.length < 50 || page.description.length > 175) warnings.push(`${page.file}: description is ${page.description.length} chars`);
    }
    for (const image of page.images) {
      if (!/\balt=/.test(image)) failures.push(`${page.file}: image without alt`);
    }
    if (page.noindex && sitemapRoutes.has(page.route)) {
      failures.push(`${page.file}: noindex but listed in sitemap`);
    }
    if (page.hreflang.length) {
      const unique = new Set(page.hreflang);
      if (unique.size !== page.hreflang.length) failures.push(`${page.file}: duplicate hreflang value`);
      if (!unique.has('x-default')) warnings.push(`${page.file}: hreflang has no x-default`);
    }
    if (page.genericAnchors) warnings.push(`${page.file}: ${page.genericAnchors} generic anchor(s)`);
    if (page.reviewed) {
      const ageDays = (Date.now() - Date.parse(page.reviewed)) / 86400000;
      if (Number.isFinite(ageDays) && ageDays > 365) warnings.push(`${page.file}: last reviewed ${Math.round(ageDays)} days ago`);
    }
    if (page.textLength < 400) warnings.push(`${page.file}: thin page (${page.textLength} chars)`);
  }

  return { pages: pages.length, failures, warnings };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { pages, failures, warnings } = auditSeo();
  console.log(`SEO audit: ${pages} page(s), ${failures.length} failure(s), ${warnings.length} warning(s).`);
  for (const warning of warnings.slice(0, 30)) console.warn(`warn ${warning}`);
  for (const failure of failures) console.error(`FAIL ${failure}`);
  if (failures.length) process.exit(1);
}
