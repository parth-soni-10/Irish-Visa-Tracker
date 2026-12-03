import fs from 'fs';
import path from 'path';
import { createHash } from 'node:crypto';
import { execSync } from 'child_process';

const distDir = '.pages-dist';
const resourceHints = [
  '<link rel="preconnect" href="https://cdn.jsdelivr.net" crossorigin>',
  '<link rel="preconnect" href="https://static.cloudflareinsights.com" crossorigin>',
  '<link rel="dns-prefetch" href="https://cdn.jsdelivr.net">',
  '<link rel="dns-prefetch" href="https://static.cloudflareinsights.com">',
  '<link rel="preconnect" href="https://irishvisaupdatetracker.pages.dev" crossorigin>',
].join('\n    ');

function addResourceHints(html) {
  return html.replace('</head>', `    ${resourceHints}\n  </head>`);
}

function addLazyLoading(html) {
  return html.replace(/<img(\s+[^>]*?)src="/gi, '<img$1loading="lazy" src="');
}

function processContentPages() {
  const pagesDir = distDir;
  const files = fs.readdirSync(pagesDir).filter(f => f.endsWith('.html'));
  
  for (const file of files) {
    if (file === 'index.html') continue;
    const filePath = path.join(pagesDir, file);
    let html = fs.readFileSync(filePath, 'utf8');
    
    // Skip if already has resource hints
    if (!html.includes('preconnect') && !html.includes('dns-prefetch')) {
      html = addResourceHints(html);
    }
    
    // Add lazy loading to images
    if (!html.includes('loading="lazy"')) {
      html = addLazyLoading(html);
    }
    
    fs.writeFileSync(filePath, html);
  }
  console.log(`Processed ${files.length - 1} content pages`);
}

function processHomepage() {
  const filePath = path.join(distDir, 'index.html');
  let html = fs.readFileSync(filePath, 'utf8');
  
  // Add lazy loading to images (except hero/logo)
  html = html.replace(/<img(\s+[^>]*?)src="([^"]+)"([^>]*?)>/gi, (match, before, src, after) => {
    if (src.includes('icon.svg') || src.includes('hero') || src.includes('cover')) {
      return match; // Don't lazy-load hero/logo
    }
    if (match.includes('loading=')) return match;
    return `<img${before}loading="lazy" src="${src}"${after}>`;
  });
  
  fs.writeFileSync(filePath, html);
}

function removeCloudflareInsightsFromCSP() {
  const headersPath = path.join(distDir, '_headers');
  let headers = fs.readFileSync(headersPath, 'utf8');
  
  // Ensure CSP has cloudflareinsights in script-src AND connect-src
  // Cloudflare Pages auto-injects beacon.min.js which makes fetch to cloudflareinsights.com
  
  // Ensure script-src has cloudflareinsights
  if (!headers.includes('static.cloudflareinsights.com')) {
    headers = headers.replace(
      /script-src 'self' https:\/\/cdn\.jsdelivr\.net;/,
      "script-src 'self' https://cdn.jsdelivr.net https://static.cloudflareinsights.com;"
    );
  }
  
  // Ensure connect-src HAS cloudflareinsights (for RUM beacon fetch).
  // Check the directive itself: script-src also contains cloudflareinsights.com.
  if (!/connect-src[^;]*https:\/\/cloudflareinsights\.com/.test(headers)) {
    headers = headers.replace(
      /connect-src ([^;]*);/,
      'connect-src $1 https://cloudflareinsights.com;'
    );
  }
  
  fs.writeFileSync(headersPath, headers);
  console.log('Updated CSP for Cloudflare Insights (script-src + connect-src)');
}

function removeCloudflareInsightsFromPreconnect() {
  const files = fs.readdirSync(distDir).filter(f => f.endsWith('.html'));
  
  for (const file of files) {
    const filePath = path.join(distDir, file);
    let html = fs.readFileSync(filePath, 'utf8');
    
    // Remove cloudflareinsights preconnect/dns-prefetch
    html = html.replace(/<link rel="preconnect" href="https:\/\/static\.cloudflareinsights\.com" crossorigin>\s*/g, '');
    html = html.replace(/<link rel="dns-prefetch" href="https:\/\/static\.cloudflareinsights\.com">\s*/g, '');
    
    fs.writeFileSync(filePath, html);
  }
  console.log('Removed Cloudflare Insights preconnect from all pages');
}

function verify() {
  // Check homepage
  const home = fs.readFileSync(path.join(distDir, 'index.html'), 'utf8');
  console.log('Homepage:');
  console.log('  Resource hints:', (home.match(/preconnect|dns-prefetch/g) || []).length);
  console.log('  Cloudflare Insights:', home.includes('cloudflareinsights') ? 'YES (should be removed)' : 'NO (good)');
  console.log('  Lazy loading:', home.includes('loading="lazy"') ? 'YES' : 'NO');
  
  // Check content page
  const daily = fs.readFileSync(path.join(distDir, 'daily-summaries.html'), 'utf8');
  console.log('Daily summaries:');
  console.log('  Resource hints:', (daily.match(/preconnect|dns-prefetch/g) || []).length);
  console.log('  Cloudflare Insights:', daily.includes('cloudflareinsights') ? 'YES (should be removed)' : 'NO (good)');
  console.log('  Lazy loading:', daily.includes('loading="lazy"') ? 'YES' : 'NO');
  console.log('  Font preloads:', (daily.match(/rel="preload".*font/g) || []).length);
}

// Main
console.log('Applying post-build optimizations...');
processContentPages();
processHomepage();
removeCloudflareInsightsFromCSP();
removeCloudflareInsightsFromPreconnect();
verify();
console.log('Done!');