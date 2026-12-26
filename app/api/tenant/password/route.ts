import type { NextRequest } from 'next/server'
import { fail, ok, readJson } from '@/lib/server/http'
import { hashPassword, verifyPassword } from '@/lib/server/password'
import { db, createTenantToken, requireAccount } from '@/lib/server/tenant'

export async function PATCH(request: NextRequest) {
  const account = await requireAccount(request)
  if (!account) return fail('Please sign in again.', 401)
  const body = await readJson<Record<string, unknown>>(request)
  const current = typeof body?.currentPassword === 'string' ? body.currentPassword : ''
  const next = typeof body?.newPassword === 'string' ? body.newPassword : ''
  if (next.length < 8 || next.length > 128) return fail('New password must be 8 to 128 characters.')
  if (!(await verifyPassword(current, account.password_hash))) return fail('Current password is incorrect.', 401)
  const password_hash = await hashPassword(next)
  const s = await db()
  const { error } = await s.from('tenant_accounts').update({ password_hash, updated_at: new Date().toISOString() }).eq('id', account.id)
  if (error) return fail('Unable to change password.', 500)
  return ok({ success: true, token: createTenantToken(account.id, password_hash) })
}
