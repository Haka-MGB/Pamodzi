import crypto from 'crypto'
import type { NextRequest } from 'next/server'
import { fail, ok } from '@/lib/server/http'
import { db, findLink, requireAccount } from '@/lib/server/tenant'

const MIME_EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string; issueId: string }> }) {
  const account = await requireAccount(request)
  if (!account) return fail('Please sign in again.', 401)
  const { id, issueId } = await params
  const found = await findLink(account.id, id)
  if (!found || found.link.status !== 'approved') return fail('You cannot attach a photo to this tenancy.', 403)
  const contentLength = Number(request.headers.get('content-length') ?? 0)
  if (contentLength > 5.5 * 1024 * 1024) return fail('Upload must be no larger than 5 MB.')
  let form: FormData
  try { form = await request.formData() } catch { return fail('Choose a valid image.') }
  const file = form.get('file')
  if (!(file instanceof File) || file.size < 1 || file.size > 5 * 1024 * 1024 || !MIME_EXT[file.type]) {
    return fail('Upload a JPG, PNG or WebP image up to 5 MB.')
  }
  const s = await db()
  const { data: issue } = await s.from('issues').select('id').eq('id', issueId)
    .eq('tenant_id', found.tenant.id).eq('owner_id', found.tenant.owner_id).maybeSingle()
  if (!issue) return fail('Repair request not found.', 404)
  const path = `${found.tenant.owner_id}/${found.tenant.id}/issues/${issueId}-${crypto.randomUUID()}.${MIME_EXT[file.type]}`
  const { error: uploadError } = await s.storage.from('tenant-uploads').upload(path, await file.arrayBuffer(), { contentType: file.type, upsert: false })
  if (uploadError) return fail('Unable to upload repair photo.', 500)
  const { error } = await s.from('issues').update({ photo_path: path, updated_at: new Date().toISOString() })
    .eq('id', issueId).eq('tenant_id', found.tenant.id).eq('owner_id', found.tenant.owner_id)
  if (error) {
    await s.storage.from('tenant-uploads').remove([path])
    return fail('Unable to save repair photo.', 500)
  }
  return ok({ success: true }, { status: 201 })
}
