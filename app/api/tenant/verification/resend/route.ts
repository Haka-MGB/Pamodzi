import type { NextRequest } from 'next/server'
import { fail, ok, readJson } from '@/lib/server/http'
import { allow, db, requireAccount } from '@/lib/server/tenant'
import { createTenantActionToken, sendTenantActionEmail } from '@/lib/server/tenant-features'
import { cleanEmail, isEmail } from '@/lib/server/validation'

export async function POST(request: NextRequest) {
  const account = await requireAccount(request)
  if (account) {
    if (!account.pending_email) return fail('There is no pending email change to verify.', 409)
    if (!(await allow(`verify-email:${account.id}`, 3, 3600))) return fail('Too many verification emails. Try again later.', 429)
    try {
      const token = await createTenantActionToken(account.id, 'verify_email', 3600, account.pending_email)
      await sendTenantActionEmail({ email: account.pending_email, name: account.name, purpose: 'verify_email', token })
    } catch {
      return fail('Unable to send the verification email. Try again later.', 503)
    }
    return ok({ success: true })
  }

  const body = await readJson<Record<string, unknown>>(request)
  const email = cleanEmail(body?.email)
  if (!isEmail(email)) return fail('Enter a valid email address.')
  const s = await db()
  const { data: unverified } = await s.from('tenant_accounts')
    .select('id, name, email, pending_email')
    .or(`email.eq.${email},pending_email.eq.${email}`)
    .is('email_verified_at', null)
    .maybeSingle()
  if (!unverified) return ok({ success: true })
  if (!(await allow(`verify-email:${unverified.id}`, 3, 3600))) return fail('Too many verification emails. Try again later.', 429)
  const targetEmail = unverified.pending_email || unverified.email
  try {
    const token = await createTenantActionToken(unverified.id, 'verify_email', 3600, targetEmail)
    await sendTenantActionEmail({ email: targetEmail, name: unverified.name, purpose: 'verify_email', token })
  } catch {
    return fail('Unable to send the verification email. Try again later.', 503)
  }
  return ok({ success: true })
}
