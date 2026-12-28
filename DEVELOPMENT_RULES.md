# ForgeIQ — Development Rules

**Version:** 1.2  
**Status:** Approved implementation rules


## 1. Purpose
This document defines implementation conventions for ForgeIQ. Product and business requirements in `PRD.md`, `SYSTEM_DESIGN.md`, `DATABASE_SCHEMA.md`, and `API_SPECIFICATION.md` are the source of truth. Do not invent or silently change business rules.

## 2. Technology Stack
### Frontend
React, TypeScript, Vite, Tailwind CSS, shadcn/ui, React Router, TanStack Query, Zustand, Recharts, React Hook Form, Zod, Axios, Lucide.

### Backend
Node.js, Express, TypeScript, PostgreSQL, Prisma, Zod, JWT, Argon2id or bcrypt, Pino.

### Testing
Vitest, React Testing Library, Supertest, Playwright, PostgreSQL test database, ESLint, TypeScript checks.

## 3. Repository Structure
```text
forgeiq/
├── README.md
├── AGENTS.md
├── PRD.md
├── SYSTEM_DESIGN.md
├── DATABASE_SCHEMA.md
├── API_SPECIFICATION.md
├── DEVELOPMENT_RULES.md
├── UI_UX_GUIDELINES.md
├── USER_FLOWS.md
├── AI_INTEGRATION.md
├── TESTING_STRATEGY.md
├── DEPLOYMENT_GUIDE.md
├── SKILLS.md
├── IMPLEMENTATION_ROADMAP.md
├── frontend/
│   ├── public/
│   └── src/
│       ├── assets/
│       ├── components/{ui,layout,data-display,feedback}/
│       ├── features/{auth,dashboard,production,inventory,quality,maintenance,procurement,employees,reports,ai-assistant}/
│       ├── hooks/
│       ├── lib/
│       ├── routes/
│       ├── services/
│       ├── stores/
│       ├── types/
│       ├── utils/
│       ├── App.tsx
│       └── main.tsx
│   ├── .env.example
│   └── package.json
├── backend/
│   ├── prisma/{schema.prisma,migrations/,seed.ts}
│   ├── src/
│   │   ├── config/
│   │   ├── modules/{auth,users,dashboard,production,inventory,quality,maintenance,procurement,employees,reports,ai,notifications,audit}/
│   │   ├── middleware/
│   │   ├── shared/{errors,types,utils,constants}/
│   │   ├── app.ts
│   │   └── server.ts
│   ├── tests/
│   ├── .env.example
│   └── package.json
```

The 14 Markdown documentation files are kept directly at the repository root. Do not create a second documentation copy under `docs/`; the root `README.md` is both the project README and the documentation index.

Feature module pattern:
```text
features/production/
├── components/
├── pages/
├── hooks/
├── services/
├── schemas/
├── types/
└── utils/
```

Backend module pattern: `routes`, `controller`, `service`, `repository`, `schema`, `types`, and tests as appropriate.

## 4. Responsibility Boundaries
### Frontend
- Components present UI; keep business rules out of presentation components.
- API calls go through feature service modules.
- TanStack Query owns server state and cache invalidation.
- Zustand is for cross-feature client state only.
- React Hook Form manages form state; Zod validates input.
- URL state is used for shareable filters and pagination where appropriate.
- Every async view supports loading, error, empty, and success states.

### Backend
- Routes declare endpoint and middleware.
- Controllers handle HTTP input/output and delegate.
- Services own business rules and transaction orchestration.
- Repositories encapsulate Prisma queries.
- Zod schemas validate request boundaries.
- Middleware handles authentication, authorization, rate limits, and centralized errors.
- Do not put business rules in route handlers or React components.

## 5. Naming and TypeScript
- Components and types: `PascalCase`.
- Functions, variables, hooks: `camelCase`; hooks start with `use`.
- Constants: `UPPER_SNAKE_CASE`.
- Database names: `snake_case`.
- Use explicit types for API contracts and domain status unions/enums.
- Avoid `any`; use `unknown` for untrusted external data and validate it.
- Avoid unsafe type assertions unless documented.
- Keep shared types in a deliberate shared contract location; do not duplicate divergent API types.

