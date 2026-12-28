import type { NextRequest } from 'next/server'
import { fail, ok, readJson, requireSameOrigin, requireUserId } from '@/lib/server/http'
import { db } from '@/lib/server/tenant'
import { notifyTenant } from '@/lib/server/tenant-features'

// Payment confirmation. The database function locks the payment and its
// invoice, so partial confirmations cannot overpay the invoice and concurrent
// reviews cannot double-confirm.
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!requireSameOrigin(request)) return fail('Invalid request origin.', 403)
  const ownerId = await requireUserId()
  if (!ownerId) return fail('Authentication required.', 401)
  const paymentId = (await params).id
  const body = await readJson<{ confirmedAmount?: unknown }>(request)
  let confirmedMinor: number | null = null
  if (body?.confirmedAmount !== undefined && body?.confirmedAmount !== null) {
    confirmedMinor = Math.round(Number(body.confirmedAmount) * 100)
    if (!Number.isSafeInteger(confirmedMinor) || confirmedMinor <= 0) {
      return fail('The confirmed amount must be greater than zero.', 422)
    }
  }
  const s = await db()
  const { data: before } = await s.from('payments')
    .select('id, tenant_id, tenant, amount, confirmed_amount, period, invoice_id, status')
    .eq('id', paymentId).eq('owner_id', ownerId).maybeSingle()
  if (!before) return fail('Payment not found.', 404)
  const { error } = await s.rpc('pamodzi_confirm_invoice_payment', {
    p_payment_id: paymentId,
    p_owner_id: ownerId,
    p_confirmed_minor: confirmedMinor,
  })
  if (error) {
    const message = String(error.message ?? '')
    if (message.includes('PAYMENT_NOT_FOUND')) return fail('Payment not found.', 404)
    if (message.includes('PAYMENT_ALREADY_REVIEWED')) return fail('This payment has already been reviewed.', 409)
    if (message.includes('PAYMENT_EXCEEDS_AMOUNT')) return fail('The confirmed amount cannot exceed the submitted amount.', 422)
    if (message.includes('INVOICE_NOT_AVAILABLE')) return fail('The linked invoice is no longer available.', 404)
    return fail('Unable to confirm this payment.', 500)
  }
  const { data: payment } = await s.from('payments')
    .select('id, tenant_id, tenant, unit, amount, confirmed_amount, method, ref, status, date, period, invoice_id, rejection_reason')
    .eq('id', paymentId).eq('owner_id', ownerId).maybeSingle()
  const applied = Number(payment?.confirmed_amount ?? payment?.amount ?? before.amount)
  let invoiceSuffix = ''
  if (before.invoice_id) {
    const { data: invoice } = await s.from('rent_invoices').select('status, period')
      .eq('id', before.invoice_id).eq('owner_id', ownerId).maybeSingle()
    if (invoice) {
      const label = invoice.status === 'paid' ? 'fully paid' : 'partially paid'
      invoiceSuffix = ` Your ${invoice.period} invoice is now ${label}.`
    }
  }
  const { data: links } = await s.from('tenant_links').select('id, account_id')
    .eq('owner_id', ownerId).eq('tenant_id', before.tenant_id).eq('status', 'approved')
  for (const link of links ?? []) {
    try {
      await notifyTenant(
        link.account_id, link.id, 'payment', 'Payment confirmed',
        `${before.period} payment of K${applied.toFixed(2)} has been confirmed.${invoiceSuffix}`,
      )
    } catch (error) { console.error('Tenant notification failed', error) }
  }
  return ok({
    id: paymentId,
    tenantId: before.tenant_id,
    tenant: before.tenant,
    unit: payment?.unit ?? '',
    amount: Number(payment?.amount ?? before.amount),
    confirmedAmount: payment?.confirmed_amount ?? null,
    method: payment?.method ?? '',
    ref: payment?.ref ?? '',
    status: 'paid',
    date: payment?.date ?? before.period,
    period: payment?.period ?? before.period,
    invoiceId: before.invoice_id ?? undefined,
  })
}
