/**
 * src/types.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Shared TypeScript interfaces and types for the a11y scanning framework.
 * Centralising types here ensures the Scanner, Analyzer, and Reporter all
 * speak the same language without circular imports.
 */

// ─────────────────────────────────────────────────────────────────────────────
// axe-core Impact Levels
// ─────────────────────────────────────────────────────────────────────────────

/**
 * axe-core defines four impact levels for accessibility violations,
 * ordered from most to least severe.
 *
 * These map to WCAG conformance requirements as follows:
 *  - critical  → almost always a WCAG failure (e.g. missing alt, no keyboard access)
 *  - serious   → strong WCAG failure indicator (e.g. low contrast ratio)
 *  - moderate  → likely WCAG failure under specific conditions
 *  - minor     → best-practice deviation; may or may not breach WCAG
 */
export type ImpactLevel = "critical" | "serious" | "moderate" | "minor";

/**
 * Ordered severity hierarchy (highest index = least severe).
 * Used by the Analyzer to evaluate the fail-build threshold.
 */
export const IMPACT_ORDER: ImpactLevel[] = [
  "critical",
  "serious",
  "moderate",
  "minor",
];

// ─────────────────────────────────────────────────────────────────────────────
// Configuration
// ─────────────────────────────────────────────────────────────────────────────

/** Options forwarded verbatim to axe-core's `run()` method. */
export interface AxeRunOptions {
  runOnly?: {
    type: "tag" | "rule";
    values: string[];
  };
  rules?: Record<string, { enabled: boolean }>;
  reporter?: string;
  resultTypes?: Array<"violations" | "incomplete" | "inapplicable" | "passes">;
  [key: string]: unknown;
}

/** Playwright browser / navigation options. */
export interface BrowserOptions {
  /** Extra milliseconds to wait after `networkidle` before injecting axe. */
  extraWaitMs?: number;
  /** Viewport size for the headless browser. */
  viewport?: { width: number; height: number };
}

/**
 * Top-level configuration — matches the shape of `a11y.config.js`.
 */
export interface A11yConfig {
  /** List of URLs to audit. */
  urls: string[];
  /**
   * The minimum impact level that should fail the build.
   * Defaults to 'critical' if omitted.
   */
  failOn?: ImpactLevel;
  /**
   * axe-core rule IDs whose violations should be suppressed (baseline/known issues).
   * Violations matching these IDs are reported as "suppressed" but never fail the build.
   */
  baseline?: string[];
  /** Fine-grained axe-core run options. */
  axeOptions?: AxeRunOptions;
  /**
   * Map of axe-core rule IDs to overridden impact levels.
   * e.g. { "color-contrast": "serious" }
   */
  levelOverrides?: Record<string, ImpactLevel>;
  /** Playwright browser / navigation options. */
  browserOptions?: BrowserOptions;
}

// ─────────────────────────────────────────────────────────────────────────────
// Scan Results
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A single accessibility violation produced by axe-core, normalised for our
 * reporter.  The `wcagTags` field is our mapping layer: we extract only the
 * WCAG-specific tags from axe's raw `tags` array so the reporter can display
 * "WCAG 1.1.1" instead of the raw rule ID.
 */
export interface A11yViolation {
  /** axe-core rule identifier, e.g. "image-alt". */
  id: string;
  /** Human-readable description of the rule. */
  description: string;
  /** URL to the Deque help article for this rule. */
  helpUrl: string;
  /** axe-core impact level (may be null for passes/inapplicable). */
  impact: ImpactLevel | null;
  /**
   * WCAG success criterion tags extracted from axe's raw tag list.
   * Example: ["wcag111", "wcag2aa"] → displayed as "WCAG 1.1.1 (AA)"
   */
  wcagTags: string[];
  /** Human-readable WCAG criterion labels derived from wcagTags. */
  wcagLabels: string[];
  /** Individual DOM node failures for this rule. */
  nodes: A11yViolationNode[];
  /** Whether this violation has been suppressed via the baseline config. */
  suppressed: boolean;
}

/** A single DOM node that triggered a violation. */
export interface A11yViolationNode {
  /** CSS selector path to the offending element. */
  target: string[];
  /** Brief machine-generated description of the failure reason. */
  failureSummary: string | undefined;
  html: string;
}

/** Aggregated result for one URL. */
export interface PageScanResult {
  url: string;
  /** ISO 8601 timestamp when the scan completed. */
  scannedAt: string;
  violations: A11yViolation[];
  /** Number of violations suppressed by the baseline. */
  suppressedCount: number;
  /** Whether this page alone would trigger a build failure. */
  shouldFail: boolean;
  /** Human-readable error if the page could not be loaded/scanned. */
  error?: string;
}

/** Final aggregated report across all scanned URLs. */
export interface ScanReport {
  /** ISO 8601 timestamp for the whole scan run. */
  generatedAt: string;
  config: A11yConfig;
  pages: PageScanResult[];
  /** True if the overall scan should exit with code 1. */
  shouldFail: boolean;
  totalViolations: number;
  totalSuppressed: number;
}
