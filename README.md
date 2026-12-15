<p align="center">
  <img src="marketplace/logo.png?raw=true" alt="PR Hub Logo" width="112" />
</p>

# PR Hub — Azure DevOps Pull Request Manager

> An actively maintained, workflow-focused fork of the archived [cribeiro84/azure-devops-pull-request-hub](https://github.com/cribeiro84/azure-devops-pull-request-hub) extension.

Manage Pull Requests across multiple Azure DevOps projects and Git repositories from a single, fast, triage-first hub built natively with `azure-devops-ui`.

---

## Why This Fork Exists

The original *Azure DevOps Pull Request Manager Hub* solved a real pain point—seeing active PRs across repositories in one place—but the upstream repository was archived. Meanwhile, day-to-day engineering workflows exposed several bottlenecks when managing dozens of concurrent PRs across multiple teams and repositories:

- **No clear triage queue**: Active PRs mixed items waiting on the author, drafts, approved PRs, and PRs with new commits after a review.
- **Slow startup & UI flickering**: Fetching PRs, threads, policies, and work items sequentially caused slow initial renders and progressive row jumping.
- **No release-readiness visibility**: Determining which PRs were actually ready to merge/tag for release required opening each PR individually.
- **Repetitive release tagging**: Applying a `release` tag or batch tags across approved PRs had to be done one PR at a time.
- **Volatile local state**: Preferences and filters were tied only to browser storage instead of roaming with the user's Azure DevOps profile.

**PR Hub** addresses these gaps directly while keeping 100% compatibility with Azure DevOps Services' native Light and Dark themes.

---

## Key Enhancements Over Upstream

### 1. Triage-First Workflow Tabs & Custom Saved Views
- **Built-in Action Tabs**:
  - **To Review**: Surfaces only PRs that genuinely need your attention (unreviewed, vote reset, new commits pushed after your last review/comment, or author replied to your thread) while automatically excluding drafts and items waiting on the author.
  - **My PRs**: Tracks PRs created by you.
  - **To Publish**: Filters PRs that satisfy all release-readiness rules and are ready to be merged or tagged.
  - **All**: Full active overview with an optional automatic `Not Draft` filter preset in the filter bar.
- **Custom Filter Tabs**: Save any filter combination as a named tab, update existing tabs in place, hide unused built-in tabs, and delete custom tabs with confirmation.
- **User-Scoped Persistence**: Saved tabs, view presets, and user preferences persist via Azure DevOps `ExtensionDataService` (`User` scope) with `localStorage` fallback.

### 2. Accurate Review Attention & Status Engine
- **Smart Re-Review Detection**: Tracks both your last vote timestamp (`myLastVoteDate`) and your last real text comment (`myLastCommentDate`) against the latest source commit—eliminating false positives when you comment on new commits without re-casting a `-5` vote.
- **Standardized Circular Status Badges**: Crisp inline SVG status indicators (24px/16px) with sortable priority, covering: *Needs Review*, *New Commits / Vote Reset*, *Author Replied*, *Waiting for Author*, *Rejected / Policy Failure*, *Reviewed by Me*, *Ready to Publish*, and *Draft*.

### 3. Configurable Release Readiness Rules
- **Policy Evaluation**: Checks branch policies and required reviewers while excluding completion-time-only policies (such as *Require a merge strategy*) that do not block pre-merge readiness.
- **Per-User Rule Overrides**: Optionally override repository defaults in **User Preferences** with custom minimum approval counts, specific counted reviewers (multi-select team member list), and unresolved-comment enforcement.
- **Stale PR Aging**: Dual-date `When` column showing creation date and last commit age, with configurable warning and critical thresholds.

### 4. Bulk Tagging & Release Management
- **Bulk Tags Mode**: Toggleable multi-select mode with quick-selection helpers (`Select Visible`, `Select Ready`, `Select No "release"`).
- **Fast Tagging**: Tag input with autocomplete from existing PR tags, dynamic quick-tag chips, one-click `Add Release`, bulk `Apply Tag` / `Remove Tag`, bulk `Approve`, and clipboard export (`Copy List`) with an iframe-safe fallback.

### 5. Sub-Second Perceived Performance (Stale-While-Revalidate)
- **Instant Cached Boot**: Renders cached project and PR state immediately on load, then silently revalidates in the background with a discreet `Updating...` spinner.
- **Atomic Hydration**: Waits for PR threads, policies, tags, and work items (`readyPromise`) before committing rows, preventing table layout shifts and flickering.
- **Collapsible Grouping**: Group active PRs by **Repository** or **Target Branch** with full-width collapsible section headers.

---

## Tech Stack & Architecture

| Layer | Technology |
| --- | --- |
| UI & Design System | React 16, TypeScript, `azure-devops-ui` |
| Platform SDK & APIs | `azure-devops-extension-sdk`, `azure-devops-extension-api` (Git, Core, WorkItemTracking) |
| Persistence & Caching | Azure DevOps `ExtensionDataService` (User scope) + `localStorage` SWR cache |
| Packaging | `react-scripts` (Webpack), `tfx-cli` (`.vsix` packaging) |

Key modules:
- [`src/tabs/PullRequestsTab.tsx`](src/tabs/PullRequestsTab.tsx) — Main hub view, workflow tabs, SWR cache hydration, grouping, and bulk actions.
- [`src/models/PullRequestModel.tsx`](src/models/PullRequestModel.tsx) — PR hydration, review attention heuristics, release readiness, and status indicators.
- [`src/services/ExtensionStorageService.ts`](src/services/ExtensionStorageService.ts) — Cross-session user storage and review memory store.
- [`src/components/UserPreferencesPanel.tsx`](src/components/UserPreferencesPanel.tsx) — Native preferences panel for approval overrides, thresholds, and tab restoration.
- [`src/components/Columns.tsx`](src/components/Columns.tsx) — Compact table columns, inline labels, aging highlights, and policy/comment tooltips.

---

## Getting Started (Build & Package)

### Prerequisites
- Node.js (LTS) & npm
- `tfx-cli` (included via `devDependencies`)

### Install & Build

```bash
npm ci
npm run build
```

### Package Private VSIX

Before packaging for your own Azure DevOps organization, update `publisher` in `vss-extension.json` and `id` in `vss-extension.release.json` to match your Visual Studio Marketplace publisher.

```bash
npm run package-release
```

This generates `azure-devops-pull-request-manager-hub.vsix` ready to upload to the Visual Studio Marketplace (private or public) and install in your Azure DevOps organization.

---

## Credits & License

- **Original Project**: [Carlos Alessandro Ribeiro (`cribeiro84`)](https://github.com/cribeiro84/azure-devops-pull-request-hub) — archived upstream foundation.
- **License**: Licensed under the [MIT License](LICENSE).
