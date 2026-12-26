import type { NextRequest } from 'next/server'
import { fail, ok } from '@/lib/server/http'
import { db, findLink, requireAccount } from '@/lib/server/tenant'

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const account = await requireAccount(request)
  if (!account) return fail('Please sign in again.', 401)
  const found = await findLink(account.id, (await params).id)
  if (!found) return fail('This connection is not available.', 404)
  const { link, tenant: t } = found
  const readOnly = link.status === 'ended'

  const s = await db()
  let pq = s.from('payments').select('amount, method, ref, status, date, period').eq('tenant_id', t.id).eq('owner_id', link.owner_id)
  let iq = s.from('issues').select('title, description, category, priority, status, date, assignee').eq('tenant_id', t.id).eq('owner_id', link.owner_id)
  // After moving out, show only records that existed up to that day.
  if (readOnly) { pq = pq.lte('created_at', link.ended_at); iq = iq.lte('created_at', link.ended_at) }
  const [payments, issues] = await Promise.all([pq.order('created_at', { ascending: false }), iq.order('created_at', { ascending: false })])
  if (payments.error || issues.error) return fail('Unable to load your records.', 500)

  const period = new Date().toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'Africa/Lusaka' })
  const sum = (status: string) => (payments.data as any[]).filter(x => x.period === period && x.status === status)
    .reduce((n, x) => n + Math.round(Number(x.amount) * 100), 0) / 100
  const confirmed = sum('paid')
  return ok({
    readOnly,
    summary: readOnly ? null : { period, confirmed, pending: sum('pending'), remaining: Math.max(0, Math.round((Number(t.rent) - confirmed) * 100) / 100) },
    tenant: { name: t.name, email: t.email, phone: t.phone, unit: t.unit, property: t.property_name, rent: Number(t.rent), leaseStart: t.lease_start, leaseEnd: t.lease_end },
    payments: payments.data,
    issues: issues.data,
  })
}
