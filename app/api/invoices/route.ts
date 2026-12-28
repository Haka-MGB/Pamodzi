import crypto from 'crypto'
import type { NextRequest } from 'next/server'
import { fail, ok, readJson, requireSameOrigin, requireUserId } from '@/lib/server/http'
import { getSupabaseClient } from '@/lib/server/supabase'

type InvoiceItemInput = { description?: unknown; amountMinor?: unknown }

export async function POST(request: NextRequest) {
  if (!requireSameOrigin(request)) return fail('Invalid request origin.', 403)
  const ownerId = await requireUserId()
  if (!ownerId) return fail('Please sign in.', 401)

  const body = await readJson<{ tenantId?: unknown; period?: unknown; dueDate?: unknown; notes?: unknown; items?: InvoiceItemInput[] }>(request)
  if (!body || typeof body.tenantId !== 'string' || typeof body.period !== 'string' ||
      !/^[A-Z][a-z]+ \d{4}$/.test(body.period) || !Array.isArray(body.items) ||
      body.items.length < 1 || body.items.length > 20) return fail('Check the invoice details.')

  const items = body.items.map(item => ({
    description: typeof item.description === 'string' ? item.description.trim().slice(0, 120) : '',
    amountMinor: Number(item.amountMinor),
  }))
  if (items.some(item => !item.description || !Number.isSafeInteger(item.amountMinor) || item.amountMinor < 0)) {
    return fail('Each invoice item needs a description and a valid amount.')
  }
  const totalMinor = items.reduce((sum, item) => sum + item.amountMinor, 0)
  if (!Number.isSafeInteger(totalMinor) || totalMinor <= 0 || totalMinor > 100_000_000_00) {
    return fail('The invoice total is outside the permitted range.')
  }

  const db = await getSupabaseClient() as any
  const { data: tenant, error: tenantError } = await db.from('tenants')
    .select('id,rent,name,owner_id').eq('id', body.tenantId).eq('owner_id', ownerId).maybeSingle()
  if (tenantError || !tenant) return fail('Tenant not found.', 404)

  const rentMinor = Math.round(Number(tenant.rent) * 100)
  if (!Number.isSafeInteger(rentMinor) || rentMinor < 0) return fail('Tenant rent is not valid.')

  const dueDate = typeof body.dueDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.dueDate) ? body.dueDate : null
  const invoiceId = `inv_${crypto.randomUUID()}`
  const { error: invoiceError } = await db.from('rent_invoices').insert({
    id: invoiceId, owner_id: ownerId, tenant_id: tenant.id, period: body.period,
    due_date: dueDate, rent_minor: rentMinor, total_minor: totalMinor,
    status: 'issued', notes: typeof body.notes === 'string' ? body.notes.trim().slice(0, 500) : '',
    issued_at: new Date().toISOString(),
  })
  if (invoiceError) {
    return invoiceError.code === '23505'
      ? fail('An invoice already exists for this tenant and period.', 409)
      : fail('Unable to create the invoice.', 500)
  }

  const rows = items.map((item, position) => ({
    id: `invit_${crypto.randomUUID()}`, invoice_id: invoiceId,
    description: item.description, amount_minor: item.amountMinor, position,
  }))
  const { error: itemsError } = await db.from('rent_invoice_items').insert(rows)
  if (itemsError) {
    await db.from('rent_invoices').delete().eq('id', invoiceId).eq('owner_id', ownerId)
    return fail('Unable to save the invoice items.', 500)
  }
  return ok({ success: true, invoiceId, totalMinor }, { status: 201 })
}
