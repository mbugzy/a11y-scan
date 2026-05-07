/**
 * src/reporter.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Responsible for:
 *  1. Printing a coloured, structured summary to the console (stdout/stderr).
 *  2. Generating a standalone HTML report file with full violation details.
 *
 * The two outputs are independent — the HTML report is always written, while
 * the console output streams in real-time as results are available.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import fs from "fs";
import path from "path";
import chalk from "chalk";

// ─────────────────────────────────────────────────────────────────────────────
// Template loader
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Resolves the path to the HTML template file.
 * Works whether the code is running from `src/` (ts-node) or `dist/` (compiled).
 * The template is always located at `<project-root>/src/templates/report.template.html`.
 */
function resolveTemplatePath(): string {
  // __dirname is either <root>/src or <root>/dist depending on execution context.
  // Walking up one level from either location lands us at the project root.
  const projectRoot = path.resolve(__dirname, "..");
  return path.join(projectRoot, "src", "templates", "report.template.html.j2");
}

/**
 * Reads the HTML template from disk and returns its raw content.
 * Throws a descriptive error if the template file is missing.
 */
function loadTemplate(): string {
  const templatePath = resolveTemplatePath();
  if (!fs.existsSync(templatePath)) {
    throw new Error(
      `HTML report template not found at "${templatePath}".\n` +
      `Expected: src/templates/report.template.html.j2`
    );
  }
  return fs.readFileSync(templatePath, "utf8");
}

import type {
  ScanReport,
  PageScanResult,
  A11yViolation,
  ImpactLevel,
} from "./types";
import { IMPACT_ORDER } from "./types";

// ─────────────────────────────────────────────────────────────────────────────
// Console colour helpers
// ─────────────────────────────────────────────────────────────────────────────

/** Maps each axe impact level to a chalk colour for consistent styling. */
const IMPACT_COLOR: Record<ImpactLevel, chalk.Chalk> = {
  critical: chalk.bgRed.white.bold,
  serious: chalk.red.bold,
  moderate: chalk.yellow.bold,
  minor: chalk.cyan,
};

/** Wraps an impact string in its associated colour. */
function colorImpact(impact: ImpactLevel | null): string {
  if (!impact) return chalk.grey("unknown");
  return IMPACT_COLOR[impact](` ${impact.toUpperCase()} `);
}

/** Prints a horizontal divider line to the console. */
function divider(char = "─", length = 72): void {
  console.log(chalk.grey(char.repeat(length)));
}

// ─────────────────────────────────────────────────────────────────────────────
// Console Reporter
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Prints a full coloured scan report to the console.
 * Violations are grouped by page and sorted by severity (most → least).
 *
 * @param report   The completed ScanReport from the Analyzer.
 * @param verbose  If true, print each violating DOM node's selector + snippet.
 */
export function printConsoleReport(report: ScanReport, verbose = false): void {
  console.log("\n");
  divider("═");
  console.log(
    chalk.bold.white("  🔍  Accessibility Scan Report") +
    chalk.grey(`  —  ${new Date(report.generatedAt).toLocaleString()}`)
  );
  divider("═");

  const threshold = report.config.failOn ?? "critical";
  console.log(
    chalk.grey(`  Fail threshold : `) +
    colorImpact(threshold) +
    chalk.grey("  and above")
  );
  console.log(
    chalk.grey(`  URLs scanned   : `) + chalk.white(report.pages.length)
  );
  console.log(
    chalk.grey(`  Total issues   : `) +
    chalk.white(report.totalViolations) +
    chalk.grey(
      report.totalSuppressed > 0
        ? `  (${report.totalSuppressed} suppressed by baseline)`
        : ""
    )
  );

  // ── Per-page output ─────────────────────────────────────────────────────────
  for (const page of report.pages) {
    console.log("\n");
    divider();
    const pageStatus = page.shouldFail
      ? chalk.bgRed.white.bold(" FAIL ")
      : chalk.bgGreen.black.bold(" PASS ");

    console.log(
      `  ${pageStatus}  ${chalk.underline.cyan(page.url)}`
    );

    if (page.error) {
      console.log(chalk.red(`\n  ⚠ Could not scan: ${page.error}\n`));
      continue;
    }

    if (page.violations.length === 0) {
      console.log(chalk.green("\n  ✔ No violations found.\n"));
      continue;
    }

    // Sort violations by severity before printing.
    const sorted = sortBySeverity(page.violations);

    console.log(
      chalk.grey(`\n  ${page.violations.length} violation(s) found:\n`)
    );

    for (const [i, v] of sorted.entries()) {
      printViolation(v, i + 1, verbose);
    }

    if (page.suppressedCount > 0) {
      console.log(
        chalk.grey(
          `\n  ℹ  ${page.suppressedCount} violation(s) suppressed by baseline.\n`
        )
      );
    }
  }

  // ── Overall summary ─────────────────────────────────────────────────────────
  console.log("\n");
  divider("═");

  if (report.shouldFail) {
    console.log(
      chalk.bgRed.white.bold(
        "  ✖  SCAN FAILED — critical accessibility issues detected."
      )
    );
    console.log(
      chalk.red(
        "     Exit code 1 will be returned. Fix violations before merging.\n"
      )
    );
  } else {
    console.log(
      chalk.bgGreen.black.bold("  ✔  SCAN PASSED — no blocking violations found.")
    );
    if (report.totalViolations > 0) {
      console.log(
        chalk.yellow(
          `     ${report.totalViolations} lower-severity issue(s) detected — review recommended.\n`
        )
      );
    } else {
      console.log(chalk.green("     Excellent! No issues found.\n"));
    }
  }

  divider("═");
  console.log("\n");
}

