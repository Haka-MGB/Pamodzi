import type { NextRequest } from 'next/server'
import { fail, ok } from '@/lib/server/http'
import { db, requireAccount } from '@/lib/server/tenant'

export async function GET(request: NextRequest) {
  const account = await requireAccount(request)
  if (!account) return fail('Please sign in again.', 401)
  const s = await db()
  const { data: links, error } = await s.from('tenant_links').select('id, status, owner_id, tenant_id').eq('account_id', account.id).order('requested_at', { ascending: false })
  if (error) return fail('Unable to load your account.', 500)

  const result = await Promise.all((links as any[]).map(async l => {
    const { data: owner } = await s.from('users').select('name, company').eq('id', l.owner_id).maybeSingle()
    const usable = l.status === 'approved' || l.status === 'ended'
    const { data: t } = usable ? await s.from('tenants').select('unit, property_name').eq('id', l.tenant_id).maybeSingle() : { data: null }
    return { id: l.id, status: l.status, landlord: owner?.company || owner?.name || 'Landlord', unit: t?.unit ?? '', property: t?.property_name ?? '' }
  }))
  return ok({ account: { name: account.name, email: account.email, phone: account.phone }, links: result })
}
