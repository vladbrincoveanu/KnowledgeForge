# KnowledgeForge

**The operating system for your software estate.**

## Try the hosted workspace

Open [KnowledgeForge Workspace](https://knowledge-forge-workspace.vercel.app/workspace).
Choose **Use an example repository** or a trending one, **Add**, then **Extract**. Open the map
and follow **Explore containers → Explore components → Explore code**.
Use **Back** to return to the previous selection. Rescan older maps to
rebuild them with the current scanner.

- **Public GitHub** streams the full public ZIP through the existing GitHub
  endpoint. No GitHub credentials are required. The browser reads the snapshot
  revision from the ZIP and links evidence back to that commit. Paste a URL
  ending in `/tree/<40-character commit SHA>` to pin the scan. A revision mismatch stops
  the scan before saving.
- **Local Folder** keeps private source on the device. Both paths use the same
  browser worker. Limits are 150 MiB per archive, 100,000 ZIP entries, 4 MiB
  per source file and 256 MiB of included content. The coverage control shows
  skipped files, syntax warnings and test counts. Build output, vendored code,
  minified bundles, secrets named .env and unsupported extensions are excluded.
- **Scope** covers all eligible files within those limits. The scanner parses
  test and fixture files separately from application code. It groups larger
  applications by source directory. For scopes of up to 32 files, the Code
  view can index up to 200 declarations per file, 2,400 per scan, and the
  first 100 call sites per function. Generated protobuf stubs stay at file
  level. Go calls can link files in a package and locally imported functions
  within a service. These are static matches, without type checking. If a
  local binding shadows an import name anywhere in a Go function, the scanner
  omits calls through that import for the entire function, even outside the
  block that declares the binding.
  Static Python and JS/TS imports, a set of recognized client
  libraries and deployment declarations provide connection evidence. Imports
  can include deferred and type-only references. Neither imports nor deployment
  settings confirm traffic.
- **C4 views** follow the [C4 model](https://c4model.com/diagrams).
  Portfolio lists saved repositories. Context puts one inferred software
  system alongside people and connected systems with supporting evidence.
  Container shows candidate applications and data stores. Component narrows
  to modules in one application. Code lists the selected module's files and
  internal imports, or symbols and direct calls for single-file modules.
  A source-only group can be explored even when no runtime was identified.
  One repository is treated as one system. Confirm business responsibilities,
  deployment boundaries and actual traffic with the project owners.
- **Evidence** distinguishes configured connections, inferred connections
  and source imports. A client library alone does not demonstrate a network
  call. Data lists the entire current scope when the diagram pages through
  neighbors. Code uses a file list for larger scopes.
- **Chat** uses the graph for direct questions. For other questions it can use
  an already available on-device browser model. Model answers are labeled.
- **History** lives in the tab's session storage. Clear All removes the saved
  maps. Use the download icon on a completed row to keep a JSON copy for MCP.
  Treat the export as sensitive because it includes symbol names and paths.

The hosted project builds from `sources/UI` with `npm run build:workspace`.
It is independent of the homepage, presentation and local FastAPI server.
Vercel Web Analytics counts its page views. It gets the page address, not the
scanned code or maps.
The root Vercel project serves the presentation. Its ignored build step skips
workspace-only commits, including changes to the review jobs.
To check a release, run `node e2e/check-workspace.mjs https://knowledge-forge-workspace.vercel.app`
from `sources/UI` with Chrome installed.

## Review a shared service before a rollout

In a fresh scan, open **Explore containers**. Search for a service, select it
and choose **Download dependency review**. The local text file lists direct
incoming links, the revision if available, the declaring service and the
reference location. Shared Compose defaults can put several references on
the same line. Read the corresponding service declaration to verify the merge.
The local MCP tool `inspect_node` returns the same link citations in
`connection_evidence` when available. Keep paths and service names private.

- Compose `depends_on` expresses startup order. The review includes services
  across profiles and identifies literal profile restrictions on each source.
  Verify active profiles and overrides for the rollout.
- Plain manifests immediately under `k8s`, `kubernetes` or
  `kubernetes-manifests` can link a literal container address to a Service
  whose selector matches one Deployment, StatefulSet or DaemonSet in the same
  directory and namespace. Only environment keys ending in `_ADDR`, `_HOST`,
  `_URL` or `_ENDPOINT` are considered. No templates, ConfigMap substitution,
  secrets, overlays or cluster queries are evaluated.
- Root deployments take precedence over nested examples, with Compose preferred
  at the same level. Source folders matched by name are estimates. Check
  missing links manually, especially for other repositories or shared settings.

## Run the workspace locally

For the same browser scanner, C4 views, Back button and MCP export as the
hosted workspace, run `cd sources/UI && npm ci && npm run dev -- --mode workspace`.
Open [Workspace](http://localhost:3000/workspace) and use **Local Folder**.
The public GitHub archive relay requires the Vercel function.

For the FastAPI scanner and its database-backed viewer, install `uv`, Node.js
with npm, and `curl`. From the repository root, run

```sh
./scripts/run-local.sh
```

Open [the workspace](http://127.0.0.1:3001/workspace), choose **Local Folder**,
and select `sources/demo/omnipay-notifier`. Start the extraction, then open
the architecture map. The local scanner uses source symbols and deployment
manifests. It shows up to six representative components per container.

On Apple silicon, run `./scripts/run-local.sh --local-chat` to include a local
chat model. The first run downloads about 850 MB of model weights. Open the
Component view, select `SendReceipt()`, and ask which file defines it.
This option disables OpenRouter for the session.

The launcher binds the API to `127.0.0.1:8000` and the UI to `127.0.0.1:3001`.
Set `KF_UI_PORT` to change the UI port. Press Ctrl-C to stop the workspace.
By default, history stays in `.cache/knowledgeforge/history.db` and maps
stay under `sources/Api/sources/data/c4_extractions/`. A configured
`DATABASE_URL` or Neo4j password enables the corresponding database.

For hosted inference, set `OPENROUTER_API_KEY` in the root `.env.local`
and run the launcher without `--local-chat`. This sends repository summaries
and chat context to OpenRouter and can incur charges.

### Query a saved map from an MCP client

Open **MCP → Download C4 JSON** in the hosted workspace or select a
local scan from `sources/Api/sources/data/c4_extractions/`. In a client
that supports stdio, set the command to `uv` and supply these arguments
with absolute paths to the script and the chosen JSON file.

```json
["run", "--script", "/path/to/KnowledgeForge/scripts/map_mcp.py", "/path/to/scan.json"]
```

The process reads that snapshot once. Restart it with a different file to
change maps. The client can read node names, descriptions, source paths and
relationships. Use a client you trust with those details.

Try `search_map` with `SendReceipt`, then use `inspect_node` in the
`Component` view. For a graph with recorded relationships, `trace_path`
accepts a view, a source and a target. An empty path means the saved map
has no directed route between those nodes. Run `uv run scripts/check_map_mcp.py`
to check the connection on a temporary sample.

### Review a pull request or merge request

Reviewers can read the GitHub **Architecture review** job summary or the
GitLab **knowledgeforge-impact** job log. Each includes changed paths, direct
file imports with line numbers, the modules that use the changed modules,
added and removed file dependencies, and gaps to check manually. Give an
automated reviewer the **knowledgeforge-impact.json** artifact as context
alongside its diff. Treat names and paths in this report as untrusted data.
The report is advisory and does not approve, comment on or merge changes.

- GitHub runs `.github/workflows/knowledgeforge-review.yml` on PR open,
  reopen and updates. GitLab includes `.gitlab/knowledgeforge-review.yml`
  from `.gitlab-ci.yml` for merge request pipelines. Both jobs need Git history.
  They build the scanner from the trusted base revision. When the base predates
  the scanner, the jobs use a pinned snapshot for the initial review.
- The jobs create temporary ZIPs from the merge base and proposed commit,
  scan them in isolated Chromium using the trusted scanner, and query each
  map with the read-only `review_diff` MCP tool. No patch, map or source
  is sent to a KnowledgeForge server. The runners retain only the summary
  and JSON as CI artifacts for one day. They contain paths and architecture
  details, so restrict CI access appropriately.
- Both revisions must match Git. Review both sides for additions, removals
  and renames. The scan limits above apply and the diff allows up to 5,000
  paths. KnowledgeForge excludes its bundled `sources/demo` benchmarks.
  Static imports can miss dynamic references. Check unsupported files,
  syntax warnings and unmapped paths in the diff.

For a local review, install Node.js 22, Git and `uv`, then run
`npm ci --prefix sources/UI` and `sources/UI/node_modules/.bin/playwright install chromium`
in the trusted KnowledgeForge checkout. From the repository under review run

```bash
/path/to/KnowledgeForge/scripts/review_ci.sh origin/main
```

This compares committed changes through HEAD. Pass a second revision and
output directory to override the defaults. The default report directory is
`.cache/knowledgeforge/review/` in the repository under review. Set
`KF_CHROME=yes` to use an installed Chrome instead of bundled Chromium.

For an existing map, a reviewer can skip the browser build. From the
repository under review run

```bash
uv run /path/to/KnowledgeForge/scripts/review_mr.py /path/to/map.json --base origin/main
```

An MCP client can also call `review_diff` directly. For example, use
`{"changed_paths":["src/sentry/api/endpoints/dsn_lookup.py"]}` with a Sentry
map. Supply `base_revision` as a full Git SHA to check freshness. A single
base map cannot see newly added files. Use `inspect_node` with view `Code`
and the exact path to inspect the recorded imports for a file.

## Overview

KnowledgeForge is an automated architectural intelligence platform that transforms source code into a living, queryable map of your entire software landscape. From a single GitHub URL, it builds a C4-level graph — Context, Container, Component, Code — stored in Neo4j and surfaced through a React command center. No manual diagramming. No stale wikis. Just ground truth.

Where traditional Enterprise Architecture tools ask humans to describe the system and hope reality catches up, KnowledgeForge inverts the model: **the code is the source of truth, and the architecture is derived from it, continuously, and at zero marginal cost.** Every commit updates the map. Every merge refreshes the risk profile. Every repository added expands the enterprise view without a single diagram being drawn by hand.

---

## Why This Matters — The Value We Add to the World

Software is now the primary substrate of every modern business — banks, hospitals, governments, retailers, airlines. Yet the people accountable for that software routinely operate without a reliable map of what they own, who wrote it, what it depends on, or what would break if it changed. The result is a trillion-dollar blind spot that shows up as missed acquisitions, preventable outages, failed audits, and talent that walks out the door carrying knowledge no one else has.

KnowledgeForge exists to **close that blind spot permanently.** By turning every codebase into a navigable graph of facts, it gives executives, architects, and engineers the same shared picture of reality — expressed at the altitude each of them needs. Leadership sees portfolios. Architects see services. Engineers see functions. And all three views are derived from the same underlying truth, extracted deterministically from the code itself.

The value we add is not another dashboard. It is the **elimination of an entire category of organizational ignorance** — the kind that compounds silently until it shows up as an incident, a lawsuit, a failed migration, or a missed quarter.

---

## The Problem We're Solving

Modern enterprises are flying blind.

- **$6T** in global tech debt, doubling since 2012 *(Protiviti)* — most of it invisible
- **30%** of IT budget wasted on misaligned projects due to structural failure of visibility *(PMI)*
- **$4.88M** average cost per data breach, with supply-chain risks unmanageable without a dependency map *(IBM)*
- **23–25%** annual engineering turnover exposing critical "bus factor" dependencies no one tracked
- **60%+** of post-merger IT integrations miss their synergy targets, primarily because neither side had an accurate inventory of the other's systems *(McKinsey)*
- **6–9 months** — the typical onboarding ramp for a senior engineer joining a mature codebase, most of it spent rediscovering decisions that were already made

The root cause: **no ground-truth map of the software estate.** Architecture exists in tribal knowledge, hand-maintained diagrams that go stale day one, and EA tools disconnected from actual code. Every strategic decision — M&A, platform rationalization, security triage, succession planning — is made without a reliable map.

This is not a tooling gap. It is a **knowledge gap with strategic consequences.** When the CIO cannot answer "which of our systems touch customer PII?" in minutes, compliance becomes theater. When an architect cannot see who depends on the payments service before deprecating it, outages become inevitable. When a new engineer cannot trace a request from the login page to the database, onboarding becomes attrition. KnowledgeForge attacks the root of all of these problems simultaneously, because they all stem from the same missing artifact: a trustworthy, continuously-updated map.

---

## Who It's For

| Persona | What They Get | Decision It Unblocks |
|---------|---------------|----------------------|
| **CIO / CTO / Board** | Portfolio-level risk exposure, Key-Person Risk metrics, tech debt quantified in dollars, compliance blast-radius analysis | "Where should I invest, rationalize, or divest next quarter?" |
| **M&A / Corporate Dev** | Target-company system inventory, duplication overlap with acquirer, integration-cost estimates grounded in real dependencies | "What am I actually buying, and what will it cost to integrate?" |
| **CISO / Security** | Blast-radius of any CVE traced through service edges to exposed business systems and data classes | "If this library is compromised, which customers and regulators do we notify?" |
| **Architect / Tech Lead** | Service dependency maps, blast-radius simulation before changes, API surface and deployment target inventory | "Can I safely deprecate this service, and who do I need to talk to?" |
| **Platform / DevOps Engineer** | Auto-updating architecture as code evolves, ownership attribution from git history, external dependency tracking | "Who owns this, where does it run, and what breaks if I touch it?" |
| **Engineering Manager** | Bus-factor heatmaps, owner concentration, onboarding-readiness scores per service | "Which teams are one resignation away from a crisis?" |
| **Developer / SRE** | Code-level internals with deep links back to Git, onboarding acceleration from months to hours | "How does a request actually flow through this system, end to end?" |
| **Compliance / Audit** | Continuously-evidenced compliance posture: CI/CD gates, auth checks, doc quality, data-class tagging | "Can I prove to the auditor that these controls exist — today, not last quarter?" |

---

## What KnowledgeForge Delivers

**Three altitudes. One source of truth.**

- **L1 — Ecosystem View**: Business capabilities, external integrations, vendor risks. For leadership and compliance teams.
- **L2 — Service View**: Microservices, containers, databases, message queues. For architects and tech leads planning changes.
- **L3 — Internals View**: Classes, functions, execution paths. For developers and SREs debugging or onboarding.

**How it works — the pipeline:**

```
Ingest  →  Parse  →  Model  →  Store  →  Serve
Webhook-driven  Tree-sitter AST  C4 ontology  Neo4j graph  3 views, zero manual input
Git repos       + LLM intent    Context/      Relationships  L1/L2/L3
Multi-language  Cross-file      Container/     as first-class  navigation
Zero config     dependencies     Component/Code  citizens
```

**Key capabilities:**

- Deterministic AST analysis via Tree-sitter — not heuristic scraping
- C4 ontology: domain, owner (from git history), status, tier, data_class, active_experts, compliance score
- External dependency classification: BUSINESS_SYSTEM vs TECHNICAL_INFRA
- Compliance scoring: 7-check rubric (CI/CD, security, docs, auth, monitoring)
- Doc quality scoring: 6-check ADRs and README depth rubric
- Inter-service communication pattern detection: HTTP, Queue, gRPC
- Bus factor / Key-Person Risk via betweenness centrality on the graph
- LLM-powered natural language queries across the architecture

---

## Business Outcomes

- Reduce **onboarding time** from months to hours with code-level architecture maps
- Quantify **true architectural debt** — coupling patterns and bottlenecks, not just line counts
- **M&A readiness**: expose duplicate billing, auth, and CRM stacks in post-acquisition portfolios
- **Security triage in minutes, not days**: trace CVE lineage through the graph to exact business systems exposed
- **Eliminate documentation debt**: the map is always current because it derives from code
- **Reduce change-failure rate** by simulating blast-radius before a deploy rather than discovering it in production
- **Protect institutional knowledge** by surfacing Key-Person Risk before the resignation email, not after
- **Shorten audit cycles** with machine-evidenced compliance signals that replace screenshot-based attestations
- **Unlock rationalization savings** by identifying redundant services, duplicate vendor integrations, and zombie repositories that still cost money

---

## Quantifying the Business Value

The value KnowledgeForge creates is not theoretical — it is directly tied to line items on the P&L and categories on the risk register. Below is how the capabilities translate into measurable outcomes.

| Value Lever | Mechanism | Typical Order-of-Magnitude Impact |
|-------------|-----------|-----------------------------------|
| **Engineering productivity** | Onboarding ramps collapse from 6–9 months to days; architects stop re-deriving the same diagrams | 10–20% recoverable capacity in a 500-engineer org |
| **Incident reduction** | Blast-radius analysis before merge; ownership and on-call surfaced automatically | 20–40% fewer change-induced incidents; lower MTTR via instant ownership lookup |
| **Security response** | CVE-to-service-to-data-class traceability in one graph query | Days-to-minutes reduction in exposure assessment; lower breach cost ($4.88M avg) |
| **M&A integration** | Pre-close system inventory; post-close duplication map | 10–30% reduction in integration cost; faster synergy realization |
| **Tech-debt rationalization** | Coupling/centrality metrics identify true bottlenecks; zombie services flagged | 5–15% infrastructure cost reduction; multi-year modernization prioritized by evidence |
| **Audit & compliance** | Continuous control evidence across the estate | Audit prep cycles shortened; reduced external audit fees; lower regulatory risk |
| **Talent risk** | Bus factor and expert-concentration surfaced as first-class metrics | Retention interventions before departures; succession planning grounded in data |

In aggregate, organizations of meaningful size typically leave **tens of millions of dollars per year** on the table because they cannot answer basic questions about their own software. KnowledgeForge is designed to make those answers a query away.

---

## Principles That Make the Value Real

The business value above is only achievable because of a set of engineering principles we hold non-negotiable.

**Deterministic over heuristic.** Core extraction uses Tree-sitter AST parsing, not regex or pattern-matching. LLMs augment the graph (naming, intent, summaries) but never replace the structural spine. This is why the output is auditable.

**Code is the source of truth.** Humans edit code, not diagrams. By deriving architecture from the repository, the map updates when reality updates. There is no drift, because there is no separate artifact to drift from.

**Three altitudes, one graph.** Context, Container, Component, and Code are not four disconnected products — they are four projections of the same underlying graph. A board member and a backend engineer can click through from one to the other without switching tools or losing context.

**Ownership is evidence, not opinion.** Owners are inferred from git history, not org charts, because org charts lie and commits don't. Bus factor and expert concentration are computed from the same signal.

**Compliance is continuous, not ceremonial.** Signals like CI/CD gates, auth presence, secret hygiene, and doc depth are extracted per service on every refresh, producing an always-current posture instead of a quarterly PDF.

**The graph is open.** The output is a standard Neo4j graph. Customers can query it, extend it, and integrate it with their existing tooling — no lock-in, no proprietary query language, no black box.

---

## The Bigger Picture — What We're Building Toward

KnowledgeForge is the first layer of a larger thesis: that **software organizations should be run on evidence, not folklore.** Today, the most consequential decisions in technology — what to build, what to retire, who to hire, what to acquire, what to defend — are made with whiteboards, spreadsheets, and the memory of whichever senior engineer happens to be in the meeting. That is not sustainable at the scale software now operates.

In the same way that accounting gave executives a reliable view of the financial estate, and CRM gave them a reliable view of the customer estate, KnowledgeForge is building the reliable view of the **software estate** — the substrate on which every other system now runs. The long-term outcome we are working toward is simple: **no strategic technology decision ever again made without a ground-truth map underneath it.**

That is the value we are adding to the world.

---

## Stack

| Layer | Technology |
|-------|------------|
| **Frontend** | React, TypeScript, SCSS, ReactFlow, Lucide React |
| **Backend** | FastAPI, Python 3.11, Pydantic V2 |
| **Graph Store** | Neo4j |
| **Metadata Store** | PostgreSQL |
| **Container** | Docker Compose |

## Quick Start (Docker)

```bash
make up
```

Services:
- **UI**: http://localhost:3000
- **API + docs**: http://localhost:8000/docs
- **Neo4j Browser**: http://localhost:7474 (`neo4j` / `password`)

Stop:
```bash
make down
```

## Local Development

### API

```bash
cd sources/Api
python3 -m venv venv && source venv/bin/activate
pip install -r requirements.txt
python app.py
```

### UI

```bash
cd sources/UI
npm install
npm run dev
```

## Extraction & C4 Context

System context extraction includes:
- `domain`, `owner` (from git history), `status`, `tier`, `data_class`, `active_experts`, `compliance`
- External dependencies: `values.yaml`, `README`, `.env`, `docker-compose`
- Actors: users and administrators

External dependencies are classified as `BUSINESS_SYSTEM` vs `TECHNICAL_INFRA` for C4 context/container separation.

## GitHub Scanning

Set `GITHUB_TOKEN` in `.env` for higher rate limits (5,000/hr) during org scans.

## Workspace Separation

- `sources/Api/app/services/c4/context/` — **our workspace** (Context level extraction)
- `sources/Api/app/services/c4/containers/` — owned by another developer (Container level)

## Testing

After any changes, run:

```bash
make quick-check    # Fast restart + tests (~1–2 min)
make full-check     # Complete rebuild + tests (~5–10 min)
```

For backend tests:
```bash
docker compose exec api python -m pytest tests/ -v
```

For frontend tests:
```bash
cd sources/UI && npm run test
```

## Contributing

The extraction pipeline is orchestrated by `ServiceExtractionPipeline` in `sources/Api/app/services/service_extraction/`. Key files:

- `service_enhancers.py` — 8-phase enhancement chain (compliance, docs, comms, auth, etc.)
- `context_manager.py` — Context extraction orchestrator
- `metadata_detector.py` — Compliance, doc quality, bus factor, on-call channel detection

Service status canonical values: `ACTIVE`, `MAINTENANCE`, `DEPRECATED`, `ARCHIVED`, `unknown` — not legacy strings like "Active-Dev".
