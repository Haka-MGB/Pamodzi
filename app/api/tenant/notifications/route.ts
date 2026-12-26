import type { NextRequest } from 'next/server'
import { fail, ok } from '@/lib/server/http'
import { db, requireAccount } from '@/lib/server/tenant'

export async function GET(request: NextRequest) {
  const account = await requireAccount(request)
  if (!account) return fail('Please sign in again.', 401)
  const s = await db()
  const { data, error } = await s.from('tenant_notifications')
    .select('id, link_id, type, title, message, read_at, created_at')
    .eq('account_id', account.id).order('created_at', { ascending: false }).limit(100)
  if (error) return fail('Unable to load notifications.', 500)
  return ok({ notifications: data ?? [] })
}
