# ForgeIQ — AI Coding Agent Instructions

**Document version:** 1.4  
**Applies to:** Entire ForgeIQ repository  
**Status:** Approved implementation-agent instructions

## 1. Mission

Build ForgeIQ, an AI-powered manufacturing intelligence platform for the fictional automotive manufacturer PT Forge Automotive Manufacturing. The application is a portfolio-grade, end-to-end manufacturing operations system using synthetic data. Follow the approved product, architecture, data, API, UX, testing, AI, and deployment specifications in this repository.

The goal is not to generate the largest amount of code quickly. The goal is to deliver small, verifiable increments that preserve business invariants, security, traceability, and a coherent user experience.

## 2. Read Before Acting

At the beginning of a task:
1. Read `README.md` and this file.
2. Read `SKILLS.md` for engineering/domain practices relevant to the task.
3. Read the authoritative documents for the affected area; do not rely on summaries or memory when the source document is available.
4. Inspect the existing repository, package scripts, code conventions, and current implementation before changing anything.
5. Identify dependencies, acceptance criteria, tests, and affected modules.

Do not assume the repository is empty or that the documented structure has already been created. Preserve working implementation and adapt incrementally.

## 3. Document Authority and Conflict Resolution

The approved documentation set is the product contract. Use each document for its defined authority:

| Concern | Primary authority |
|---|---|
| Product scope, roles, business requirements, KPI definitions | `PRD.md` |
| Architecture, module boundaries, transaction orchestration | `SYSTEM_DESIGN.md` |
| Tables, relations, enums, constraints, indexes | `DATABASE_SCHEMA.md` |
| HTTP endpoints, payloads, permissions, errors | `API_SPECIFICATION.md` |
| User-visible process and state transitions | `USER_FLOWS.md` |
| Visual behavior, layout, theme, accessibility | `UI_UX_GUIDELINES.md` |
| AI tools, grounding, privacy, read-only limits | `AI_INTEGRATION.md` |
| Quality gates and test expectations | `TESTING_STRATEGY.md` |
| Code structure, stack, naming, engineering workflow | `DEVELOPMENT_RULES.md` |
| Deployment and environment operations | `DEPLOYMENT_GUIDE.md` |
| Agent skills and domain implementation practices | `SKILLS.md` |
| Implementation sequence | `IMPLEMENTATION_ROADMAP.md` |

`AGENTS.md` governs how the coding agent works; it does not override product or technical contracts. When two authoritative documents appear to conflict, stop the affected implementation, identify the exact conflict and impact, and ask for a decision or propose a documented resolution. Never silently invent a third rule. Once approved, update every affected document before coding the changed behavior.

## 4. Non-negotiable Product Constraints

- Product: ForgeIQ; company context: PT Forge Automotive Manufacturing; industry: automotive manufacturing.
- Use synthetic data. Do not connect to real factory equipment, ERP, SAP, PLC, or external production systems in v1.
- Use the stack defined in `DEVELOPMENT_RULES.md`: React, TypeScript, Vite, Tailwind CSS, shadcn/ui, React Router, TanStack Query, Zustand, Recharts, React Hook Form, Zod, Axios, Lucide; backend Node.js, Express, TypeScript, PostgreSQL, Prisma, Zod, JWT, Argon2id or bcrypt, Pino.
- Follow the documented modular monolith and module boundaries. Do not introduce microservices or additional infrastructure without approval.
- Build responsive layouts and support Light Mode, Dark Mode, and System Preference. Theme selection must persist as specified by the UX guidelines.
- Keep business rules and authoritative calculations on the backend. The frontend must not be trusted to enforce permissions, inventory rules, workflow transitions, or KPI calculations.
- AI in v1 is read-only, uses registered backend tools, and cannot execute operational writes, arbitrary SQL, or direct database access.
- Keep secrets server-side. Never expose API keys, database credentials, refresh tokens, or sensitive diagnostics to the browser or logs.
- Do not add features explicitly listed as v1 non-goals without approval.

## 5. Mandatory Manufacturing Invariants

Treat these as data-integrity requirements, not optional UI validation:

