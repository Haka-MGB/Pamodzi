import crypto from 'crypto'
import type { NextRequest } from 'next/server'
import { fail, ok } from '@/lib/server/http'
import { db, findLink, requireAccount } from '@/lib/server/tenant'

const MIME_EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'application/pdf': 'pdf' }

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string; paymentId: string }> }) {
  const account = await requireAccount(request)
  if (!account) return fail('Please sign in again.', 401)
  const { id, paymentId } = await params
  const found = await findLink(account.id, id)
  if (!found || found.link.status !== 'approved') return fail('You cannot attach proof to this tenancy.', 403)
  const contentLength = Number(request.headers.get('content-length') ?? 0)
  if (contentLength > 5.5 * 1024 * 1024) return fail('Upload must be no larger than 5 MB.')
  let form: FormData
  try { form = await request.formData() } catch { return fail('Choose a valid file.') }
  const file = form.get('file')
  if (!(file instanceof File) || file.size < 1 || file.size > 5 * 1024 * 1024 || !MIME_EXT[file.type]) {
    return fail('Upload a JPG, PNG, WebP or PDF file up to 5 MB.')
  }
  const s = await db()
  const { data: payment } = await s.from('payments').select('id, status')
    .eq('id', paymentId).eq('tenant_id', found.tenant.id).eq('owner_id', found.tenant.owner_id).maybeSingle()
  if (!payment || payment.status !== 'pending') return fail('Only pending payments can receive proof.', 409)
  const path = `${found.tenant.owner_id}/${found.tenant.id}/payments/${paymentId}-${crypto.randomUUID()}.${MIME_EXT[file.type]}`
  const { error: uploadError } = await s.storage.from('tenant-uploads').upload(path, await file.arrayBuffer(), { contentType: file.type, upsert: false })
  if (uploadError) return fail('Unable to upload payment proof.', 500)
  const { error } = await s.from('payments').update({ proof_path: path, updated_at: new Date().toISOString() })
    .eq('id', paymentId).eq('tenant_id', found.tenant.id).eq('owner_id', found.tenant.owner_id)
  if (error) {
    await s.storage.from('tenant-uploads').remove([path])
    return fail('Unable to save payment proof.', 500)
  }
  const now = new Date().toISOString()
  const { error: notificationError } = await s.from('notifications').insert({
    id: `n_${crypto.randomUUID()}`, owner_id: found.tenant.owner_id, type: 'info',
    title: 'Tenant attached payment proof',
    message: `${found.tenant.name} uploaded proof for a pending payment.`,
    time: 'Just now', read: false, link: '/payments',
    created_at: now, updated_at: now,
  })
  if (notificationError) console.error('Landlord proof notification failed', notificationError)
  return ok({ success: true }, { status: 201 })
}
