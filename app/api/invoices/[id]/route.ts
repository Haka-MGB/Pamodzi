import crypto from 'crypto'
import type { NextRequest } from 'next/server'
import { fail, ok, readJson, requireSameOrigin, requireUserId } from '@/lib/server/http'
import { db } from '@/lib/server/tenant'
import { loadLandlordInvoices, notifyTenantLinks } from '@/lib/server/invoices'
import { invoiceRentLineError, parseInvoiceItems } from '@/lib/server/validation'

export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ownerId = await requireUserId()
  if (!ownerId) return fail('Authentication required.', 401)
  const invoiceId = (await params).id
  try {
    const invoices = await loadLandlordInvoices(await db(), ownerId)
    const invoice = invoices.find(item => item.id === invoiceId)
    if (!invoice) return fail('Invoice not found.', 404)
    return ok({ invoice })
  } catch {
    return fail('Unable to load the invoice.', 500)
  }
}

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!requireSameOrigin(request)) return fail('Invalid request origin.', 403)
  const ownerId = await requireUserId()
  if (!ownerId) return fail('Authentication required.', 401)
  const body = await readJson<Record<string, unknown>>(request)
  if (!body) return fail('Check the invoice update.')
  const invoiceId = (await params).id
  const s = await db()
  const { data: invoice, error: invoiceError } = await s.from('rent_invoices')
    .select('id, tenant_id, period, status, total_minor')
    .eq('id', invoiceId).eq('owner_id', ownerId).maybeSingle()
  if (invoiceError || !invoice) return fail('Invoice not found.', 404)
  const now = new Date().toISOString()

  if (body.action === 'cancel') {
    const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 300) : ''
    if (reason.length < 3) return fail('Give a short reason for cancelling this invoice.')
    const { data: payments } = await s.from('payments')
      .select('id, status').eq('invoice_id', invoiceId).in('status', ['pending', 'paid'])
    const confirmed = (payments ?? []).some((payment: any) => payment.status === 'paid')
    if (confirmed) {
      return fail('This invoice has confirmed payments. Cancel it with a credit adjustment invoice instead.', 409)
    }
    for (const payment of (payments ?? []) as any[]) {
      await s.from('payments').update({
        status: 'rejected', rejection_reason: 'Invoice cancelled by your landlord.',
        rejected_at: now, updated_at: now,
      }).eq('id', payment.id).eq('owner_id', ownerId).eq('status', 'pending')
    }
    const { data: cancelUpdated, error: cancelError } = await s.from('rent_invoices').update({
      status: 'cancelled', cancellation_reason: reason, cancelled_at: now, updated_at: now,
    }).eq('id', invoiceId).eq('owner_id', ownerId).in('status', ['pending', 'partial', 'overdue']).select('id')
    if (cancelError) return fail('Unable to cancel the invoice.', 500)
    if (!cancelUpdated?.length) return fail('This invoice can no longer be cancelled. Refresh and try again.', 409)
    await notifyTenantLinks(
      s, ownerId, invoice.tenant_id, 'invoice', 'Invoice cancelled',
      `Your ${invoice.period} invoice was cancelled. Reason: ${reason}`,
      `invoice-cancel:${invoiceId}`,
    )
    return ok({ success: true, status: 'cancelled' })
  }

  // Editing replaces the item list and the stored total. Only unpaid invoices
  // without any submission activity can be edited.
  const items = parseInvoiceItems(body.items)
  if (!items) return fail('Check the invoice items and amounts.')
  const { data: tenant } = await s.from('tenants').select('id, rent')
    .eq('id', invoice.tenant_id).eq('owner_id', ownerId).maybeSingle()
  if (!tenant) return fail('Tenant not found.', 404)
  const rentError = invoiceRentLineError(items, Math.round(Number(tenant.rent) * 100))
  if (rentError) return fail(rentError, 422)
  const { data: activity } = await s.from('payments').select('id')
    .eq('invoice_id', invoiceId).in('status', ['pending', 'paid', 'rejected']).limit(1)
  if ((activity ?? []).length) return fail('Only invoices without payment submissions can be edited.', 409)
  if (!['pending', 'partial', 'overdue'].includes(invoice.status)) {
    return fail('Only unpaid invoices can be edited.', 409)
  }
  const totalMinor = items.reduce((sum, item) => sum + item.amountMinor, 0)
  const dueDate = typeof body.dueDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.dueDate) ? body.dueDate : null
  const notes = typeof body.notes === 'string' ? body.notes.trim().slice(0, 500) : ''
  const { data: editUpdated, error: updateError } = await s.from('rent_invoices').update({
    total_minor: totalMinor, due_date: dueDate, notes, updated_at: now,
  }).eq('id', invoiceId).eq('owner_id', ownerId).in('status', ['pending', 'partial', 'overdue']).select('id')
  if (updateError) return fail('Unable to save the invoice.', 500)
  if (!editUpdated?.length) return fail('This invoice can no longer be edited. Refresh and try again.', 409)
  await s.from('rent_invoice_items').delete().eq('invoice_id', invoiceId)
  const rows = items.map((item, position) => ({
    id: `invit_${crypto.randomUUID()}`, invoice_id: invoiceId,
    description: item.description, amount_minor: item.amountMinor, position,
  }))
  const { error: itemsError } = await s.from('rent_invoice_items').insert(rows)
  if (itemsError) return fail('Unable to save the invoice items.', 500)
  await notifyTenantLinks(
    s, ownerId, invoice.tenant_id, 'invoice', 'Invoice updated',
    `Your ${invoice.period} invoice was corrected before payment. Please review the new amount.`,
    `invoice-edit:${invoiceId}`,
  )
  return ok({ success: true, totalMinor })
}
