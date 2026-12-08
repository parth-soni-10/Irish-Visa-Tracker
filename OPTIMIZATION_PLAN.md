# Core Web Vitals Optimization Plan

## Current State Analysis

### Bundle Sizes (Homepage)
| Asset | Size | Notes |
|-------|------|-------|
| index.js | 330 KB | Monolithic SPA script |
| index-bundle.js | 149 KB | Bundled homepage scripts |
| index-tabs.js | 95 KB | Tab navigation logic |
| index-bundle.css | 227 KB | Bundled homepage styles |
| index.css | 188 KB | Main styles |
| index-extras.css | 128 KB | Extra styles |
| **Total JS** | **~600 KB** | |
| **Total CSS** | **~545 KB** | |

### Content Pages
| Asset | Size | Notes |
|-------|------|-------|
| site-bundle.js | 16 KB | Shared utilities (freshness, time-mode) |
| Inlined CSS | ~148 KB | Inlined styles |

### Current Optimizations (Already Deployed)
- ✅ CSS inlining on homepage and content pages
- ✅ Font preloads on content pages (4 fonts)
- ✅ Resource hints (preconnect/dns-prefetch) for jsdelivr, cloudflareinsights, self
- ✅ Font `display: optional` on homepage, `swap` on content pages
- ✅ Script bundling on homepage (index-bundle.js + index-deferred.js)
- ✅ Lazy loading images on content pages
- ✅ CSP fixed for Cloudflare Insights (script-src + connect-src)
- ✅ Script bundling on homepage (index-bundle.js + index-deferred.js)
- ✅ CSP inline style hashes correct
- ✅ Cloudflare Insights CSP fixed (script-src + connect-src)

---

## Remaining Optimization Opportunities

### 1. Code-Split index.js (330 KB → Target: <100 KB initial)
**Impact: HIGH** - Largest single asset

**Current:** Single 330KB IIFE with all features
**Target:** Split into:
- **Critical path** (~50 KB): Core search, tab switching, basic rendering
- **Deferred chunks** (loaded on demand):
  - Tab navigation / History/Saved tabs (~95 KB → defer)
  - Alerts/Push notifications (~15 KB → defer)
  - PWA install (~5 KB → defer)
  - Telegram integration (~10 KB → defer)
  - Analytics/Charts (~15 KB → defer)
  - Help/FAQ (~10 KB → defer)
  - Calendar/ICS export (~10 KB → defer)
  - Export features (xlsx, jspdf) (~15 KB → defer)
  - Push notifications (~5 KB → defer)

**Implementation:** Use dynamic imports with `LazyLoader` pattern already in place.

### 2. Reduce CSS Size (545 KB → Target: <200 KB)
**Impact: HIGH** - Large CSS blocks rendering

**Current:** 545 KB total CSS (227 + 188 + 128 + 2 KB)
**Strategies:**
- Remove unused CSS (purge unused selectors)
- Split by page (homepage vs content pages)
- Inline critical CSS only (~30 KB)
- Load rest asynchronously with `media="print" onload`
- Remove unused `@font-face` declarations
- Use CSS custom properties for theming instead of duplicate rules

### 3. Reduce index-tabs.js (95 KB → Target: <30 KB)
**Impact: MEDIUM** - Tab logic is large

**Strategies:**
- Split tab logic into separate modules
- Lazy load tab-specific logic
- Remove unused tab features

### 3. Font Optimization
**Impact: MEDIUM** - 4 font files loaded

**Current:** 4 font files (Inter, Chakra Petch, IBM Plex Mono, IBM Plex Sans)
**Strategies:**
- Subset fonts to Latin + Latin Extended only (~50% reduction)
- Use `font-display: optional` where possible
- Consider variable fonts (IBM Plex Sans already variable)

### 4. Cloudflare Insights
**Status:** ✅ CSP fixed, but still loads script
**Option:** Disable in Cloudflare Dashboard (requires dashboard access)
**Impact:** Removes ~2 KB script + connect-src request

### 4. Image Optimization
- Convert images to WebP/AVIF
- Add `loading="lazy"` to below-fold images
- Use responsive images with `srcset`

### 5. Service Worker Optimization
- Verify SW caches versioned assets with `immutable` cache
- Implement stale-while-revalidate for HTML

---

## Implementation Priority

| Priority | Task | Effort | Impact |
|----------|------|--------|--------|
| 1 | Code-split index.js | High | HIGH |
| 2 | Reduce CSS size | High | HIGH |
| 3 | Lazy load non-critical components | Medium | MEDIUM |
| 4 | Font subsetting | Medium | MEDIUM |
| 5 | Document Cloudflare Insights disable | Low | LOW |
| 6 | Image optimization | Medium | MEDIUM |

---

## Quick Wins (Can Implement Immediately)

### 1. Add `loading="lazy"` to all below-fold images
```html
<img src="..." loading="lazy" ...>
```

### 2. Add `decoding="async"` to images
```html
<img src="..." decoding="async" ...>
```

### 3. Add `fetchpriority="high"` to LCP image
```html
<img src="hero.jpg" fetchpriority="high" ...>
```

### 4. Add `prefetch` for likely next pages
```html
<link rel="prefetch" href="/about">
<link rel="prefetch" href="/daily-summaries">
```

### 5. Add `preload` for critical fonts on homepage
```html
<link rel="preload" href="/fonts/inter-latin.woff2?v=..." as="font" type="font/woff2" crossorigin>
```

---

## Next Steps

1. **Immediate:** Add quick wins (lazy loading, prefetch, preload)
2. **This week:** Implement code-splitting for index.js
3. **This week:** Optimize CSS delivery
4. **Next week:** Font subsetting
5. **Ongoing:** Monitor Core Web Vitals in Cloudflare Analytics

---

## Monitoring

Track these metrics in Cloudflare Web Analytics:
- **LCP** (target: <2.5s)
- **INP** (target: <200ms)  
- **CLS** (target: <0.1)
- **FCP** (target: <1.8s)
- **TTFB** (target: <800ms)

Current status (from earlier measurement):
- Homepage LCP: ~1.3s (target: <2.5s) ✅
- Content pages LCP: ~0.9s (target: <2.5s) ✅
- CLS: ~0.02 (target: <0.1) ✅
- INP: Need measurement

---

## Files to Modify

### High Priority
- `tools/deploy-pages.mjs` - Add code-splitting, CSS optimization
- `scripts/index.js` - Split into modules
- `tools/deploy-pages.mjs` - CSS optimization

### Medium Priority
- `scripts/index-tabs.js` - Split into modules
- `styles/` - CSS optimization
- `tools/deploy-pages.mjs` - Font optimization

### Low Priority
- Documentation for Cloudflare Insights disable
- Image optimization script