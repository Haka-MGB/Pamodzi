import { fail, ok, requireUserId } from '@/lib/server/http'
import { db } from '@/lib/server/tenant'

// Requests and connections for the signed-in landlord.
export async function GET() {
  const userId = await requireUserId()
  if (!userId) return fail('Authentication required.', 401)
  const s = await db()
  const { data: links, error } = await s.from('tenant_links').select('id, status, tenant_id, account_id, requested_at')
    .eq('owner_id', userId).order('requested_at', { ascending: false })
  if (error) return fail('Unable to load requests.', 500)
  const result = await Promise.all((links as any[]).map(async l => {
    const { data: a } = await s.from('tenant_accounts').select('name, email, phone').eq('id', l.account_id).maybeSingle()
    return { id: l.id, status: l.status, tenantId: l.tenant_id, requestedAt: l.requested_at, account: a }
  }))
  return ok({ links: result })
}
