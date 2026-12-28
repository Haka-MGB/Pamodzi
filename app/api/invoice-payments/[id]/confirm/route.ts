import type { NextRequest } from 'next/server'
import { fail, ok, requireSameOrigin, requireUserId } from '@/lib/server/http'
import { getSupabaseClient } from '@/lib/server/supabase'

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!requireSameOrigin(request)) return fail('Invalid request origin.', 403)
  const ownerId = await requireUserId()
  if (!ownerId) return fail('Please sign in.', 401)
  const paymentId = (await params).id
  const db = await getSupabaseClient() as any

  const { data: payment, error: lookupError } = await db.from('invoice_payment_submissions')
    .select('id,invoice_id,amount_minor,status')
    .eq('id', paymentId).eq('owner_id', ownerId).maybeSingle()
  if (lookupError || !payment) return fail('Payment submission not found.', 404)
  if (payment.status !== 'pending') return fail('This payment has already been reviewed.', 409)

  const { data: invoice, error: invoiceError } = await db.from('rent_invoices')
    .select('id,total_minor,status').eq('id', payment.invoice_id).eq('owner_id', ownerId).maybeSingle()
  if (invoiceError || !invoice || invoice.status === 'void') return fail('The invoice is not available.', 404)

  const { data: submissions, error: submissionsError } = await db.from('invoice_payment_submissions')
    .select('amount_minor,status').eq('invoice_id', invoice.id)
  if (submissionsError) return fail('Unable to verify the invoice balance.', 500)
  const alreadyConfirmed = (submissions ?? []).filter((row: any) => row.status === 'confirmed')
    .reduce((sum: number, row: any) => sum + Number(row.amount_minor), 0)
  if (alreadyConfirmed + Number(payment.amount_minor) > Number(invoice.total_minor)) {
    return fail('Confirming this payment would exceed the invoice total.', 409)
  }

  const now = new Date().toISOString()
  const { data: updated, error: updateError } = await db.from('invoice_payment_submissions')
    .update({ status: 'confirmed', confirmed_at: now, updated_at: now })
    .eq('id', paymentId).eq('owner_id', ownerId).eq('status', 'pending')
    .select('id').maybeSingle()
  if (updateError || !updated) return fail('Unable to confirm this payment.', 409)

  const confirmedTotal = alreadyConfirmed + Number(payment.amount_minor)
  const nextStatus = confirmedTotal >= Number(invoice.total_minor) ? 'paid' : 'partially_paid'
  const { error: statusError } = await db.from('rent_invoices')
    .update({ status: nextStatus, updated_at: now }).eq('id', invoice.id).eq('owner_id', ownerId)
  if (statusError) return fail('Payment was confirmed, but invoice status needs reconciliation.', 500)

  return ok({ success: true, status: 'confirmed', invoiceStatus: nextStatus })
}
