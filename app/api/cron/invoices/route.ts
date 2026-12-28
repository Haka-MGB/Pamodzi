import crypto from 'crypto'
import type { NextRequest } from 'next/server'
import { fail, ok } from '@/lib/server/http'
import { db } from '@/lib/server/tenant'
import { notifyTenantLinks, periodLabel, todayZm } from '@/lib/server/invoices'

// Recurring invoice maintenance. Called daily by the Vercel cron entry in
// vercel.json. For every lease with a configured due day it issues the current
// period's invoice (idempotently), flips unpaid invoices to overdue after the
// grace period, and records the late fee the tenant arrears card expects.
export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET
  if (!secret) return fail('Recurring invoice generation is not configured.', 503)
  const provided = (request.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '')
  if (provided !== secret) return fail('Not authorised to run this job.', 403)
  const s = await db()
  const period = periodLabel()
  const today = todayZm()

  const { data: termsRows, error: termsError } = await s.from('tenant_rent_terms')
    .select('tenant_id, owner_id, due_day, grace_days, late_fee_amount, late_fee_type')
    .not('due_day', 'is', null)
  if (termsError) return fail('Unable to load rent terms.', 500)

  let created = 0
  for (const lease of (termsRows ?? []) as any[]) {
    const { data: tenant } = await s.from('tenants').select('id, name, rent, unit, property_name')
      .eq('id', lease.tenant_id).eq('owner_id', lease.owner_id).maybeSingle()
    if (!tenant) continue
    const { data: existing } = await s.from('rent_invoices').select('id')
      .eq('owner_id', lease.owner_id).eq('tenant_id', tenant.id).eq('period', period).maybeSingle()
    if (existing) continue
    const rentMinor = Math.round(Number(tenant.rent) * 100)
    if (!Number.isSafeInteger(rentMinor) || rentMinor <= 0) continue
    const now = new Date().toISOString()
    const invoiceId = `inv_${crypto.randomUUID()}`
    const due = new Date()
    const dueDay = Math.min(Number(lease.due_day), 28)
    const dueDate = new Date(Date.UTC(due.getUTCFullYear(), due.getUTCMonth(), dueDay))
    const { error: invoiceError } = await s.from('rent_invoices').insert({
      id: invoiceId, owner_id: lease.owner_id, tenant_id: tenant.id, period,
      due_date: dueDate.toISOString().slice(0, 10), rent_minor: rentMinor,
      total_minor: rentMinor, status: 'pending', notes: '',
      issued_at: now, created_at: now, updated_at: now,
    })
    if (invoiceError) {
      if (invoiceError.code !== '23505') console.error('Recurring invoice insert failed', invoiceError)
      continue
    }
    await s.from('rent_invoice_items').insert({
      id: `invit_${crypto.randomUUID()}`, invoice_id: invoiceId,
      description: 'Monthly rent', amount_minor: rentMinor, position: 0,
    })
    created += 1
    await notifyTenantLinks(
      s, lease.owner_id, tenant.id, 'invoice', 'New invoice issued',
      `Your ${period} invoice of K ${(rentMinor / 100).toFixed(2)} is now available in the app.`,
      `invoice:${tenant.id}:${period}`,
    )
  }

  // Overdue flip and late-fee recording.
  const { data: openInvoices, error: openError } = await s.from('rent_invoices')
    .select('id, owner_id, tenant_id, period, due_date, total_minor, status, late_fee_minor')
    .in('status', ['pending', 'partial'])
    .not('due_date', 'is', null)
  if (openError) return fail('Unable to load open invoices.', 500)
  let flipped = 0
  for (const invoice of (openInvoices ?? []) as any[]) {
    const { data: terms } = await s.from('tenant_rent_terms')
      .select('grace_days, late_fee_amount, late_fee_type')
      .eq('tenant_id', invoice.tenant_id).eq('owner_id', invoice.owner_id).maybeSingle()
    const graceDays = Number(terms?.grace_days ?? 0)
    const cutoff = new Date(`${invoice.due_date}T00:00:00Z`)
    cutoff.setUTCDate(cutoff.getUTCDate() + graceDays)
    if (cutoff.toISOString().slice(0, 10) >= today) continue
    let lateFeeMinor = Number(invoice.late_fee_minor ?? 0)
    if (!lateFeeMinor && terms?.late_fee_amount != null) {
      const { data: payments } = await s.from('payments')
        .select('amount, confirmed_amount, status').eq('invoice_id', invoice.id).eq('status', 'paid')
      const confirmedMinor = (payments ?? []).reduce(
        (sum: number, payment: any) => sum + Math.round(Number(payment.confirmed_amount ?? payment.amount) * 100), 0)
      const remainingMinor = Math.max(0, Number(invoice.total_minor) - confirmedMinor)
      lateFeeMinor = terms.late_fee_type === 'percentage'
        ? Math.round(remainingMinor * Number(terms.late_fee_amount) / 100)
        : Math.round(Number(terms.late_fee_amount) * 100)
    }
    const { error: flipError } = await s.from('rent_invoices').update({
      status: 'overdue', late_fee_minor: lateFeeMinor, updated_at: new Date().toISOString(),
    }).eq('id', invoice.id).eq('owner_id', invoice.owner_id).in('status', ['pending', 'partial'])
    if (flipError) { console.error('Overdue flip failed', flipError); continue }
    flipped += 1
    await notifyTenantLinks(
      s, invoice.owner_id, invoice.tenant_id, 'invoice', 'Invoice overdue',
      `Your ${invoice.period} invoice is overdue.${lateFeeMinor ? ` A late fee of K ${(lateFeeMinor / 100).toFixed(2)} applies.` : ''}`,
      `invoice-overdue:${invoice.id}`,
    )
  }

  return ok({ period, created, flipped, ranAt: new Date().toISOString() })
}