/** Prints a single violation block to the console. */
function printViolation(
  v: A11yViolation,
  index: number,
  verbose: boolean
): void {
  const suppressed = v.suppressed ? chalk.grey(" [suppressed]") : "";
  const wcag =
    v.wcagLabels.length > 0
      ? chalk.grey("  " + v.wcagLabels.join(" · "))
      : "";

  console.log(
    `  ${chalk.bold(String(index).padStart(2, " "))}. ` +
    colorImpact(v.impact) +
    suppressed +
    `  ${chalk.white.bold(v.id)}` +
    wcag
  );
  console.log(
    `      ${chalk.grey(v.description)}`
  );
  console.log(
    `      ${chalk.blueBright(v.helpUrl)}`
  );

  if (verbose) {
    for (const node of v.nodes.slice(0, 3)) {
      // Limit to 3 nodes per violation to keep output readable.
      console.log(chalk.grey(`        • ${node.target.join(" > ")}`));
      if (node.failureSummary) {
        const summary = node.failureSummary
          .split("\n")
          .map((l: string) => `          ${l}`)
          .join("\n");
        console.log(chalk.grey(summary));
      }
    }
    if (v.nodes.length > 3) {
      console.log(
        chalk.grey(`        … and ${v.nodes.length - 3} more node(s).`)
      );
    }
  } else {
    console.log(
      chalk.grey(`      Affects ${v.nodes.length} element(s) on the page.`)
    );
  }
  console.log();
}

// ─────────────────────────────────────────────────────────────────────────────
// HTML Reporter
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Generates a self-contained HTML report and writes it to `outputPath`.
 * The report uses inline CSS so it renders correctly without external assets —
 * ideal for attaching as a CI artefact.
 *
 * @param report      The completed ScanReport.
 * @param outputPath  Absolute or relative path for the output file.
 */
export function generateHtmlReport(
  report: ScanReport,
  outputPath: string
): void {
  const resolvedPath = path.resolve(outputPath);
  const dir = path.dirname(resolvedPath);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

  const html = buildHtml(report);
  fs.writeFileSync(resolvedPath, html, "utf8");
  console.log(chalk.grey(`  HTML report written → ${resolvedPath}`));
}

// ─── HTML build helpers ──────────────────────────────────────────────────────

function sortBySeverity(violations: A11yViolation[]): A11yViolation[] {
  return [...violations].sort((a, b) => {
    const ai = a.impact ? IMPACT_ORDER.indexOf(a.impact) : 999;
    const bi = b.impact ? IMPACT_ORDER.indexOf(b.impact) : 999;
    return ai - bi;
  });
}

