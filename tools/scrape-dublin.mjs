/**
 * Playwright-based scraper for Dublin visa decisions.
 *
 * The irishimmigration.ie visa decisions page uses TablePress with DataTables
 * server-side processing. The HTML only contains the first page (10 rows).
 * This module uses Playwright to render the page in a real browser and extract
 * all rows by iterating through pagination or using the DataTables API.
 */

import { chromium } from 'playwright';

const DUBLIN_URL = 'https://www.irishimmigration.ie/visa-decisions/';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

function validDecision(value) {
  const v = String(value || '').trim().toLowerCase();
  if (v === 'approved' || v === 'granted') return 'Approved';
  if (v === 'refused' || v === 'rejected') return 'Refused';
  return null;
}

/**
 * Extract all decisions from the TablePress table using Playwright.
 * Uses the DataTables 2.x pagination UI (dt-paging-button) to iterate through all pages.
 */
export async function scrapeDublinWithPlaywright() {
  const browser = await chromium.launch({
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox'],
  });

  try {
    const context = await browser.newContext({
      userAgent: UA,
      viewport: { width: 1280, height: 720 },
    });

    const page = await context.newPage();

    // Navigate to the page and wait for the table to load
    await page.goto(DUBLIN_URL, {
      waitUntil: 'networkidle',
      timeout: 60000,
    });

    // Wait for the DataTable to initialize
    await page.waitForSelector('#tablepress-22', { timeout: 30000 });

    // Give DataTables time to load the first page
    await page.waitForTimeout(2000);

    // Use pagination UI to iterate through all pages
    // DataTables 2.x uses dt-paging-button class for pagination
    const decisions = [];
    let pageNum = 0;
    const maxPages = 600; // Safety limit

    while (pageNum < maxPages) {
      pageNum++;

      // Extract current page data
      const pageData = await page.evaluate(() => {
        const table = document.querySelector('#tablepress-22');
        if (!table) return [];

        const rows = [];
        const tbody = table.querySelector('tbody');
        if (!tbody) return rows;

        tbody.querySelectorAll('tr').forEach(tr => {
          const cells = tr.querySelectorAll('td');
          if (cells.length >= 2) {
            rows.push({
              number: cells[0].textContent.trim(),
              decision: cells[1].textContent.trim(),
            });
          }
        });
        return rows;
      });

      for (const row of pageData) {
        const number = String(row.number || '').replace(/\D/g, '').trim();
        const decision = validDecision(row.decision);
        if (/^\d{6,}$/.test(number) && decision) {
          decisions.push({ number, decision });
        }
      }

      // Check for next page button (DataTables 2.x simple_numbers pagination)
      // The next button has class "dt-paging-button next" and is not disabled
      const nextButton = await page.$('.dt-paging-button.next:not(.disabled)');
      if (nextButton) {
        await nextButton.click();
        // Wait for AJAX to complete - wait for processing indicator to disappear
        await page.waitForFunction(() => {
          const processing = document.querySelector('#tablepress-22_processing');
          return !processing || processing.style.display === 'none';
        }, { timeout: 10000 }).catch(() => {});
        await page.waitForTimeout(200); // Reduced buffer
      } else {
        break; // No more pages
      }

      // Log progress every 50 pages
      if (pageNum % 50 === 0) {
        console.log(`[Dublin] Progress: ${pageNum} pages processed, ${decisions.length} rows collected`);
      }
    }

    // Deduplicate by application number (last wins)
    const byNumber = new Map();
    for (const row of decisions) {
      byNumber.set(row.number, row.decision);
    }

    const uniqueDecisions = [...byNumber.entries()].map(([number, decision]) => ({
      number,
      decision,
    }));

    console.log(`[Dublin Playwright] Extracted ${uniqueDecisions.length} unique decisions after ${pageNum} pages`);

    return uniqueDecisions;

  } finally {
    await browser.close();
  }
}

/**
 * Main entry point for the DataTables pagination path.
 */
export async function scrapeDublin() {
  return scrapeDublinWithPlaywright();
}

// Allow running directly for testing
if (process.argv[1] && process.argv[1].endsWith('scrape-dublin.mjs')) {
  scrapeDublin()
    .then(decisions => {
      console.log(`Total decisions: ${decisions.length}`);
      console.log(decisions.slice(0, 10));
    })
    .catch(err => {
      console.error(err);
      process.exit(1);
    });
}