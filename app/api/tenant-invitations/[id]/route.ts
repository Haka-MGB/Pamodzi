import type { NextRequest } from 'next/server'
import { fail, ok, requireSameOrigin, requireUserId } from '@/lib/server/http'
import { db } from '@/lib/server/tenant'

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!requireSameOrigin(request)) return fail('Invalid request origin.', 403)
  const ownerId = await requireUserId()
  if (!ownerId) return fail('Authentication required.', 401)
  const id = (await params).id
  const s = await db()
  const { data, error } = await s.from('tenant_invitations')
    .update({ revoked_at: new Date().toISOString() })
    .eq('id', id).eq('owner_id', ownerId).is('revoked_at', null)
    .select('id')
  if (error) return fail('Unable to revoke invitation.', 500)
  return data?.length ? ok({ success: true }) : fail('Invitation not found or already revoked.', 404)
}
