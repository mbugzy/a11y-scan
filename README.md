# a11y-scan 🔍

> **Automated Accessibility Testing Framework** — a "Shift-Left" CI/CD tool that scans URLs for WCAG 2.1/2.2 Level AA compliance using Playwright + axe-core.

---

## Features

| Feature | Detail |
|---|---|
| **WCAG 2.1 / 2.2 AA** | Runs the full `wcag2a`, `wcag2aa`, `wcag21aa`, `wcag22aa` axe-core tag set |
| **Smart Wait** | Waits for `networkidle` before scanning — SPA-friendly |
| **Fail-Build Logic** | Exits with code `1` if any violation meets or exceeds the configured threshold |
| **Baseline Suppression** | Ignore known/accepted rule IDs so they don't block the build |
| **Console Report** | Colour-coded, severity-sorted output via chalk |
| **HTML Report** | Self-contained dark-theme report — attach as a CI artefact |
| **CLI Override** | `--fail-on` flag to change the threshold without editing config |
| **Level Overrides** | Override the impact level of specific axe-core rules |

---

## Quick Start

```bash
# 1. Install dependencies
npm install

# 2. Install Playwright browsers (first time only)
npx playwright install chromium

# 3. Run the scanner
npm run scan
# or with ts-node directly:
npx ts-node src/index.ts scan --config a11y.config.js --verbose
```

---

## CLI Reference

### `scan`

```
a11y-scan scan [options]

Options:
  -c, --config <path>    Path to config file           [default: a11y.config.js]
  -o, --output <path>    HTML report output path        [default: reports/a11y-report.html]
  --fail-on <level>      Override failOn threshold      [critical|serious|moderate|minor]
  -v, --verbose          Print each violating DOM node
  --no-html              Skip HTML report generation
  -h, --help             Show help
```

### `list-rules`

```
a11y-scan list-rules
```

Prints all available axe-core rule IDs — useful when building your `baseline` list.

---

## Configuration (`a11y.config.js`)

```js
module.exports = {
  // URLs to audit
  urls: [
    'https://example.com',
    'https://example.com/about',
  ],

  // Fail the build if any violation at or above this level is found
  // Values: 'critical' | 'serious' | 'moderate' | 'minor'
  failOn: 'critical',

  // Rule IDs to suppress (known/accepted issues)
  baseline: [
    // 'color-contrast',
  ],

  // Override the impact level for specific rules
  levelOverrides: {
    // 'color-contrast': 'serious',
  },

  // Fine-tune which WCAG tags axe-core checks
  axeOptions: {
    runOnly: {
      type: 'tag',
      values: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'],
    },
  },

  browserOptions: {
    extraWaitMs: 500,           // Extra wait after networkidle
    viewport: { width: 1280, height: 720 },
  },
};
```

---

## Exit Codes

| Code | Meaning |
|---|---|
| `0` | All checks passed — safe to continue the build |
| `1` | Critical accessibility violations found — build must be halted |
| `2` | Scanner/configuration error (not a test failure) |

---

## CI/CD Integration

### GitHub Actions

```yaml
- name: Install a11y-scan
  run: npm ci

- name: Install Playwright browsers
  run: npx playwright install --with-deps chromium

- name: Run accessibility scan
  run: npx ts-node src/index.ts scan --config a11y.config.js

- name: Upload HTML report
  if: always()
  uses: actions/upload-artifact@v4
  with:
    name: a11y-report
    path: reports/a11y-report.html
```

---

## Architecture

```
src/
├── index.ts      CLI entry (Commander.js) — orchestrates the pipeline
├── scanner.ts    Playwright browser + axe-core injection + smart wait
├── analyzer.ts   WCAG tag mapping + baseline suppression + fail-build logic
├── reporter.ts   Console (chalk) + HTML report generation
└── types.ts      Shared TypeScript interfaces
```

### WCAG Tag Mapping

axe-core tags rules with strings like `"wcag111"`, `"wcag143"`, `"wcag2aa"`.  
The Analyzer parses these with a regex to produce human-readable labels:

| axe tag | Label |
|---|---|
| `wcag111` | WCAG 1.1.1 |
| `wcag143` | WCAG 1.4.3 |
| `wcag412` | WCAG 4.1.2 |
| `wcag2aa` | WCAG 2 (AA) |
| `wcag21aa` | WCAG 2.1 (AA) |

---

## Build

```bash
npm run build   # Compile TypeScript → dist/
npm start       # Run compiled output
```
