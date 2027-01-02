import type { NextRequest } from 'next/server'
import { fail, ok, readJson } from '@/lib/server/http'
import { verifyPassword } from '@/lib/server/password'
import { allow, clientIp, createTenantToken, db } from '@/lib/server/tenant'
import { cleanEmail, isEmail } from '@/lib/server/validation'
import { createTenantActionToken, sendTenantActionEmail } from '@/lib/server/tenant-features'
import { emailVerificationRequired } from '@/lib/server/tenant-verification'

export async function POST(request: NextRequest) {
  const body = await readJson<Record<string, unknown>>(request)
  const email = cleanEmail(body?.email)
  const password = typeof body?.password === 'string' ? body.password : ''
  if (!isEmail(email) || !password) return fail('Enter a valid email and password.')
  if (!(await allow(`login-ip:${clientIp(request)}`, 30)) || !(await allow(`login:${email}`, 5))) return fail('Too many attempts. Try again shortly.', 429)
  const s = await db()
  const { data: a } = await s.from('tenant_accounts').select('id, name, email, password_hash, email_verified_at').eq('email', email).maybeSingle()
  if (!a || !(await verifyPassword(password, a.password_hash))) return fail('Invalid email or password.', 401)
  if (!a.email_verified_at && !emailVerificationRequired()) {
    // The password is already checked. Mark the account so the rest of the API accepts it.
    const { error } = await s.from('tenant_accounts').update({ email_verified_at: new Date().toISOString() }).eq('id', a.id)
    if (error) return fail('Unable to sign in. Try again.', 500)
  } else if (!a.email_verified_at) {
    try {
      const token = await createTenantActionToken(a.id, 'verify_email', 3600, a.email)
      await sendTenantActionEmail({ email: a.email, name: a.name, purpose: 'verify_email', token })
    } catch {
      return fail('Verify your email before signing in. Verification email delivery is temporarily unavailable.', 503)
    }
    return fail('Please verify your email. We have sent you a new verification link.', 403)
  }
  return ok({ token: createTenantToken(a.id, a.password_hash) })
}