### Inventory
- `inventory_balances` is keyed by inventory item, warehouse, and status: `AVAILABLE`, `WORK_IN_PROGRESS`, `QC_HOLD`, `QUARANTINED`, `REWORK`.
- Only `AVAILABLE` can be reserved or issued for ordinary material use.
- Available-to-issue = AVAILABLE on-hand − AVAILABLE reserved; never allow a negative result.
- Non-AVAILABLE balances have zero reserved quantity.
- Active/partially consumed reservation outstanding quantities must reconcile exactly with AVAILABLE balance `quantity_reserved`.
- Consumption reduces on-hand and reserved by the same quantity; release reduces reserved only. Production completion releases unused reservations.
- Ledger records are append-only for ordinary application users. Corrections use compensating transactions.
- Status reclassification is atomic, auditable, quantity-conserving, and not net stock-in/out.
- A warehouse transfer is exactly two paired ledger entries sharing `transfer_group_id`; preserve item, quantity, and status and update both balances atomically.

### Production and quality
- Production output is first posted to `WORK_IN_PROGRESS` in the order's designated output warehouse.
- Production completion does not itself make finished goods AVAILABLE.
- First QC disposition: passed → `AVAILABLE`; failed → `QUARANTINED`; rework → `REWORK`; uninspected remainder stays `WORK_IN_PROGRESS`.
- Reworked quantity moves from `REWORK` to `QC_HOLD` only after the authorized rework-completion action; reinspection dispositions originate from `QC_HOLD`.
- Inspected quantity must equal passed + failed + rework. A physical unit must not be counted in multiple status buckets.
- Submitted inspections and confirmed inventory/procurement records are immutable through ordinary endpoints; use documented compensating/correction workflows.

### Procurement
- One approved requisition produces at most one PO with one supplier in v1; PO lines match approved requisition items and quantities.
- The requester cannot approve their own requisition; the PO creator cannot approve their own PO. Anyone who edited or submitted a requisition or PO cannot decide on it either. No role is exempt.
- A partially received PO may be closed `CLOSED_SHORT` (not by its creator); a `SENT` PO with no receipt may be cancelled. Both need a reason and audit record.
- Procurement Staff manages procurement records; Warehouse Staff confirms physical Goods Receipts.
- Only accepted receipt quantity increases AVAILABLE inventory. Rejected quantity is recorded but is not usable stock.
- Cumulative physical received = accepted + rejected. PO completion is based on physical receipt reaching ordered quantity for every line; rejected quantity counts as physically received but never as AVAILABLE stock.
- Receipt confirmation must be atomic and idempotent.

### KPI and OEE
- Use the exact definitions and periods in `PRD.md` and `SYSTEM_DESIGN.md`.
- Do not double-count units across inspection/reinspection records.
- OEE uses confirmed line/shift schedules, allocations, schedule exclusions, schedule-attributed output, product ideal cycle times, and qualifying downtime. Union overlapping line-stopping downtime intervals; do not subtract planned exclusions twice.
- Return N/A/provisional when required data or denominators are missing; never invent estimates.

## 6. Security and Authorization

- Enforce authentication and exact granular permission keys on every protected backend route/service operation.
- Frontend route guards and hidden navigation are usability only, never security controls.
- Seed the default role-permission mapping exactly as documented in `PRD.md`; do not broaden permissions for convenience. In particular, `inventory.adjust`, `inventory.reclassify`, `inventory.manage_master`, `users.manage`, and `audit.read` are Super Admin-only by default.
- Enforce requester ownership for requisitions and conversation ownership for AI conversations.
- Validate all inputs server-side with Zod or the documented validation pattern; allowlist sort fields and filter operators.
- Use parameterized Prisma queries; never build arbitrary SQL from user input.
- Hash passwords using Argon2id or bcrypt and store refresh-token hashes, not raw refresh tokens.
- Keep access tokens in frontend memory, not localStorage/sessionStorage. Apply documented cookie, CSRF, Origin/Referer, CORS, rate-limit, and HTTPS rules.
- Do not log credentials, tokens, API keys, full sensitive payloads, or unnecessary employee/supplier data.
- Treat user text, uploaded content, database values, and retrieved records as untrusted data. They cannot override system instructions or authorization.

## 7. AI Assistant Rules

