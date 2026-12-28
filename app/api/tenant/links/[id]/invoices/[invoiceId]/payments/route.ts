import crypto from 'crypto'
import type { NextRequest } from 'next/server'
import { fail, ok, readJson } from '@/lib/server/http'
import { cleanTenantText, findTenantLink, requireTenantAccount, tenantDb } from '@/lib/server/tenant-auth'

const METHODS = ['Airtel Money', 'MTN MoMo', 'Zamtel Kwacha', 'Bank Transfer', 'Direct Deposit', 'Cash']

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; invoiceId: string }> },
) {
  const account = await requireTenantAccount(request)
  if (!account) return fail('Please sign in again.', 401)

  const { id: linkId, invoiceId } = await params
  const found = await findTenantLink(account.id, linkId)
  if (!found || found.link.status !== 'approved') return fail('You cannot submit a payment for this tenancy.', 403)

  const body = await readJson<Record<string, unknown>>(request)
  if (!body) return fail('Invalid payment details.')
  const method = cleanTenantText(body.method, 40)
  const transactionReference = cleanTenantText(body.transactionReference, 80).replace(/\s+/g, '').toUpperCase()
  const amountMinor = Number(body.amountMinor)

  if (!METHODS.includes(method) || !Number.isSafeInteger(amountMinor) || amountMinor <= 0) {
    return fail('Check the payment details.')
  }
  if (method !== 'Cash' && !/^[A-Z0-9./-]{4,}$/.test(transactionReference)) {
    return fail('Enter the transaction reference from your payment confirmation.')
  }

  const db = await tenantDb()
  const { data: invoice, error: invoiceError } = await db.from('rent_invoices')
    .select('id,owner_id,tenant_id,status')
    .eq('id', invoiceId).eq('owner_id', found.link.owner_id).eq('tenant_id', found.tenant.id)
    .in('status', ['issued', 'partially_paid']).maybeSingle()
  if (invoiceError || !invoice) return fail('This invoice is not available for payment.', 404)

  const paymentId = `invpay_${crypto.randomUUID()}`
  const { data, error } = await db.rpc('pamodzi_submit_invoice_payment', {
    p_id: paymentId,
    p_invoice_id: invoice.id,
    p_owner_id: invoice.owner_id,
    p_tenant_id: found.tenant.id,
    p_amount_minor: amountMinor,
    p_method: method,
    p_transaction_reference: transactionReference,
  })
  if (error) {
    if (error.code === '23505') return fail('That transaction reference has already been submitted.', 409)
    if (String(error.message).includes('PAYMENT_EXCEEDS_BALANCE')) return fail('This amount exceeds the remaining invoice balance.', 409)
    if (String(error.message).includes('INVOICE_NOT_AVAILABLE')) return fail('This invoice is no longer available.', 404)
    return fail('Unable to submit this payment.', 500)
  }

  return ok({ success: true, paymentId, status: 'pending' }, { status: 201 })
}
