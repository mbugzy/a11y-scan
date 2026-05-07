#!/usr/bin/env node
/**
 * src/index.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * CLI entry point — orchestrates the full scan pipeline:
 *
 *   1. Parse CLI flags with Commander.js
 *   2. Load & validate the a11y config file
 *   3. Run the Scanner  (Playwright + axe-core)
 *   4. Run the Analyzer (WCAG mapping + fail-build logic)
 *   5. Run the Reporter (console + HTML)
 *   6. Exit with code 0 (pass) or 1 (fail)
 *
 * Usage:
 *   npx ts-node src/index.ts scan [options]
 *   node dist/index.js scan [options]
 * ─────────────────────────────────────────────────────────────────────────────
 */

import path from "path";
import { Command } from "commander";
import chalk from "chalk";

import { scanUrls } from "./scanner";
import { analyzeResults } from "./analyzer";
import { printConsoleReport, generateHtmlReport } from "./reporter";
import type { A11yConfig, ImpactLevel } from "./types";
import { IMPACT_ORDER } from "./types";

// ─────────────────────────────────────────────────────────────────────────────
// Config loader
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Loads and validates the a11y config file.
 * Supports both .js (CommonJS module) and .json files.
 *
 * @param configPath  Path to the config file (absolute or relative to cwd).
 * @returns           The resolved A11yConfig object.
 */
function loadConfig(configPath: string): A11yConfig {
  const resolved = path.resolve(process.cwd(), configPath);

  let raw: unknown;
  try {
    // require() works for both .js and .json files in CommonJS context.
    raw = require(resolved); // eslint-disable-line @typescript-eslint/no-var-requires
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`Failed to load config from "${resolved}": ${msg}`);
  }

  return validateConfig(raw, resolved);
}

/**
 * Validates that the loaded config has the required shape.
 * Provides helpful error messages rather than cryptic type errors at runtime.
 */
function validateConfig(raw: unknown, filePath: string): A11yConfig {
  if (typeof raw !== "object" || raw === null) {
    throw new Error(`Config at "${filePath}" must export a plain object.`);
  }

  const config = raw as Record<string, unknown>;

  if (!Array.isArray(config["urls"]) || config["urls"].length === 0) {
    throw new Error(
      `Config at "${filePath}" must have a non-empty "urls" array.`
    );
  }

  for (const url of config["urls"] as unknown[]) {
    if (typeof url !== "string") {
      throw new Error(`All entries in "urls" must be strings. Got: ${JSON.stringify(url)}`);
    }
    try {
      new URL(url);
    } catch {
      throw new Error(`Invalid URL in config: "${url}"`);
    }
  }

  if (
    config["failOn"] !== undefined &&
    !IMPACT_ORDER.includes(config["failOn"] as ImpactLevel)
  ) {
    throw new Error(
      `"failOn" must be one of: ${IMPACT_ORDER.join(", ")}. Got: "${config["failOn"]}"`
    );
  }

  if (config["levelOverrides"] !== undefined) {
    if (typeof config["levelOverrides"] !== "object" || config["levelOverrides"] === null || Array.isArray(config["levelOverrides"])) {
      throw new Error(`"levelOverrides" must be a plain object.`);
    }
    const overrides = config["levelOverrides"] as Record<string, unknown>;
    for (const [ruleId, level] of Object.entries(overrides)) {
      if (typeof level !== "string" || !IMPACT_ORDER.includes(level as ImpactLevel)) {
        throw new Error(
          `Invalid impact level "${level}" for rule "${ruleId}" in levelOverrides. Must be one of: ${IMPACT_ORDER.join(", ")}`
        );
      }
    }
  }

  return config as unknown as A11yConfig;
}

// ─────────────────────────────────────────────────────────────────────────────
// CLI definition
// ─────────────────────────────────────────────────────────────────────────────

const program = new Command();

program
  .name("a11y-scan")
  .description(
    "Automated WCAG 2.1/2.2 Level AA accessibility scanner for CI/CD pipelines"
  )
  .version("1.0.0");

