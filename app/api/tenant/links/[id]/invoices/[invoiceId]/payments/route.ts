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
    .select('id,owner_id,tenant_id,total_minor,status')
    .eq('id', invoiceId).eq('owner_id', found.link.owner_id).eq('tenant_id', found.tenant.id)
    .in('status', ['issued', 'partially_paid']).maybeSingle()
  if (invoiceError || !invoice) return fail('This invoice is not available for payment.', 404)

  const { data: existing, error: existingError } = await db.from('invoice_payment_submissions')
    .select('amount_minor,status')
    .eq('invoice_id', invoice.id)
  if (existingError) return fail('Unable to check the invoice balance.', 500)

  const confirmed = (existing ?? []).filter((p: any) => p.status === 'confirmed')
    .reduce((sum: number, p: any) => sum + Number(p.amount_minor), 0)
  const remaining = Number(invoice.total_minor) - confirmed
  if (amountMinor > remaining) return fail('The submitted amount is greater than the outstanding invoice balance.')
  if (transactionReference) {
    const { data: duplicate } = await db.from('invoice_payment_submissions')
      .select('id').eq('owner_id', invoice.owner_id)
      .eq('transaction_reference', transactionReference).maybeSingle()
    if (duplicate) return fail('That transaction reference has already been submitted.', 409)
  }

  const paymentId = `invpay_${crypto.randomUUID()}`
  const { error: insertError } = await db.from('invoice_payment_submissions').insert({
    id: paymentId, invoice_id: invoice.id, owner_id: invoice.owner_id,
    tenant_id: found.tenant.id, amount_minor: amountMinor, method,
    transaction_reference: transactionReference, status: 'pending',
  })
  if (insertError) {
    return insertError.code === '23505'
      ? fail('That transaction reference has already been submitted.', 409)
      : fail('Unable to submit this payment.', 500)
  }

  return ok({ success: true, paymentId, status: 'pending' }, { status: 201 })
}
