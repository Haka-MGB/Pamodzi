# Tenant app support

Backend and landlord screen for https://github.com/Haka-MGB/Pamodzi-Tenant.

## To switch it on
1. Back up the database, then run `scripts/tenant-app-tables.sql` in the Supabase
   SQL Editor. It only adds new tables and one function.
2. Deploy this branch. No new environment variables are needed.
3. Build the tenant app with the deployed https address.

## How connecting works
The landlord shares one code (Tenant app page). A tenant creates an account and
enters it. The landlord approves and picks the tenant record, or rejects.
"End connection" leaves the tenant read-only access to earlier records.

## Testing
`tests/integration/tenant-flow.mjs` runs 23 end-to-end checks. It creates test
accounts, so point it only at a disposable database.

## Not included
Forgot password and email verification, notifications, proof uploads, rejecting
payments, late fees. Deleting a tenant or property still erases payment history.
