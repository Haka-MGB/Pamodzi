import crypto from 'crypto'
import type { Invoice, InvoiceItem, InvoiceStatus } from '@/types'
import type { InvoiceInput } from './validation'
import { invoiceRentLineError } from './validation'
import { notifyTenant } from './tenant-features'

// Shared invoice helpers used by the landlord routes, the tenant tenancy API
// and the recurring-generation job. Amounts cross the wire in kwacha with two
// decimals; storage is integer ngwee.

export const periodLabel = (date = new Date()) =>
  date.toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'Africa/Lusaka' })

export const todayZm = () =>
  new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Lusaka' })

const kwacha = (minor: number) => Math.round(minor) / 100

type Db = { from: (table: string) => any }

export type TenantInvoiceRow = {
  id: string
  period: string
  due_date: string | null
  currency: string
  rent_minor: number
  total_minor: number
  status: string
  notes: string
  late_fee_minor: number
  cancellation_reason: string
  issued_at: string | null
  created_at: string
}

export type InvoicePaymentRow = {
  id: string
  invoice_id: string | null
  amount: number
  confirmed_amount: number | null
  method: string
  ref: string
  status: string
  submitted_at?: string
  created_at: string
}

function paymentAppliedMinor(row: InvoicePaymentRow) {
  const minor = row.status === 'paid' ? (row.confirmed_amount ?? row.amount) : row.amount
  return Math.round(Number(minor) * 100)
}

export function invoiceStatus(row: TenantInvoiceRow): InvoiceStatus {
  if (['partial', 'paid', 'overdue', 'cancelled'].includes(row.status)) return row.status as InvoiceStatus
  return 'pending'
}

export async function loadInvoiceItems(db: Db, invoiceIds: string[]) {
  if (!invoiceIds.length) return new Map<string, InvoiceItem[]>()
  const { data, error } = await db.from('rent_invoice_items')
    .select('id, invoice_id, description, amount_minor, position')
    .in('invoice_id', invoiceIds).order('position')
  if (error) throw new Error('Unable to load invoice items.')
  const map = new Map<string, InvoiceItem[]>()
  for (const item of data ?? []) {
    const list = map.get(item.invoice_id) ?? []
    list.push({ id: item.id, description: item.description, amount: kwacha(Number(item.amount_minor)) })
    map.set(item.invoice_id, list)
  }
  return map
}

export async function loadInvoicePayments(db: Db, invoiceIds: string[]) {
  if (!invoiceIds.length) return new Map<string, InvoicePaymentRow[]>()
  const { data, error } = await db.from('payments')
    .select('id, invoice_id, amount, confirmed_amount, method, ref, status, created_at')
    .in('invoice_id', invoiceIds)
    .in('status', ['pending', 'paid', 'rejected'])
    .order('created_at', { ascending: false })
  if (error) throw new Error('Unable to load invoice payments.')
  const map = new Map<string, InvoicePaymentRow[]>()
  for (const row of (data ?? []) as InvoicePaymentRow[]) {
    if (!row.invoice_id) continue
    const list = map.get(row.invoice_id) ?? []
    list.push(row)
    map.set(row.invoice_id, list)
  }
  return map
}

export type InvoiceTotals = {
  confirmedMinor: number
  pendingMinor: number
  remainingMinor: number
  availableToSubmitMinor: number
}

export function invoiceTotals(totalMinor: number, payments: InvoicePaymentRow[]): InvoiceTotals {
  let confirmedMinor = 0
  let pendingMinor = 0
  for (const payment of payments) {
    if (payment.status === 'paid') confirmedMinor += paymentAppliedMinor(payment)
    else if (payment.status === 'pending') pendingMinor += paymentAppliedMinor(payment)
  }
  const remainingMinor = Math.max(0, totalMinor - confirmedMinor)
  return {
    confirmedMinor,
    pendingMinor,
    remainingMinor,
    availableToSubmitMinor: Math.max(0, totalMinor - confirmedMinor - pendingMinor),
  }
}

export type TenantInvoice = ReturnType<typeof mapTenantInvoice>

