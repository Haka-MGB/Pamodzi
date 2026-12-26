import type { NextRequest } from 'next/server'
import { fail, ok, readJson, requireSameOrigin, requireUserId } from '@/lib/server/http'
import { db } from '@/lib/server/tenant'
import { cleanText } from '@/lib/server/validation'
import { notifyTenant } from '@/lib/server/tenant-features'

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!requireSameOrigin(request)) return fail('Invalid request origin.', 403)
  const ownerId = await requireUserId()
  if (!ownerId) return fail('Authentication required.', 401)
  const body = await readJson<Record<string, unknown>>(request)
  const reason = cleanText(body?.reason, 300)
  if (reason.length < 3) return fail('Give a short reason for rejecting this payment.')

  const s = await db()
  const id = (await params).id
  const { data: payment } = await s.from('payments')
    .select('id, tenant_id, tenant, amount, period, status')
    .eq('id', id).eq('owner_id', ownerId).maybeSingle()
  if (!payment) return fail('Payment not found.', 404)
  if (payment.status !== 'pending') return fail('Only pending payments can be rejected.', 409)

  const { data: updated, error } = await s.from('payments')
    .update({ status: 'rejected', rejection_reason: reason, rejected_at: new Date().toISOString(), updated_at: new Date().toISOString() })
    .eq('id', id).eq('owner_id', ownerId).eq('status', 'pending').select('id')
  if (error) return fail('Unable to reject payment.', 500)
  if (!updated?.length) return fail('Payment status changed. Refresh and try again.', 409)

  const { data: links } = await s.from('tenant_links').select('id, account_id')
    .eq('owner_id', ownerId).eq('tenant_id', payment.tenant_id).eq('status', 'approved')
  for (const link of links ?? []) {
    try {
      await notifyTenant(link.account_id, link.id, 'payment', 'Payment needs attention', `Your ${payment.period} payment of K${Number(payment.amount).toFixed(2)} was rejected. Reason: ${reason}`)
    } catch (error) { console.error('Tenant notification failed', error) }
  }
  return ok({ success: true })
}
