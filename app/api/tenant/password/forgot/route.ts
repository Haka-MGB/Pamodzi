import type { NextRequest } from 'next/server'
import { fail, ok, readJson } from '@/lib/server/http'
import { allow, clientIp, db } from '@/lib/server/tenant'
import { cleanEmail, isEmail } from '@/lib/server/validation'
import { createTenantActionToken, sendTenantActionEmail } from '@/lib/server/tenant-features'

export async function POST(request: NextRequest) {
  if (!(await allow(`password-reset:${clientIp(request)}`, 5, 300))) return fail('Too many requests. Try again later.', 429)
  const body = await readJson<Record<string, unknown>>(request)
  const email = cleanEmail(body?.email)
  if (!isEmail(email)) return fail('Enter a valid email address.')
  const s = await db()
  const { data: account } = await s.from('tenant_accounts').select('id, name, email').eq('email', email).maybeSingle()
  if (account) {
    try {
      const token = await createTenantActionToken(account.id, 'reset_password', 3600)
      await sendTenantActionEmail({ email: account.email, name: account.name, purpose: 'reset_password', token, baseUrl: request.nextUrl.origin })
    } catch {
      return fail('Password reset email is temporarily unavailable. Try again later.', 503)
    }
  }
  return ok({ success: true, message: 'If an account exists for that email, a reset link has been sent.' })
}