## 6. API and Data Rules
- Use `/api/v1`.
- Follow `API_SPECIFICATION.md` response and error envelopes.
- Use server-side pagination, filtering, and allowlisted sorting.
- Never trust client-supplied stock balances, totals, KPI results, roles, or permissions.
- Use decimal-safe handling for quantity and money.
- Critical operations use Prisma transactions.
- Add idempotency protection for retryable stock operations and Goods Receipt confirmation.
- Inventory ledger is append-only; corrections use compensating entries. Reservation lifecycle changes are non-physical allocation changes recorded in reservation rows and audit logs, not physical stock movement types.
- Do not allow negative stock or over-reservation.
- Inventory balance identity includes item, warehouse, and status (`AVAILABLE`, `WORK_IN_PROGRESS`, `QC_HOLD`, `QUARANTINED`, `REWORK`).
- Only `AVAILABLE` stock can be reserved or issued.
- Status reclassification is ledgered, atomic, idempotent, and quantity-conserving; it is not a net stock-in/out. Generic reclassification is Super Admin-only by default; QC and production use their own narrowly authorized domain workflows.
- Production output starts in `WORK_IN_PROGRESS`; QC disposition controls transition to AVAILABLE/QUARANTINED/REWORK. Confirmed production-line shift schedules provide the planned-time basis for OEE.
- QC release controls available finished goods; rework must be reinspected.

## 7. Security
- Keep secrets in environment variables.
- Never commit `.env` or credentials.
- Hash passwords with Argon2id or bcrypt.
- Store refresh tokens as hashes and revoke them on logout/session invalidation.
- Enforce permissions in backend services/routes.
- Scope AI conversations to their owner.
- Avoid logging tokens, passwords, API keys, or unnecessary personal data.
- Validate all external and user-provided input.

## 8. AI Coding Assistant Rules
When using an AI coding assistant:
1. Read relevant documentation before proposing changes.
2. Identify the requested feature, dependencies, affected modules, and acceptance criteria.
3. Present a short implementation plan before broad changes.
4. Ask before changing architecture, schema contracts, status rules, permissions, or business workflows.
5. Implement only the requested scope; avoid unrelated refactors.
6. Do not replace real persistence with hardcoded mock data unless the task explicitly asks for a prototype.
7. Do not invent endpoints or fields.
8. Run relevant tests and report what was and was not verified.
9. Summarize changed files, migrations, dependencies, tests, and limitations.

## 9. Git Workflow
Branches:
- `main`: production-ready.
- `develop`: integration.
- `feature/*`: features.
- `fix/*`: bug fixes.
- `docs/*`: documentation.

After each roadmap phase is merged into `develop` and its checks pass, release `develop` to `main` through a pull request, so `main` always shows the latest completed phase. Do not delete `develop`.

Conventional commit prefixes: `feat`, `fix`, `docs`, `refactor`, `test`, `chore`, `style`. Changes to `main` require review and passing checks.

## 10. Testing Rules
- Unit tests for business services and utility functions.
- Component tests for interactive UI and states.
- Integration tests for API/database behavior.
- E2E tests for critical user workflows.
- Critical business logic coverage target: at least 70%, with explicit tests for boundary and failure cases.
- See `TESTING_STRATEGY.md`.

## 11. Performance
Use lazy-loaded routes, server pagination, debounced search, appropriate query caching, optimized aggregate queries, database indexes, connection pooling, and chart/table rendering strategies. Measure before adding complex infrastructure.

## 12. Required Workflow
Review docs → define task and acceptance criteria → inspect dependencies → design data/API changes → implement backend rules → implement frontend → integrate → test → review security and data integrity → update docs → merge/deploy.

## 13. Definition of Done
Feature is complete only when implementation, validation, authorization, persistence, user feedback states, tests, and documentation are complete. Critical workflows must be transaction-safe and observable.
