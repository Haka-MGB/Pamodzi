import crypto from 'crypto'
import type { NextRequest, NextResponse } from 'next/server'
import { fail, ok, readJson } from './http'
import { db, findLink, requireAccount, today } from './tenant'
import { cleanText } from './validation'
import { notifyLandlord } from './invoices'

const METHODS = ['Airtel Money', 'MTN MoMo', 'Zamtel Kwacha', 'Bank Transfer', 'Direct Deposit', 'Cash']

// Tenant payment submission, shared by the tenancy payment route and the
// invoice-specific route. Amounts arrive in kwacha or integer ngwee and are
// stored against the invoice with server-side balance capping and duplicate
// transaction-ID protection.
export async function submitTenantPayment(request: NextRequest, linkId: string, invoiceId?: string | null): Promise<NextResponse> {
  const account = await requireAccount(request)
  if (!account) return fail('Please sign in again.', 401)
  const found = await findLink(account.id, linkId)
  if (!found || found.link.status !== 'approved') return fail('You cannot submit payments for this tenancy.', 403)
  const tenant = found.tenant
  const body = await readJson<Record<string, unknown>>(request)
  if (!body) return fail('Check the payment details.')
  const amountMinor = Number.isSafeInteger(Number(body?.amountMinor)) && Number(body?.amountMinor) > 0
    ? Number(body.amountMinor)
    : Math.round(Number(body?.amount) * 100)
  const method = cleanText(body?.method, 60)
  const period = cleanText(body?.period, 40)
  const txn = cleanText(body?.transactionId ?? body?.transactionReference, 80).replace(/\s+/g, '').toUpperCase()
  const requestedInvoiceId = typeof invoiceId === 'string' && invoiceId
    ? invoiceId
    : cleanText(body?.invoiceId, 60)
  if (!(amountMinor > 0 && amountMinor <= 100_000_000_00) || !METHODS.includes(method)) return fail('Check the payment details.')
  if (method !== 'Cash' && !/^[A-Z0-9./-]{4,}$/.test(txn)) return fail('Enter the transaction ID from your receipt or SMS.')
  const s = await db()

  // Duplicate protection for a named transaction reference. The reserved-row
  // insert is atomic, so simultaneous identical submissions cannot both pass.
  if (txn) {
    const { data: rows, error } = await s.from('payments').select('ref').eq('owner_id', tenant.owner_id)
    if (error) return fail('Unable to check for duplicates.', 500)
    if (rows.some((row: { ref: string }) => row.ref.toUpperCase().endsWith(` TX:${txn}`))) {
      return fail('That transaction ID was already submitted.', 409)
    }
    const reserved = await s.from('tenant_payment_txns').insert({ owner_id: tenant.owner_id, txn })
    if (reserved.error) {
      return reserved.error.code === '23505'
        ? fail('That transaction ID was already submitted.', 409)
        : fail('Unable to submit payment.', 500)
    }
  }

  const paymentId = `pay_${crypto.randomUUID()}`
  const code = `PM-${crypto.randomBytes(5).toString('hex').toUpperCase()}`
  const ref = txn ? `${code} TX:${txn}` : code
  const unit = `${tenant.unit} · ${tenant.property_name}`
  let periodUsed = period
  let totalText = ''

  if (requestedInvoiceId) {
    const { data: invoice, error: invoiceError } = await s.from('rent_invoices')
      .select('id, period, total_minor, status')
      .eq('id', requestedInvoiceId).eq('owner_id', tenant.owner_id).eq('tenant_id', tenant.id)
      .in('status', ['pending', 'partial', 'overdue']).maybeSingle()
    if (invoiceError || !invoice) {
      if (txn) await s.from('tenant_payment_txns').delete().eq('owner_id', tenant.owner_id).eq('txn', txn)
      return fail('This invoice is not available for payment.', 404)
    }
    periodUsed = periodUsed || invoice.period
    const { error: rpcError } = await s.rpc('pamodzi_submit_invoice_payment', {
      p_payment_id: paymentId,
      p_invoice_id: invoice.id,
      p_owner_id: tenant.owner_id,
      p_tenant_id: tenant.id,
      p_amount_minor: amountMinor,
      p_method: method,
      p_transaction_reference: txn,
      p_tenant_name: tenant.name,
      p_unit: unit,
      p_period: periodUsed,
      p_date: today(),
      p_ref: ref,
    })
    if (rpcError) {
      if (txn) await s.from('tenant_payment_txns').delete().eq('owner_id', tenant.owner_id).eq('txn', txn)
      const message = String(rpcError.message ?? '')
      if (message.includes('PAYMENT_EXCEEDS_BALANCE')) return fail('This amount exceeds the remaining invoice balance.', 409)
      if (message.includes('INVOICE_NOT_AVAILABLE')) return fail('This invoice is no longer available.', 404)
      return fail('Unable to submit payment.', 500)
    }
    totalText = ` of K ${(Number(invoice.total_minor) / 100).toFixed(2)} for ${invoice.period}`
  } else {
    if (!/^[A-Z][a-z]+ \d{4}$/.test(periodUsed)) {
      if (txn) await s.from('tenant_payment_txns').delete().eq('owner_id', tenant.owner_id).eq('txn', txn)
      return fail('Check the payment details.')
    }
    if (!txn) {
      const same = await s.from('payments').select('id').eq('tenant_id', tenant.id).eq('status', 'pending')
        .eq('amount', amountMinor / 100).eq('method', method).eq('period', periodUsed).limit(1)
      if (same.error) return fail('Unable to check for duplicates.', 500)
      if (same.data.length) return fail('An identical payment is already awaiting confirmation.', 409)
    }
    const now = new Date().toISOString()
    const { error } = await s.from('payments').insert({
      id: paymentId, owner_id: tenant.owner_id, tenant_id: tenant.id, tenant: tenant.name,
      unit, amount: amountMinor / 100, method, ref, status: 'pending',
      date: today(), period: periodUsed, created_at: now, updated_at: now,
    })
    if (error) {
      if (txn) await s.from('tenant_payment_txns').delete().eq('owner_id', tenant.owner_id).eq('txn', txn)
      return fail('Unable to submit payment.', 500)
    }
  }

  await notifyLandlord(
    s, tenant.owner_id, 'Tenant submitted a payment',
    `${tenant.name} submitted K ${(amountMinor / 100).toFixed(2)}${totalText || ` for ${periodUsed}`}. Reference: ${ref}.`,
  )
  return ok({ success: true, paymentId, status: 'pending' }, { status: 201 })
}
