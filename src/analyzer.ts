/**
 * src/analyzer.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Responsible for:
 *  1. Normalising raw axe-core results into our typed A11yViolation shape.
 *  2. Mapping axe rule tags to human-readable WCAG criterion labels.
 *  3. Applying baseline suppression (known/accepted issues).
 *  4. Evaluating per-page and overall fail-build logic based on the threshold.
 *
 * ── WCAG Mapping Strategy ────────────────────────────────────────────────────
 * axe-core tags a rule with strings like "wcag111", "wcag21aa", "wcag143".
 * The numeric suffix encodes the WCAG success criterion:
 *
 *   "wcag111"  → SC 1.1.1   (digits split as 1 · 1 · 1)
 *   "wcag143"  → SC 1.4.3
 *   "wcag2aa"  → conformance level AA (not a criterion)
 *   "wcag21aa" → WCAG 2.1 Level AA (conformance marker)
 *
 * We parse the numeric portion with a regex and format it as "X.Y.Z" so the
 * reporter can display "WCAG 1.4.3" rather than the raw opaque tag string.
 * Conformance-level-only tags (e.g. "wcag2a", "wcag2aa") are labelled as
 * their level rather than a criterion number.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import type { Result as AxeResult, NodeResult } from "axe-core";

import type {
  A11yConfig,
  A11yViolation,
  A11yViolationNode,
  ImpactLevel,
  PageScanResult,
  ScanReport,
} from "./types";
import { IMPACT_ORDER } from "./types";
import type { RawPageResult } from "./scanner";

// ─────────────────────────────────────────────────────────────────────────────
// WCAG Tag → Human Label mapping
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Regex that matches axe-core WCAG tags carrying a numeric criterion.
 *
 * Examples that match:   "wcag111" "wcag143" "wcag412"
 * Examples that DON'T:   "wcag2a"  "wcag2aa" "wcag21aa"  (conformance markers)
 * Capture group 1: the raw digit string, e.g. "111", "143"
 */
const WCAG_CRITERION_RE = /^wcag(\d{3,})$/;

/**
 * Converts an axe-core WCAG tag to a human-readable label.
 *
 * Rules:
 *  - "wcag111"  → "WCAG 1.1.1"   (3 digits → split as d.d.d)
 *  - "wcag143"  → "WCAG 1.4.3"
 *  - "wcag412"  → "WCAG 4.1.2"
 *  - "wcag2aa"  → "WCAG 2 (AA)"  (conformance marker)
 *  - "wcag21aa" → "WCAG 2.1 (AA)"
 *  - "wcag22aa" → "WCAG 2.2 (AA)"
 *  - anything else → returned as-is
 */
function wcagTagToLabel(tag: string): string {
  // ── Criterion tags ──────────────────────────────────────────────────────────
  const criterionMatch = WCAG_CRITERION_RE.exec(tag);
  if (criterionMatch) {
    const digits = criterionMatch[1]; // e.g. "143"
    // Split digits into groups: first digit, second digit, remaining digits.
    // This handles both 3-digit (1.4.3) and 4-digit (4.1.12) criteria.
    const d1 = digits[0];
    const d2 = digits[1];
    const d3 = digits.slice(2);
    return `WCAG ${d1}.${d2}.${d3}`;
  }

  // ── Conformance-level markers ───────────────────────────────────────────────
  if (tag === "wcag2a") return "WCAG 2 (A)";
  if (tag === "wcag2aa") return "WCAG 2 (AA)";
  if (tag === "wcag21a") return "WCAG 2.1 (A)";
  if (tag === "wcag21aa") return "WCAG 2.1 (AA)";
  if (tag === "wcag22aa") return "WCAG 2.2 (AA)";

  // ── Fallback ────────────────────────────────────────────────────────────────
  return tag;
}

/**
 * Filters an axe rule's full tag list down to only WCAG-relevant tags
 * (those starting with "wcag"), then converts them to human-readable labels.
 */
function extractWcagInfo(tags: string[]): { wcagTags: string[]; wcagLabels: string[] } {
  const wcagTags = tags.filter((t) => t.startsWith("wcag"));
  const wcagLabels = wcagTags.map(wcagTagToLabel);
  return { wcagTags, wcagLabels };
}

