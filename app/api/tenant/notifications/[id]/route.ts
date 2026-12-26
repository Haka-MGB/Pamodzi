import type { NextRequest } from 'next/server'
import { fail, ok } from '@/lib/server/http'
import { db, requireAccount } from '@/lib/server/tenant'

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const account = await requireAccount(request)
  if (!account) return fail('Please sign in again.', 401)
  const s = await db()
  const { data, error } = await s.from('tenant_notifications').update({ read_at: new Date().toISOString() })
    .eq('id', (await params).id).eq('account_id', account.id).is('read_at', null).select('id')
  if (error) return fail('Unable to update notification.', 500)
  return data?.length ? ok({ success: true }) : fail('Notification not found.', 404)
}
