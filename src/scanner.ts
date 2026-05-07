/**
 * src/scanner.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Responsible for:
 *  1. Launching a headless Playwright browser.
 *  2. Navigating to each target URL.
 *  3. Waiting for the network to be idle (SPA-friendly "smart wait").
 *  4. Injecting and running axe-core via @axe-core/playwright.
 *  5. Returning raw axe results for the Analyzer to process.
 *
 * The Scanner intentionally does NOT make any pass/fail decisions — that is
 * the Analyzer's responsibility.  This keeps the two concerns cleanly separated
 * and makes the Scanner unit-testable in isolation.
 */

import { chromium, Browser, BrowserContext, Page } from "playwright";
import { AxeBuilder } from "@axe-core/playwright";
import type { AxeResults } from "axe-core";

import type { A11yConfig, BrowserOptions } from "./types";

// ─────────────────────────────────────────────────────────────────────────────
// Internal helpers
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Resolves the effective browser options, merging caller-supplied values over
 * the framework defaults.
 */
function resolveBrowserOptions(opts?: BrowserOptions): Required<BrowserOptions> {
  return {
    extraWaitMs: opts?.extraWaitMs ?? 500,
    viewport: opts?.viewport ?? { width: 1280, height: 720 },
  };
}

/**
 * Waits for a page to reach `networkidle` state, then pauses for an additional
 * `extraWaitMs` to allow any post-idle JS (e.g. lazy hydration) to complete.
 *
 * "networkidle" in Playwright means no network connections for ≥ 500 ms.
 * This is the standard SPA-friendly wait strategy for accessibility scans.
 */
async function smartWait(page: Page, extraWaitMs: number): Promise<void> {
  try {
    // Wait until there have been no network requests for 500 ms.
    await page.waitForLoadState("networkidle", { timeout: 30_000 });
  } catch {
    // Some pages never fully reach networkidle (e.g. long-polling, WebSockets).
    // Fall through to the extra wait so we still get a useful scan result.
    console.warn(
      `  [warn] networkidle timed out — proceeding after load state.`
    );
  }

  if (extraWaitMs > 0) {
    // Additional buffer for post-idle render cycles (React hydration, CSS-in-JS, etc.)
    await page.waitForTimeout(extraWaitMs);
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Public Scanner API
// ─────────────────────────────────────────────────────────────────────────────

/** The raw axe result for a single URL, plus the URL itself. */
export interface RawPageResult {
  url: string;
  axeResults: AxeResults;
  /** Set if navigation or axe execution threw. */
  error?: string;
}

/**
 * Scans all URLs in the config sequentially using a single shared browser
 * instance.  Sequential scanning (rather than parallel) avoids overwhelming
 * CI runner resources and keeps memory usage predictable.
 *
 * @param config  The resolved A11yConfig object.
 * @param verbose If true, print per-URL progress to stdout.
 * @returns       An array of raw axe results, one per URL.
 */
export async function scanUrls(
  config: A11yConfig,
  verbose = false
): Promise<RawPageResult[]> {
  const browserOpts = resolveBrowserOptions(config.browserOptions);
  const results: RawPageResult[] = [];

  // ── Launch browser ─────────────────────────────────────────────────────────
  // We use a single browser + context across all URLs to minimise startup
  // overhead.  Each URL gets its own Page so state doesn't bleed between scans.
  let browser: Browser | null = null;
  let context: BrowserContext | null = null;

  try {
    if (verbose) console.log("  Launching headless Chromium…");

    browser = await chromium.launch({
      headless: true,
      // Chromium args that improve stability in containerised CI environments.
      args: [
        "--no-sandbox",
        "--disable-setuid-sandbox",
        "--disable-dev-shm-usage",
        "--disable-gpu",
      ],
    });

    context = await browser.newContext({
      viewport: browserOpts.viewport,
      // Reduce bot-detection false positives on some sites.
      userAgent:
        "Mozilla/5.0 (compatible; A11yScanBot/1.0; +https://github.com/your-org/a11y-scan)",
      // Accept English content so WCAG language-of-page checks work correctly.
      locale: "en-US",
      // Ignore HTTPS errors so we can scan staging environments with self-signed certs.
      ignoreHTTPSErrors: true,
    });

    // ── Scan each URL ─────────────────────────────────────────────────────────
    for (const url of config.urls) {
      if (verbose) console.log(`\n  → Scanning: ${url}`);

      const page = await context.newPage();

      try {
        // Navigate; use domcontentloaded as the initial trigger so we don't
        // block on slow third-party resources before smartWait takes over.
        const response = await page.goto(url, {
          waitUntil: "domcontentloaded",
          timeout: 60_000,
        });

        // Non-2xx responses are still scannable but we log a warning.
        if (response && !response.ok()) {
          console.warn(
            `  [warn] ${url} responded with HTTP ${response.status()}`
          );
        }

        // Smart SPA-friendly wait.
        await smartWait(page, browserOpts.extraWaitMs);

        if (verbose) console.log(`  ✔ Page loaded — running axe-core…`);

        // ── Inject & run axe-core ─────────────────────────────────────────────
        // @axe-core/playwright handles script injection automatically.
        // We forward any axeOptions from the config (e.g. WCAG tag filtering).
        let builder = new AxeBuilder({ page });

        if (config.axeOptions?.runOnly) {
          // Restrict the axe run to the specified WCAG tag set.
          // This keeps scan time fast and results focused.
          builder = builder.withTags(
            config.axeOptions.runOnly.values as string[]
          );
        }

        if (config.axeOptions?.rules) {
          // Selectively enable/disable specific axe rules.
          for (const [ruleId, options] of Object.entries(
            config.axeOptions.rules
          )) {
            if (!options.enabled) {
              builder = builder.disableRules([ruleId]);
            }
          }
        }

        const axeResults = await builder.analyze();

        if (verbose) {
          console.log(
            `  ✔ axe-core complete — ${axeResults.violations.length} violation(s) found`
          );
        }

        results.push({ url, axeResults });
      } catch (err) {
        // Capture per-URL errors so one bad URL doesn't abort the whole scan.
        const message = err instanceof Error ? err.message : String(err);
        console.error(`  [error] Failed to scan ${url}: ${message}`);
        results.push({ url, axeResults: createEmptyAxeResult(url), error: message });
      } finally {
        await page.close();
      }
    }
  } finally {
    // Always clean up the browser — critical for CI environments.
    await context?.close();
    await browser?.close();
    if (verbose) console.log("\n  Browser closed.");
  }

  return results;
}

// ─────────────────────────────────────────────────────────────────────────────
// Internal utilities
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Returns a structurally valid but empty AxeResults object.
 * Used as a placeholder when a page scan fails so downstream code
 * doesn't need to handle undefined results.
 */
function createEmptyAxeResult(url: string): AxeResults {
  return {
    testEngine: { name: "axe-core", version: "unknown" },
    testRunner: { name: "a11y-scan" },
    testEnvironment: {
      orientationAngle: 0,
      orientationType: "landscape-primary",
      userAgent: "",
      windowHeight: 0,
      windowWidth: 0,
    },
    timestamp: new Date().toISOString(),
    url,
    toolOptions: {},
    passes: [],
    violations: [],
    incomplete: [],
    inapplicable: [],
  };
}
