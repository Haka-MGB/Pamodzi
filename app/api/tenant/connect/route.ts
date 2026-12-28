import crypto from 'crypto'
import type { NextRequest } from 'next/server'
import { fail, ok, readJson } from '@/lib/server/http'
import { rateLimit } from '@/lib/server/rate-limit'
import { cleanTenantText, requireTenantAccount, tenantDb } from '@/lib/server/tenant-auth'

export async function POST(request: NextRequest) {
  const account = await requireTenantAccount(request)
  if (!account) return fail('Please sign in again.', 401)
  if (!rateLimit(`tenant-connect:${account.id}`, 5, 60_000)) return fail('Too many attempts. Try again shortly.', 429)
  const code = cleanTenantText((await readJson<{ code?: unknown }>(request))?.code, 20).toUpperCase().replace(/[^A-Z0-9]/g, '')
  if (!code) return fail('Enter your landlord connection code.')
  const db = await tenantDb()
  const { data: landlord } = await db.from('landlord_codes').select('owner_id').eq('code', code).maybeSingle()
  if (!landlord) return fail('That code is not valid. Ask your landlord for the current one.', 404)
  const { error } = await db.from('tenant_links').insert({
    id: `tl_${crypto.randomUUID()}`, account_id: account.id, owner_id: landlord.owner_id, status: 'pending',
  })
  if (error) return error.code === '23505'
    ? fail('You already have a request waiting for this landlord.', 409)
    : fail('Unable to send the request.', 500)
  return ok({ success: true }, { status: 201 })
}