function impactBadgeClass(impact: ImpactLevel | null): string {
  if (!impact) return "impact-unknown";
  return `impact-${impact}`;
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderViolationRows(violations: A11yViolation[]): string {
  if (violations.length === 0) {
    return `<tr><td colspan="5" class="no-issues">✔ No violations found</td></tr>`;
  }
  return sortBySeverity(violations)
    .map((v) => {
      const suppressed = v.suppressed
        ? '<span class="suppressed-badge">suppressed</span>'
        : "";
      const wcag =
        v.wcagLabels.length > 0
          ? `<span class="wcag-labels">${v.wcagLabels.join(" · ")}</span>`
          : "";
      const nodeList = v.nodes
        .slice(0, 5)
        .map(
          (n) =>
            `<code class="selector">${escapeHtml(n.target.join(" > "))}</code>`
        )
        .join("");
      const more =
        v.nodes.length > 5
          ? `<span class="more-nodes">+${v.nodes.length - 5} more</span>`
          : "";

      return `
        <tr class="${v.suppressed ? "suppressed-row" : ""}">
          <td>
            <span class="impact-badge ${impactBadgeClass(v.impact)}">
              ${v.impact ?? "unknown"}
            </span>
          </td>
          <td>
            <strong>${escapeHtml(v.id)}</strong>${suppressed}
            ${wcag}
          </td>
          <td class="desc">${escapeHtml(v.description)}</td>
          <td>${nodeList}${more}</td>
          <td>
            <a href="${escapeHtml(v.helpUrl)}" target="_blank" rel="noopener">
              Learn more ↗
            </a>
          </td>
        </tr>`;
    })
    .join("\n");
}

function renderPageSection(page: PageScanResult): string {
  const statusClass = page.shouldFail ? "status-fail" : "status-pass";
  const statusLabel = page.shouldFail ? "FAIL" : "PASS";

  const body = page.error
    ? `<div class="scan-error">⚠ Could not scan this URL: ${escapeHtml(page.error)}</div>`
    : `
      <table class="violations-table">
        <thead>
          <tr>
            <th>Impact</th>
            <th>Rule ID / WCAG</th>
            <th>Description</th>
            <th>Affected Elements</th>
            <th>Reference</th>
          </tr>
        </thead>
        <tbody>
          ${renderViolationRows(page.violations)}
        </tbody>
      </table>
      ${page.suppressedCount > 0
      ? `<p class="suppressed-note">ℹ ${page.suppressedCount} violation(s) suppressed by baseline configuration.</p>`
      : ""
    }`;

  return `
    <section class="page-section">
      <div class="page-header">
        <span class="status-badge ${statusClass}">${statusLabel}</span>
        <h2 class="page-url">${escapeHtml(page.url)}</h2>
        <span class="scan-meta">Scanned: ${new Date(page.scannedAt).toLocaleString()}</span>
      </div>
      ${body}
    </section>`;
}

/**
 * Builds the final HTML string by loading the template from disk and
 * substituting all {{PLACEHOLDER}} tokens with computed values.
 *
 * Placeholders defined in report.template.html:
 *   {{TITLE_DATE}}             — localeDateString of generatedAt
 *   {{GENERATED_AT}}           — localeString of generatedAt
 *   {{FAIL_THRESHOLD}}         — config.failOn value
 *   {{OVERALL_CLASS}}          — CSS class: "status-fail" | "status-pass"
 *   {{OVERALL_ICON}}           — ✖ or ✔
 *   {{OVERALL_LABEL}}          — "FAILED" | "PASSED"
 *   {{URLS_SCANNED}}           — number of pages scanned
 *   {{TOTAL_VIOLATIONS}}       — total violation count
 *   {{TOTAL_VIOLATIONS_COLOR}} — hex colour for the violations card value
 *   {{TOTAL_SUPPRESSED}}       — baseline-suppressed count
 *   {{FAILING_PAGES}}          — number of pages that triggered a fail
 *   {{PAGE_SECTIONS}}          — rendered HTML for all page sections
 */
function buildHtml(report: ScanReport): string {
  const template = loadTemplate();
  const overallClass = report.shouldFail ? "status-fail" : "status-pass";
  const overallLabel = report.shouldFail ? "FAILED" : "PASSED";

  /** Simple token replacer — replaces every occurrence of {{KEY}} in the template. */
  const fill = (tmpl: string, key: string, value: string): string =>
    tmpl.split(`{{${key}}}`).join(value);

  return [
    ["TITLE_DATE", new Date(report.generatedAt).toLocaleDateString()],
    ["GENERATED_AT", new Date(report.generatedAt).toLocaleString()],
    ["FAIL_THRESHOLD", report.config.failOn ?? "critical"],
    ["OVERALL_CLASS", overallClass],
    ["OVERALL_ICON", report.shouldFail ? "✖" : "✔"],
    ["OVERALL_LABEL", overallLabel],
    ["URLS_SCANNED", String(report.pages.length)],
    ["TOTAL_VIOLATIONS", String(report.totalViolations)],
    ["TOTAL_VIOLATIONS_COLOR", report.totalViolations > 0 ? "#f85149" : "#3fb950"],
    ["TOTAL_SUPPRESSED", String(report.totalSuppressed)],
    ["FAILING_PAGES", String(report.pages.filter((p) => p.shouldFail).length)],
    ["PAGE_SECTIONS", report.pages.map(renderPageSection).join("\n")],
  ].reduce((tmpl, [key, value]) => fill(tmpl, key, value), template);
}
