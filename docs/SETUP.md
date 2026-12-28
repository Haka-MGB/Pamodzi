# Local Development Setup
Complete guide for setting up Pamodzi locally for development.

The deployed landlord API lives at `https://pamodzi-pms.vercel.app`
(previous `pamodzi-phi.vercel.app` host is retired — update any saved links
and tenant-app `API_URL` defines).

---

## Prerequisites
- Node.js 20.9+ ([download](https://nodejs.org))
- Supabase account ([sign up free](https://supabase.com))
- Git
- Text editor (VS Code recommended)

---

## Step 1: Install Dependencies
```bash
npm install
```

---

## Step 2: Environment Variables

Create `.env.local` from the example:

```bash
cp .env.example .env.local
```

Generate a session secret:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Fill these values:

```env
# Session management (required in production, >=32 chars)
PAMODZI_SESSION_SECRET=<generated-secret>

# Supabase credentials (Settings -> API in the Supabase dashboard)
NEXT_PUBLIC_SUPABASE_URL=https://your-project.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=<anon-key>
SUPABASE_SERVICE_ROLE_KEY=<service-role-key>

# Tenant email verification / password reset (Resend)
PAMODZI_APP_URL=https://pamodzi-pms.vercel.app
RESEND_API_KEY=<resend-key>
PAMODZI_EMAIL_FROM="Pamodzi <no-reply@your-verified-domain.example>"

# Recurring invoice job (local testing only; set a real value on the host)
CRON_SECRET=<long-random-secret>

# Disposable test deployments only — never enable in production
PAMODZI_AUTO_VERIFY_ACCOUNTS=false
```

The service-role key is server-only: it never reaches the browser and is not
committed. See `docs/SECURITY_HARDENING.md` for the access model.

---

## Step 3: Supabase Setup

### 3.1 Create a Supabase project
1. Go to [supabase.com/dashboard](https://supabase.com/dashboard)
2. Click **New Project**, set a strong password, pick the closest region.

### 3.2 Apply the migrations
Apply these files in order in the Supabase **SQL Editor** (or via your own
psql session against a disposable project):

1. `docs/migrations/setup-supabase.sql` — core landlord schema
   (users, properties, units, tenants, payments, issues, notifications,
   activity, revenue data).
2. `docs/migrations/202612280001_rent_invoices_and_payment_destinations.sql`
   — tenant accounts and connections, rent invoices and items, payment
   destinations, private storage buckets, invoice payment functions, RLS.
3. Optional hardening for existing databases:
   `docs/migrations/202612280002_business_integrity_hardening.sql` and
   `docs/migrations/202612280003_access_hardening.sql`.

Then confirm the install with `docs/migrations/verify-migration.sql`; it fails
loudly (`VERIFY_FAILED`) when anything expected is missing.

There are no `anon`/`authenticated` RLS policies to create: application tables
are service-role only, and every server route scopes queries by the signed-in
landlord or the signed tenant token.

---

## Step 4: Start the Development Server
```bash
npm run dev
```
Open [http://localhost:3000](http://localhost:3000).

---

## Step 5: Create Your First Account
1. Click **"Create one"** on the login page and complete registration.
2. Add a property and units, then tenants, from the sidebar.
3. Set rent terms (due day, grace period, late fee) on the tenant detail view.
4. Configure payment destinations under **Settings**.
5. Share the connection code from the **Tenant app** screen with a tenant.

---

## Available Commands
```bash
npm run dev        # Start development server (port 3000)
npm run build      # Build for production
npm start          # Start production server
npm run lint       # Run ESLint
npm run typecheck  # Check TypeScript types
npm test           # Unit and validation tests
```

---

## Database Reset
For a disposable local project, truncate the tenant-side tables first (they
reference landlord records):

```sql
TRUNCATE public.tenant_notifications, public.tenant_documents,
         public.tenant_account_tokens, public.tenant_links,
         public.tenant_payment_txns, public.tenant_rate_limits,
         public.landlord_codes, public.landlord_payment_destinations,
         public.landlord_payment_settings,
         public.rent_invoice_items, public.rent_invoices CASCADE;
TRUNCATE public.payments, public.issues, public.units, public.tenants,
         public.properties, public.notifications, public.activity,
         public.revenue_data, public.users CASCADE;
```

The migrations are idempotent, so re-applying
`docs/migrations/202612280001_rent_invoices_and_payment_destinations.sql`
afterwards is safe.

---

## Troubleshooting Local Setup

### "Supabase environment variables are missing"
Confirm `.env.local` exists with `NEXT_PUBLIC_SUPABASE_URL`,
`NEXT_PUBLIC_SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY`, then restart
the dev server.

### "Cannot INSERT into users table"
Registration runs server-side with the service-role key. Check that the
migration ran cleanly (`docs/migrations/verify-migration.sql`) and that the
service-role key matches the same Supabase project as the URL.

### Port 3000 already in use
Start Next on another port: `npm run dev -- -p 3001`.

### Tenant cannot sign in after registering locally
Local projects usually have no email delivery. Either configure Resend with a
verified sender, or set `PAMODZI_AUTO_VERIFY_ACCOUNTS=true` for that disposable
environment only.