// ── `scan` command ──────────────────────────────────────────────────────────
program
  .command("scan")
  .description("Scan URLs defined in the config file for accessibility violations")
  .option(
    "-c, --config <path>",
    "Path to the a11y config file",
    "a11y.config.js"
  )
  .option(
    "-o, --output <path>",
    "Path for the HTML report output file",
    "reports/a11y-report.html"
  )
  .option(
    "--fail-on <level>",
    `Override the failOn threshold (${IMPACT_ORDER.join(" | ")})`
  )
  .option("-v, --verbose", "Print each violating DOM element to the console")
  .option(
    "--no-html",
    "Skip HTML report generation (console output only)"
  )
  .action(async (options: {
    config: string;
    output: string;
    failOn?: string;
    verbose?: boolean;
    html: boolean;
  }) => {
    console.log(chalk.bold.cyan("\n  ╔═══════════════════════════════════╗"));
    console.log(chalk.bold.cyan("  ║      a11y-scan  —  v1.0.0         ║"));
    console.log(chalk.bold.cyan("  ╚═══════════════════════════════════╝\n"));

    // ── Load config ──────────────────────────────────────────────────────────
    let config: A11yConfig;
    try {
      config = loadConfig(options.config);
      console.log(chalk.grey(`  Config   : ${path.resolve(options.config)}`));
      console.log(chalk.grey(`  URLs     : ${config.urls.length}`));
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error(chalk.red(`\n  [error] ${msg}\n`));
      process.exit(2); // Exit 2 = configuration error (distinct from test failure)
    }

    // ── CLI override for failOn ──────────────────────────────────────────────
    if (options.failOn) {
      if (!IMPACT_ORDER.includes(options.failOn as ImpactLevel)) {
        console.error(
          chalk.red(
            `\n  [error] --fail-on must be one of: ${IMPACT_ORDER.join(", ")}\n`
          )
        );
        process.exit(2);
      }
      config.failOn = options.failOn as ImpactLevel;
      console.log(
        chalk.yellow(`  failOn   : ${config.failOn} (overridden via CLI)`)
      );
    }

    console.log(
      chalk.grey(`  Fail on  : ${config.failOn ?? "critical"} and above`)
    );
    if ((config.baseline ?? []).length > 0) {
      console.log(
        chalk.grey(`  Baseline : ${(config.baseline ?? []).length} suppressed rule(s)`)
      );
    }

    // ── Run Scanner ──────────────────────────────────────────────────────────
    console.log(chalk.bold.white("\n  Starting scanner…"));
    let rawResults;
    try {
      rawResults = await scanUrls(config, options.verbose ?? false);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error(chalk.red(`\n  [error] Scanner crashed: ${msg}\n`));
      process.exit(2);
    }

    // ── Run Analyzer ─────────────────────────────────────────────────────────
    const report = analyzeResults(rawResults, config);

    // ── Console Report ───────────────────────────────────────────────────────
    printConsoleReport(report, options.verbose ?? false);

    // ── HTML Report ──────────────────────────────────────────────────────────
    if (options.html !== false) {
      generateHtmlReport(report, options.output);
    }

    // ── Exit Code ────────────────────────────────────────────────────────────
    // This is the critical CI/CD integration point:
    //   exit 0 → all checks passed, build may continue
    //   exit 1 → critical accessibility issues found, build must be halted
    //   exit 2 → scanner/config error (not a test failure)
    process.exit(report.shouldFail ? 1 : 0);
  });

// ── `list-rules` command ────────────────────────────────────────────────────
program
  .command("list-rules")
  .description("List all available axe-core rule IDs (useful for building a baseline)")
  .action(async () => {
    // Dynamically import axe-core to get the rule list without launching a browser.
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const axe = require("axe-core");
    const rules: Array<{ ruleId: string; description: string; tags: string[] }> =
      axe.getRules();

    console.log(
      chalk.bold.white(`\n  axe-core rule IDs (${rules.length} total)\n`)
    );
    console.log(
      chalk.grey(
        "  Add any of these IDs to the 'baseline' array in a11y.config.js to suppress them.\n"
      )
    );

    for (const rule of rules) {
      const wcagTags = rule.tags
        .filter((t: string) => t.startsWith("wcag"))
        .join(", ");
      console.log(
        `  ${chalk.cyan(rule.ruleId.padEnd(45))} ${chalk.grey(wcagTags || "—")}`
      );
    }
    console.log();
  });

// ─────────────────────────────────────────────────────────────────────────────
// Bootstrap
// ─────────────────────────────────────────────────────────────────────────────

program.parseAsync(process.argv).catch((err: unknown) => {
  console.error(
    chalk.red(`\n  [fatal] ${err instanceof Error ? err.message : String(err)}\n`)
  );
  process.exit(2);
});
