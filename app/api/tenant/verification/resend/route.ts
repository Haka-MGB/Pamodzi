import type { NextRequest } from 'next/server'
import { fail, ok } from '@/lib/server/http'
import { allow } from '@/lib/server/tenant'
import { requireAccount } from '@/lib/server/tenant'
import { createTenantActionToken, sendTenantActionEmail } from '@/lib/server/tenant-features'

export async function POST(request: NextRequest) {
  const account = await requireAccount(request)
  if (!account) return fail('Please sign in again.', 401)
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