export function mapTenantInvoice(
  row: TenantInvoiceRow,
  items: InvoiceItem[],
  payments: InvoicePaymentRow[],
) {
  const totalMinor = Number(row.total_minor)
  const totals = invoiceTotals(totalMinor, payments)
  return {
    id: row.id,
    period: row.period,
    status: invoiceStatus(row),
    issueDate: row.issued_at ?? row.created_at,
    dueDate: row.due_date,
    currency: row.currency,
    totalAmount: kwacha(totalMinor),
    confirmedAmount: kwacha(totals.confirmedMinor),
    pendingAmount: kwacha(totals.pendingMinor),
    remainingAmount: kwacha(totals.remainingMinor),
    availableToSubmit: kwacha(totals.availableToSubmitMinor),
    lateFeeAmount: kwacha(Number(row.late_fee_minor ?? 0)),
    notes: row.notes ?? '',
    cancellationReason: row.status === 'cancelled' ? (row.cancellation_reason ?? '') : undefined,
    items: items.map(item => ({ description: item.description, amount: item.amount })),
    payments: payments.map(payment => ({
      paymentId: payment.id,
      amount: kwacha(paymentAppliedMinor(payment)),
      status: payment.status,
      method: payment.method,
      reference: payment.ref,
      submittedAt: payment.submitted_at ?? payment.created_at,
    })),
  }
}

export async function loadTenantInvoices(db: Db, ownerId: string, tenantId: string) {
  const { data, error } = await db.from('rent_invoices')
    .select('id, period, due_date, currency, rent_minor, total_minor, status, notes, late_fee_minor, cancellation_reason, issued_at, created_at')
    .eq('owner_id', ownerId).eq('tenant_id', tenantId)
    .neq('status', 'cancelled')
    .order('created_at', { ascending: false })
    .limit(60)
  if (error) throw new Error('Unable to load invoices.')
  const rows = (data ?? []) as TenantInvoiceRow[]
  const itemsMap = await loadInvoiceItems(db, rows.map(row => row.id))
  const paymentsMap = await loadInvoicePayments(db, rows.map(row => row.id))
  return rows.map(row => mapTenantInvoice(row, itemsMap.get(row.id) ?? [], paymentsMap.get(row.id) ?? []))
}

// Landlord-facing invoice view, including tenant display fields.
export async function loadLandlordInvoices(db: Db, ownerId: string, filters: { tenantId?: string; status?: string } = {}) {
  let query = db.from('rent_invoices')
    .select('id, tenant_id, period, due_date, currency, rent_minor, total_minor, status, notes, late_fee_minor, cancellation_reason, issued_at, created_at')
    .eq('owner_id', ownerId)
    .order('created_at', { ascending: false })
    .limit(200)
  if (filters.tenantId) query = query.eq('tenant_id', filters.tenantId)
  if (filters.status && filters.status !== 'all') query = query.eq('status', filters.status)
  const { data, error } = await query
  if (error) throw new Error('Unable to load invoices.')
  const rows = (data ?? []) as Array<TenantInvoiceRow & { tenant_id: string }>
  if (!rows.length) return [] as Invoice[]
  const { data: tenants, error: tenantError } = await db.from('tenants')
    .select('id, name, unit, property_name').eq('owner_id', ownerId)
  if (tenantError) throw new Error('Unable to load invoice tenants.')
  const tenantMap = new Map<string, any>((tenants ?? []).map((tenant: any) => [tenant.id, tenant]))
  const itemsMap = await loadInvoiceItems(db, rows.map(row => row.id))
  const paymentsMap = await loadInvoicePayments(db, rows.map(row => row.id))
  return rows.map(row => {
    const tenant = tenantMap.get(row.tenant_id)
    const payments = paymentsMap.get(row.id) ?? []
    const totals = invoiceTotals(Number(row.total_minor), payments)
    const invoice: Invoice = {
      id: row.id,
      tenantId: row.tenant_id,
      tenantName: tenant?.name ?? 'Tenant',
      unit: tenant?.unit ?? '',
      propertyName: tenant?.property_name ?? '',
      period: row.period,
      status: invoiceStatus(row),
      issueDate: row.issued_at ?? row.created_at,
      dueDate: row.due_date,
      totalAmount: kwacha(Number(row.total_minor)),
      confirmedAmount: kwacha(totals.confirmedMinor),
      pendingAmount: kwacha(totals.pendingMinor),
      remainingAmount: kwacha(totals.remainingMinor),
      lateFeeAmount: kwacha(Number(row.late_fee_minor ?? 0)),
      currency: row.currency,
      notes: row.notes ?? '',
      cancellationReason: row.status === 'cancelled' ? (row.cancellation_reason ?? '') : undefined,
      items: itemsMap.get(row.id) ?? [],
      payments: payments.map(payment => ({
        paymentId: payment.id,
        amount: kwacha(paymentAppliedMinor(payment)),
        status: payment.status,
        method: payment.method,
        reference: payment.ref,
        submittedAt: payment.submitted_at ?? payment.created_at,
      })),
    }
    return invoice
  })
}

