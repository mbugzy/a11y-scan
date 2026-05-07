# Automated Accessibility Testing Framework (a11y-scan) - Development Documentation

## 1. Introduction
The `a11y-scan` project is an automated accessibility testing framework designed as a "Shift-Left" CI/CD tool. It scans configured URLs for WCAG 2.1 and 2.2 Level AA compliance, providing fast feedback loops for development teams.

## 2. Stages of Development

### Phase 1: Planning and Tool Selection
- **Objective**: Create an automated, reliable method to detect accessibility violations during the CI/CD pipeline before code reaches production.
- **Tools Chosen**:
  - **axe-core**: Selected for its robust, industry-standard accessibility rule engine that minimizes false positives.
  - **Playwright**: Chosen over static HTML parsers to support modern Single Page Applications (SPAs). Playwright waits for `networkidle`, ensuring all dynamic content and frameworks (React, Vue, Angular) are fully rendered before the accessibility scan executes.
  - **TypeScript**: Adopted to ensure type safety, self-documenting code, and a maintainable architecture.

### Phase 2: Core Architecture Implementation
The application was designed with separation of concerns in mind, divided into discrete functional modules:
- **Scanner (`scanner.ts`)**: Handles headless browser automation via Playwright and injects the axe-core evaluation script into the page.
- **Analyzer (`analyzer.ts`)**: Normalizes raw axe-core data, translates WCAG tags, and evaluates whether the current run meets the fail-build criteria.
- **Reporter (`reporter.ts`)**: Formats the analyzed data into user-friendly outputs (Console and HTML).
- **CLI (`index.ts`)**: Orchestrates the end-to-end workflow and handles user input using Commander.js.

### Phase 3: Advanced Features Development
- **Fail-Build Logic**: Implemented customizable severity thresholds (`failOn`). This allows the CI pipeline to automatically halt if violations of a certain severity (e.g., `critical` or `serious`) are detected.
- **Baseline Suppression**: Added a `baseline` array to the configuration. This allows teams to acknowledge existing technical debt (known issues) so they are reported but do not fail the build, preventing friction in active development.
- **Severity Overrides**: Implemented `levelOverrides` to allow organizations to adjust the impact level of specific rules according to their internal risk policies.
- **Human-Readable WCAG Mapping**: Developed a regex-based parser to translate raw, opaque axe-core tags (e.g., `wcag143`) into readable standard labels (e.g., `WCAG 1.4.3`).

### Phase 4: Reporting and CI/CD Integration
- Built a visually structured console output using `chalk` for immediate developer feedback in terminal environments.
- Created a standalone HTML report generator using Nunjucks (`.j2`) templates. These self-contained reports can be easily attached as build artifacts in CI systems like GitHub Actions or GitLab CI.

## 3. Key Decisions and Rationale

- **Playwright vs. Puppeteer/jsdom**: Playwright provides superior cross-browser support out of the box and features highly reliable wait states (`networkidle`). This is critical for preventing flaky tests when scanning highly dynamic modern web applications.
- **Separation of Analyzer and Reporter**: By decoupling the business logic (thresholds, suppression, tag mapping) from the presentation layer, the system remains extensible. Adding new output formats (like JSON, JUnit XML, or CSV) requires zero changes to the core scanning or analyzing logic.
- **Baseline Suppression over Disabling Rules**: Instead of completely disabling failing rules via axe-core configurations, the baseline feature runs the rules but filters them out of the failure conditions. This ensures that technical debt remains visible in reports without actively blocking pull requests.

## 4. Results
The final product is a highly configurable, reliable CLI tool ready for enterprise CI/CD pipelines. It successfully:
- Prevents accessibility regressions by proactively failing builds on critical violations.
- Provides a smooth integration path for legacy applications via baseline suppression.
- Generates clear, actionable, and visually appealing reports for developers, QA engineers, and compliance teams.
