import type { NextRequest } from 'next/server'
import { fail, ok, requireUserId } from '@/lib/server/http'
import { db } from '@/lib/server/tenant'

export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ownerId = await requireUserId()
  if (!ownerId) return fail('Authentication required.', 401)
  const s = await db()
  const { data: payment } = await s.from('payments').select('proof_path')
    .eq('id', (await params).id).eq('owner_id', ownerId).maybeSingle()
  if (!payment) return fail('Payment not found.', 404)
  if (!payment.proof_path) return fail('No payment proof has been attached.', 404)
  const { data, error } = await s.storage.from('tenant-uploads').createSignedUrl(payment.proof_path, 300)
  if (error || !data?.signedUrl) return fail('Unable to open payment proof.', 500)
  return ok({ url: data.signedUrl })
}