// ─────────────────────────────────────────────────────────────────────────────
// Impact / Fail-Build helpers
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Returns true if `violationImpact` meets or exceeds the `threshold`.
 *
 * IMPACT_ORDER is ordered most → least severe, so a lower index means
 * higher severity.  We fail if the violation's index ≤ the threshold index.
 *
 * Example (threshold = "serious"):
 *   "critical" index 0 ≤ "serious" index 1 → FAIL  ✓
 *   "serious"  index 1 ≤ "serious" index 1 → FAIL  ✓
 *   "moderate" index 2 ≤ "serious" index 1 → PASS  ✗
 */
function meetsFailThreshold(
  violationImpact: ImpactLevel | null,
  threshold: ImpactLevel
): boolean {
  if (violationImpact === null) return false;
  const violationIdx = IMPACT_ORDER.indexOf(violationImpact);
  const thresholdIdx = IMPACT_ORDER.indexOf(threshold);
  return violationIdx !== -1 && violationIdx <= thresholdIdx;
}

// ─────────────────────────────────────────────────────────────────────────────
// Node normalisation
// ─────────────────────────────────────────────────────────────────────────────

function normaliseNode(node: NodeResult): A11yViolationNode {
  return {
    // axe targets are arrays of CSS selectors (for iframes, nested selectors).
    target: node.target.map((t) => (typeof t === "string" ? t : JSON.stringify(t))),
    failureSummary: node.failureSummary,
    html: node.html,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Public Analyzer API
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Processes a single raw axe result into a typed PageScanResult.
 *
 * @param raw       Raw result from the Scanner.
 * @param config    The A11yConfig with failOn threshold and baseline list.
 */
function analyzePageResult(
  raw: RawPageResult,
  config: A11yConfig
): PageScanResult {
  const failThreshold: ImpactLevel = config.failOn ?? "critical";
  const baselineSet = new Set(config.baseline ?? []);
  const scannedAt = new Date().toISOString();

  // ── Error case — scanner couldn't load the page ────────────────────────────
  if (raw.error) {
    return {
      url: raw.url,
      scannedAt,
      violations: [],
      suppressedCount: 0,
      shouldFail: false, // Don't fail on network errors — just report them.
      error: raw.error,
    };
  }

  let suppressedCount = 0;

  // ── Normalise violations ───────────────────────────────────────────────────
  const violations: A11yViolation[] = raw.axeResults.violations.map(
    (axeViolation: AxeResult): A11yViolation => {
      const { wcagTags, wcagLabels } = extractWcagInfo(axeViolation.tags);

      // A violation is suppressed if its rule ID is in the baseline list.
      const suppressed = baselineSet.has(axeViolation.id);
      if (suppressed) suppressedCount++;

      const overriddenImpact = config.levelOverrides?.[axeViolation.id];
      const impact = (overriddenImpact ?? axeViolation.impact ?? null) as ImpactLevel | null;

      return {
        id: axeViolation.id,
        description: axeViolation.description,
        helpUrl: axeViolation.helpUrl,
        // axe-core types impact as string | null; we cast to our union type.
        impact,
        wcagTags,
        wcagLabels,
        nodes: axeViolation.nodes.map(normaliseNode),
        suppressed,
      };
    }
  );

  // ── Fail-build determination ───────────────────────────────────────────────
  // A page triggers a build failure if ANY non-suppressed violation's impact
  // meets or exceeds the configured threshold.
  const shouldFail = violations.some(
    (v) => !v.suppressed && meetsFailThreshold(v.impact, failThreshold)
  );

  return {
    url: raw.url,
    scannedAt,
    violations,
    suppressedCount,
    shouldFail,
  };
}

/**
 * Analyses all raw scan results and produces the final ScanReport.
 * This is the primary function called by the CLI engine.
 *
 * @param rawResults  Array of RawPageResult from the Scanner.
 * @param config      The resolved A11yConfig.
 * @returns           A fully populated ScanReport.
 */
export function analyzeResults(
  rawResults: RawPageResult[],
  config: A11yConfig
): ScanReport {
  const pages = rawResults.map((raw) => analyzePageResult(raw, config));

  const shouldFail = pages.some((p) => p.shouldFail);
  const totalViolations = pages.reduce((sum, p) => sum + p.violations.length, 0);
  const totalSuppressed = pages.reduce((sum, p) => sum + p.suppressedCount, 0);

  return {
    generatedAt: new Date().toISOString(),
    config,
    pages,
    shouldFail,
    totalViolations,
    totalSuppressed,
  };
}
