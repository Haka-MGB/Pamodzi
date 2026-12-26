import type { NextRequest } from 'next/server'
import { fail, ok, requireUserId } from '@/lib/server/http'
import { db } from '@/lib/server/tenant'

export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ownerId = await requireUserId()
  if (!ownerId) return fail('Authentication required.', 401)
  const s = await db()
  const { data: issue } = await s.from('issues').select('photo_path').eq('id', (await params).id).eq('owner_id', ownerId).maybeSingle()
  if (!issue) return fail('Issue not found.', 404)
  if (!issue.photo_path) return fail('No repair photo has been attached.', 404)
  const { data, error } = await s.storage.from('tenant-uploads').createSignedUrl(issue.photo_path, 300)
  if (error || !data?.signedUrl) return fail('Unable to open repair photo.', 500)
  return ok({ url: data.signedUrl })
}
