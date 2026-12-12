GATE: PASS

The only waiver covers the headline length stress test. It expands the title to 45 characters, forcing a fourth line. The final fixed title fits three lines at both 1440 and 390 pixels. There are no open failures.

# KnowledgeForge redesign

## Scope and design

The source is [vladbrincoveanu/KnowledgeForge](https://github.com/vladbrincoveanu/KnowledgeForge) on main at `85ba895c6`. The [public site](https://www.knowledge-forge.com/) has a product page. The checkout originally sent the root URL to the architecture viewer. The redesign uses the public entry point and preserves the direct viewer route.

| Route | What to try |
| --- | --- |
| `/` | Choose Business, System or Code. Select a map node and follow its dependencies in the inspector. |
| `/workspace` | Queue Git repositories or local archives. A folder stays in memory until you select Extract. Review the files for secrets before uploading. |
| `/code-architecture` | Inspect an extracted graph. A failed connection opens a labeled checkout demo with a retry action. |
| `/review` | Inspect candidate values and evidence, then approve, reject or correct an item. Bulk approval targets the displayed run. |
| `/settings` | Set an API destination, key and review preferences for the current page session. Reloading resets them. |

The software design uses the existing network mark, navy text and blueprint blue on a near-white canvas. That keeps the graph readable and reserves blue for selections and primary actions. Funnel Display, Funnel Sans and DM Mono distinguish headings, prose and code. The split hero has a centered navigation bar, an original isometric SVG map and an interactive inspector set against fluted glass. A dark workflow section, rolling offer figures and a sand-colored closing section with a large action complete the page. The voice is direct and technical, using repository, service and dependency throughout.

The checkout map is an illustrative payment flow. The free first map, 20-minute walkthrough, founder links, deployment options and control objectives follow the existing site. No certification is claimed. Language marks reflect the repository’s extractors. The domain, GitHub links and email destinations are real. No new brand, client photography, placeholder artwork or contact form is required. Font licenses and icon credits are included with the assets.

## Design checks

The final desktop and phone consistency run recorded zero failures and 19 warnings. The gate grouped these into 18 nonblocking warnings. They concern the digits moving behind the counter window, workflow illustration coverage, type hierarchy, section spacing, button wording and placement, and navigation labels and destinations. The counters settle on 1 and 20. Both internal routes flagged by the static link check opened correctly with React Router. The checker identified no assumed facts.

## Verification

Run the frontend with `npm run dev` from the UI directory. Production hosting must serve the built index for the React routes and route API requests and WebSockets to the backend.

- The production build and TypeScript check passed. All 102 tests in 20 files passed.
- The layout check found no issues at 1440 × 900, 1024 × 768, 820 × 1180, 768 × 1024 and 390 × 844. The narrow check also covered 320 pixels. Copy lint had no failures or warnings.
- Both performance runs had zero measured layout shift, zero broken requests and no failing checks. The three warnings concern the three local font families at both widths and the Go vector’s intrinsic size on desktop. The SVG scales without a larger bitmap download.
- The repository lacks the ESLint 9 configuration required by its lint command. A separate local check of the changed TypeScript sources produced no errors. It flagged three unused declarations and an unused lint directive.
- The populated viewer used the Airbyte architecture JSON bundled with the repository. Uploads and review mutations used test doubles. Docker was unavailable, so live extraction, persistence and the full backend workflow remain unverified. No source was submitted for extraction and nothing was deployed.