// Server-side invoice creation. Totals always come from the parsed item list,
// never from a client-supplied total, and a rent line must match the tenant's
// configured rent.
export async function createInvoice(db: Db, ownerId: string, input: InvoiceInput) {
  const { data: tenant, error: tenantError } = await db.from('tenants')
    .select('id, rent, name, owner_id').eq('id', input.tenantId).eq('owner_id', ownerId).maybeSingle()
  if (tenantError || !tenant) return { error: 'Tenant not found.', status: 404 as const }
  const rentMinor = Math.round(Number(tenant.rent) * 100)
  if (!Number.isSafeInteger(rentMinor) || rentMinor < 0) return { error: 'Tenant rent is not valid.', status: 400 as const }
  const rentError = invoiceRentLineError(input.items, rentMinor)
  if (rentError) return { error: rentError, status: 422 as const }
  const invoiceId = `inv_${crypto.randomUUID()}`
  const now = new Date().toISOString()
  const { error: invoiceError } = await db.from('rent_invoices').insert({
    id: invoiceId, owner_id: ownerId, tenant_id: tenant.id, period: input.period,
    due_date: input.dueDate, rent_minor: rentMinor, total_minor: input.totalMinor,
    status: 'pending', notes: input.notes, issued_at: now, created_at: now, updated_at: now,
  })
  if (invoiceError) {
    if (invoiceError.code === '23505') return { error: 'An invoice already exists for this tenant and period.', status: 409 as const }
    return { error: 'Unable to create the invoice.', status: 500 as const }
  }
  const rows = input.items.map((item, position) => ({
    id: `invit_${crypto.randomUUID()}`, invoice_id: invoiceId,
    description: item.description, amount_minor: item.amountMinor, position,
  }))
  const { error: itemsError } = await db.from('rent_invoice_items').insert(rows)
  if (itemsError) {
    await db.from('rent_invoices').delete().eq('id', invoiceId).eq('owner_id', ownerId)
    return { error: 'Unable to save the invoice items.', status: 500 as const }
  }
  return { invoiceId, totalMinor: input.totalMinor, tenantId: tenant.id, tenantName: tenant.name }
}

export async function notifyTenantLinks(
  db: Db, ownerId: string, tenantId: string,
  type: string, title: string, message: string, dedupeKey?: string,
) {
  const { data: links } = await db.from('tenant_links').select('id, account_id')
    .eq('owner_id', ownerId).eq('tenant_id', tenantId).eq('status', 'approved')
  for (const link of links ?? []) {
    try {
      await notifyTenant(link.account_id, link.id, type, title, message, dedupeKey)
    } catch (error) {
      console.error('Tenant notification failed', error)
    }
  }
}

export async function notifyLandlord(db: Db, ownerId: string, title: string, message: string, link = '/payments') {
  const now = new Date().toISOString()
  const { error } = await db.from('notifications').insert({
    id: `n_${crypto.randomUUID()}`, owner_id: ownerId, type: 'info',
    title, message, time: 'Just now', read: false, link,
    created_at: now, updated_at: now,
  })
  if (error) console.error('Landlord notification failed', error)
}

// Payment destinations shown to tenants. The legacy single-destination settings
// row is used only when the destinations table has no rows yet.
export type TenantDestination = {
  type: 'manual' | 'automated'
  provider: string
  accountNumber: string
  accountName: string
  instructions: string
}

export async function loadTenantDestinations(db: Db, ownerId: string): Promise<TenantDestination[]> {
  const { data, error } = await db.from('landlord_payment_destinations')
    .select('id, type, provider, account_name, account_number, instructions, position')
    .eq('owner_id', ownerId).order('position')
  if (error) throw new Error('Unable to load payment destinations.')
  if (data?.length) {
    return data.map((row: any) => ({
      type: row.type === 'automated' ? 'automated' : 'manual',
      provider: row.provider,
      accountNumber: row.account_number ?? '',
      accountName: row.account_name ?? '',
      instructions: row.instructions ?? '',
    }))
  }
  return []
}
