import type { NextRequest } from 'next/server'
import { fail, ok } from '@/lib/server/http'
import { requireTenantAccount, tenantDb } from '@/lib/server/tenant-auth'

export async function GET(request: NextRequest) {
  const account = await requireTenantAccount(request)
  if (!account) return fail('Please sign in again.', 401)
  const db = await tenantDb()
  const { data: links, error } = await db.from('tenant_links')
    .select('id,status,owner_id,tenant_id,created_at,ended_at')
    .eq('account_id', account.id).order('created_at', { ascending: false })
  if (error) return fail('Unable to load your account.', 500)
  const result = await Promise.all((links ?? []).map(async (link: any) => {
    const { data: owner } = await db.from('users').select('name,company').eq('id', link.owner_id).maybeSingle()
    const { data: tenant } = link.tenant_id
      ? await db.from('tenants').select('unit,property_name').eq('id', link.tenant_id).maybeSingle()
      : { data: null }
    return {
      id: link.id, status: link.status,
      landlord: owner?.company || owner?.name || 'Landlord',
      unit: tenant?.unit ?? '', property: tenant?.property_name ?? '',
    }
  }))
  return ok({
    account: { name: account.name, email: account.email, phone: account.phone },
    links: result,
  })
}
