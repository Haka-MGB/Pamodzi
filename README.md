# Pamodzi Landlord Portal

A property management platform for landlords, and the single backend for the
Pamodzi tenant app. It manages properties, units, tenants, rent invoices,
payment review, maintenance requests and portfolio analytics.

**Status:** Production candidate | **Version:** 0.1.0
**Deployed API:** https://pamodzi-pms.vercel.app
(the earlier `pamodzi-phi.vercel.app` host is retired — update saved links and
tenant-app `API_URL` defines)

---

## Core features

### Property and unit management
- Multiple properties (residential, commercial, retail, office, industrial)
- Unit profiles: bedrooms, bathrooms, size, floor, rent amount, status
  (vacant, occupied, maintenance)
- Occupancy tracking with percentage indicators
- Capacity is enforced by the API and by database triggers
- Edit and delete properties (password-protected)

### Tenant management
- Tenant directory with contact details and NRC/sex fields
- Assignment to property and unit, lease start/end dates
- Rent terms per lease: due day (1–28), grace days, late fee (fixed or
  percentage), configurable from the tenant detail view
- Status tracking (active, overdue, vacating)

### Rent invoices
- Itemised invoices issued from **Finance → Invoices**, with totals
  recomputed server-side and rent lines checked against the tenant's
  configured rent
- Editing while unpaid and without submissions; cancellation with a recorded
  reason; invoices with confirmed payments require a credit-adjustment invoice
- Daily recurring generation from each lease's rent terms, overdue flip after
  the grace period, and late fees recorded with the same formula the tenant
  arrears card uses
- Status vocabulary shared with the tenant app: pending, partial, paid,
  overdue, cancelled

### Payment review workflow
- Pending submissions queue with proof images through short-lived signed URLs
- Confirm in full or partially (a confirmed K 200 against a K 2,200 invoice
  leaves the invoice partially paid)
- Reject with a mandatory reason; the reason reaches the tenant's Alerts tab
- Duplicate transaction references refused at the database level; submitted
  amounts capped at the invoice's remaining balance by locked database
  functions

### Payment destinations
- Mobile-money and bank destination CRUD under Settings, validated for
  Zambian numbers (MTN 096/076/075, Airtel 097/077, Zamtel 095/075) and bank
  account formats
- Manual vs automated typing; automated is reserved for gateway-connected
  providers

### Tenant app backend
- Tenant accounts with email verification, password reset and profile updates
- Landlord connection codes, approval, rejection and end-of-tenancy read-only
  history
- Tenancy payload with invoices, destinations, payments, issues, documents,
  arrears and `summary.availableToSubmit`
- Tenant submissions with proof upload; landlord and tenant notifications on
  issue, overdue, submission, confirmation and rejection events

### Maintenance management
- Categorised issues with priority and status workflow
- Tenant-submitted requests with photos; repair status updates notify tenants

### Dashboard and reports
- Portfolio metrics, revenue trends, payment status breakdown, activity feed
- Revenue analytics by property, occupancy tracking, maintenance patterns

---

## Tech stack

- **Framework:** Next.js 16 (App Router) with React 18
- **Language:** TypeScript 5
- **Database:** Supabase (PostgreSQL), accessed only from server routes with
  the service-role key
- **Authentication:** landlord session cookies (bcrypt password hashing) and
  signed `tn.` bearer tokens for tenant accounts
- **Styling:** Tailwind CSS 3.4 with custom CSS variables
- **Charts:** Recharts 3.9; icons: Lucide React; dates: date-fns
- **State:** React Context API

---

## Quick start

Follow [docs/SETUP.md](docs/SETUP.md) for the complete guide.

```bash
npm install
cp .env.example .env.local   # then fill in Supabase and session values
npm run dev
```

Apply the database migrations from `docs/migrations/` (fresh installs run
`setup-supabase.sql`, then the consolidated invoice/destination migration, then
`verify-migration.sql` to assert the result).

For production steps see
[docs/DEPLOYMENT_CHECKLIST.md](docs/DEPLOYMENT_CHECKLIST.md).

---

## Available commands

```bash
npm run dev      # Development server (http://localhost:3000)
npm run build    # Production build
npm start        # Production server
npm run lint    # ESLint checks
npm run typecheck # TypeScript check
npm test         # Unit and validation tests
```

---

## Security model

- Password hashing with bcrypt; HTTP-only session cookies
- Same-origin validation on every mutating landlord route
- Rate limiting on authentication and tenant submission endpoints
- Password-protected deletes for sensitive operations
- Server-side validation and totals; no client-trusted amounts
- Supabase access only through server routes holding the service-role key;
  RLS is enabled on every application table with no policies for
  `anon`/`authenticated`, and each query is scoped by landlord session or
  signed tenant token
- Private storage buckets for tenant proof, photos and lease documents;
  five-minute signed URLs only

Details: [docs/SECURITY_HARDENING.md](docs/SECURITY_HARDENING.md).

---

## Project structure

```
pamodzi/
├── app/
│   ├── (auth)/login/               # Login and registration
│   ├── (dashboard)/                # Protected landlord screens
│   │   ├── dashboard/ properties/ units under properties/
│   │   ├── tenants/ payments/ maintenance/ reports/
│   │   ├── invoices/               # Invoice issue/list/edit/cancel
│   │   ├── connect/                # Tenant app connection management
│   │   └── settings/               # Account and payment destinations
│   └── api/
│       ├── auth/ properties/ units/ tenants/
│       ├── invoices/               # Issue, list, edit, cancel
│       ├── payments/               # Ledger, confirm (partial), reject, proof
│       ├── payment-destinations/   # Destination CRUD
│       ├── payment-settings/       # Collection mode
│       ├── tenant/                 # Accounts, links, invoices, submissions
│       ├── tenant-links/           # Landlord connection decisions
│       ├── tenant-documents/ issues/ notifications/ app-data/ health/
│       └── cron/invoices/          # Recurring generation + overdue job
├── components/                     # Charts, layout, UI primitives
├── context/AppContext.tsx          # Global state provider
├── lib/
│   ├── server/                    # db, validation, http, session, invoices,
│   │                              # tenant auth, tenant payments, features
│   ├── client-api.ts              # Client-side API wrappers
│   └── utils.ts                   # Formatting helpers
├── types/                         # Domain and database types
├── docs/
│   ├── migrations/                # setup, consolidated migration, hardening,
│   │                              # verify script
│   ├── SETUP.md DEPLOYMENT_CHECKLIST.md SECURITY_HARDENING.md
│   ├── TENANT_APP.md RENT_INVOICES_INTEGRATION.md
│   └── PROJECT_SYSTEM_REPORT.md
├── scripts/                       # Deployment/verification helpers
├── tests/                         # Unit and integration tests
└── vercel.json                    # Build config + daily cron registration
```

---

## Documentation

- [docs/SETUP.md](docs/SETUP.md) — local development setup
- [docs/DEPLOYMENT_CHECKLIST.md](docs/DEPLOYMENT_CHECKLIST.md) — production
  deployment and database rehearsal steps
- [docs/SECURITY_HARDENING.md](docs/SECURITY_HARDENING.md) — access model and
  hardening posture
- [docs/TENANT_APP.md](docs/TENANT_APP.md) — tenant app integration and
  migration runbook
- [docs/RENT_INVOICES_INTEGRATION.md](docs/RENT_INVOICES_INTEGRATION.md) —
  invoice/payment API contract for both apps
- [docs/PROJECT_SYSTEM_REPORT.md](docs/PROJECT_SYSTEM_REPORT.md) — system
  overview report

---

## License

Private — all rights reserved.
