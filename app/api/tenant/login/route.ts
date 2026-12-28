import type { NextRequest } from 'next/server'
import { fail, ok, readJson } from '@/lib/server/http'
import { rateLimit } from '@/lib/server/rate-limit'
import { verifyPassword } from '@/lib/server/password'
import { parseLoginInput } from '@/lib/server/validation'
import { createTenantToken, tenantDb } from '@/lib/server/tenant-auth'

export async function POST(request: NextRequest) {
  const input = parseLoginInput(await readJson(request))
  if (!input) return fail('Enter a valid email and password.')
  const ip = request.headers.get('x-real-ip') || 'unknown-client'
  if (!rateLimit(`tenant-login:${ip}`, 8, 60_000)) return fail('Too many attempts. Try again shortly.', 429)
  const db = await tenantDb()
  const { data: account } = await db.from('tenant_accounts')
    .select('id,password_hash').eq('email', input.email).maybeSingle()
  if (!account || !(await verifyPassword(input.password, account.password_hash))) {
    return fail('Invalid email or password.', 401)
  }
  return ok({ token: createTenantToken(account.id, account.password_hash) })
}