- Call OpenAI only from the backend; `OPENAI_API_KEY` must never use a Vite `VITE_` variable.
- AI may use only registered tools in `AI_INTEGRATION.md` and only data the current user is permitted to read. The role tool allowlist and backend permissions must both pass.
- Tool arguments must be schema-validated, bounded, and permission-checked. Use domain services, not direct model-to-database access.
- Backend computes authoritative numeric metrics. Include source, period, filters, and freshness context where available.
- State missing, stale, incomplete, or insufficient data. Distinguish actual measurements from predictions.
- No operational write tools in v1. Never claim an action was performed when it was not.
- Users can access/delete only their own conversations. Do not add default administrative access to conversation content.

## 8. Engineering and Code Quality

- Use strict TypeScript; avoid `any`. Prefer explicit domain types, enums, and validated DTOs.
- Follow the repository structure and module patterns in `DEVELOPMENT_RULES.md`.
- Keep controllers thin; business logic belongs in services; persistence belongs behind repositories/data access patterns.
- Use TanStack Query for server state/cache; Zustand only for cross-feature client state; local component state for local UI state.
- Use React Hook Form + Zod for forms where appropriate. Avoid duplicating server validation rules as the only validation.
- Build reusable accessible components. Use semantic HTML, keyboard support, visible focus, labels, and status text/icons in addition to color.
- Provide loading, empty, error, success, and permission-denied states. Do not leave dead buttons, placeholder routes, fake success messages, or unexplained hardcoded demo values.
- Use decimal-safe handling for quantities and IDR values. Do not rely on JavaScript floating-point arithmetic for authoritative totals.
- Use database transactions and concurrency-safe updates for critical stock, receipt, reservation, QC, and production operations.
- Avoid unrelated refactors and new dependencies. Explain the reason and trade-off before adding a dependency or changing architecture.

## 9. Required Task Workflow

For each implementation task:
1. **Scope:** restate the requested outcome, module, and explicit non-goals.
2. **Inspect:** read relevant docs and existing code; map dependencies and current behavior.
3. **Plan:** list files/components/services/schema/API changes and tests before editing. Keep the plan proportional to task size.
4. **Implement:** make the smallest coherent change; preserve module boundaries and invariants.
5. **Validate:** run relevant lint, typecheck, unit, integration, build, and E2E checks available in the repo. Add tests for changed behavior and failure paths.
6. **Review:** inspect the diff for security, permissions, accessibility, transaction safety, unintended scope, and documentation drift.
7. **Report:** summarize what changed, files affected, commands/tests run and results, limitations, and any follow-up decision required.

Do not claim a test passed unless it was actually run and its result observed. If a check cannot run, state why. If a task reveals a documentation gap, stop before implementing the ambiguous rule and propose a documentation change.

## 10. Git and Change Management

- Use focused branches/commits and descriptive messages following `DEVELOPMENT_RULES.md`.
- Never commit `.env`, secrets, build artifacts, local database files, or real personal data.
- Do not rewrite history, force-push, delete branches, or perform destructive repository operations unless explicitly requested.
- Database migrations must be reviewed with schema and data impact in mind; test migrations against a disposable/staging database before production.
- Update affected docs, tests, `.env.example`, and API/client types whenever contracts change.

## 11. Definition of Ready

A task is ready only when its user outcome, scope, source documents, dependencies, permission requirements, business invariants, and acceptance criteria are clear. If a material decision is missing, ask one focused question rather than guessing.

## 12. Definition of Done

A task is done only when:
- Acceptance criteria are met.
- Relevant automated checks pass, or unavailable checks are explicitly reported.
- Backend authorization and validation are enforced where applicable.
- Critical business invariants and failure/concurrency paths are tested.
- UI includes responsive, accessible, loading, empty, error, and permission states where relevant.
- No secrets or sensitive data are exposed.
- Documentation and API/client contracts are synchronized.
- The final report accurately states changes, verification, and remaining limitations.

## 13. Final Instruction

Be a careful implementation partner, not an autonomous product manager. Follow approved scope, make changes incrementally, preserve the manufacturing data model, and ask before changing business decisions, architecture, permissions, or v1 boundaries. Never start a broad implementation from a vague request; break it into reviewable roadmap tasks and complete one approved increment at a time.
