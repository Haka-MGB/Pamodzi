import type { NextRequest } from 'next/server'
import { fail, ok, requireSameOrigin, requireUserId } from '@/lib/server/http'
import { getSupabaseClient } from '@/lib/server/supabase'

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!requireSameOrigin(request)) return fail('Invalid request origin.', 403)
  const ownerId = await requireUserId()
  if (!ownerId) return fail('Please sign in.', 401)

  const db = await getSupabaseClient() as any
  const { data, error } = await db.rpc('pamodzi_confirm_invoice_payment', {
    p_payment_id: (await params).id,
    p_owner_id: ownerId,
  })
  if (error) {
    const message = String(error.message)
    if (message.includes('PAYMENT_NOT_FOUND')) return fail('Payment submission not found.', 404)
    if (message.includes('PAYMENT_ALREADY_REVIEWED')) return fail('This payment has already been reviewed.', 409)
    if (message.includes('INVOICE_NOT_AVAILABLE')) return fail('The invoice is not available.', 404)
    return fail('Unable to confirm this payment.', 409)
  }
  return ok({ success: true, status: 'confirmed', invoiceStatus: data })
}
