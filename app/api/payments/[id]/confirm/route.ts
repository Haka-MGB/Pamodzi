import type { NextRequest } from 'next/server'
import { confirmPayment } from '@/lib/server/db'
import { fail, ok, requireSameOrigin, requireUserId } from '@/lib/server/http'
import { db } from '@/lib/server/tenant'
import { notifyTenant } from '@/lib/server/tenant-features'

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!requireSameOrigin(request)) return fail('Invalid request origin.', 403)
  const userId = await requireUserId()
  if (!userId) return fail('Authentication required.', 401)

  const id = (await params).id
  const s = await db()
  const { data: before } = await s.from('payments').select('id, tenant_id, tenant, amount, period').eq('id', id).eq('owner_id', userId).maybeSingle()
  if (!before) return fail('Payment not found.', 404)
  const payment = await confirmPayment(userId, id)
  if (!payment) return fail('Payment not found.', 404)
  const { data: links } = await s.from('tenant_links').select('id, account_id')
    .eq('owner_id', userId).eq('tenant_id', before.tenant_id).eq('status', 'approved')
  for (const link of links ?? []) {
    try {
      await notifyTenant(link.account_id, link.id, 'payment', 'Payment confirmed', `${before.period} payment of K${Number(before.amount).toFixed(2)} has been confirmed.`)
    } catch (error) { console.error('Tenant notification failed', error) }
  }
  return ok(payment)
}
