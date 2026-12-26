import type { NextRequest } from 'next/server'
import { fail, ok } from '@/lib/server/http'
import { db, findLink, requireAccount } from '@/lib/server/tenant'
import { notifyTenant } from '@/lib/server/tenant-features'

const money = (n: number) => Math.round(n * 100) / 100
const monthLabel = (d: Date) => d.toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'Africa/Lusaka' })
const monthStart = (d: Date) => new Date(d.getFullYear(), d.getMonth(), 1)

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const account = await requireAccount(request)
  if (!account) return fail('Please sign in again.', 401)
  const found = await findLink(account.id, (await params).id)
  if (!found) return fail('This connection is not available.', 404)
  const { link, tenant: t } = found
  const readOnly = link.status === 'ended'
  const s = await db()

  let pq = s.from('payments').select('id, amount, method, ref, status, date, period, created_at, proof_path, rejection_reason')
    .eq('tenant_id', t.id).eq('owner_id', link.owner_id)
  let iq = s.from('issues').select('id, title, description, category, priority, status, date, assignee, created_at, photo_path')
    .eq('tenant_id', t.id).eq('owner_id', link.owner_id)
  let dq = s.from('tenant_documents').select('id, title, document_type, storage_path, created_at')
    .eq('tenant_id', t.id).eq('owner_id', link.owner_id)
  if (readOnly) {
    pq = pq.lte('created_at', link.ended_at)
    iq = iq.lte('created_at', link.ended_at)
    dq = dq.lte('created_at', link.ended_at)
  }
  const [payments, issues, documents, termsResult] = await Promise.all([
    pq.order('created_at', { ascending: false }),
    iq.order('created_at', { ascending: false }),
    dq.order('created_at', { ascending: false }),
    s.from('tenant_rent_terms').select('due_day, grace_days, late_fee_amount, late_fee_type')
      .eq('tenant_id', t.id).eq('owner_id', link.owner_id).maybeSingle(),
  ])
  if (payments.error || issues.error || documents.error || termsResult.error) return fail('Unable to load your records.', 500)

  const signedPayments = await Promise.all((payments.data ?? []).map(async (p: any) => {
    const proofUrl = p.proof_path
      ? (await s.storage.from('tenant-uploads').createSignedUrl(p.proof_path, 300)).data?.signedUrl ?? null
      : null
    const { proof_path, ...rest } = p
    return { ...rest, proofUrl }
  }))
  const signedIssues = await Promise.all((issues.data ?? []).map(async (i: any) => {
    const photoUrl = i.photo_path
      ? (await s.storage.from('tenant-uploads').createSignedUrl(i.photo_path, 300)).data?.signedUrl ?? null
      : null
    const { photo_path, ...rest } = i
    return { ...rest, photoUrl }
  }))
  const signedDocuments = await Promise.all((documents.data ?? []).map(async (d: any) => {
    const { data } = await s.storage.from('tenant-documents').createSignedUrl(d.storage_path, 300)
    return { id: d.id, title: d.title, type: d.document_type, createdAt: d.created_at, url: data?.signedUrl ?? null }
  }))

  const period = monthLabel(new Date())
  const currentPaid = (payments.data ?? []).filter((p: any) => p.period === period && p.status === 'paid')
    .reduce((n: number, p: any) => n + Number(p.amount), 0)
  const confirmed = money(currentPaid)
  const pending = money((payments.data ?? []).filter((p: any) => p.period === period && p.status === 'pending')
    .reduce((n: number, p: any) => n + Number(p.amount), 0))

  const arrears: Array<{ period: string; amount: number; dueDate: string | null; lateFee: number }> = []
  const terms = termsResult.data
  const leaseStart = new Date(`${t.lease_start}T00:00:00`)
  const now = new Date()
  if (!readOnly && Number.isFinite(leaseStart.getTime())) {
    const cursor = monthStart(leaseStart)
    const leaseEndDate = new Date(\`${t.lease_end}T00:00:00\`)
    const effectiveEnd = Number.isFinite(leaseEndDate.getTime()) && leaseEndDate < now ? leaseEndDate : now
    const end = monthStart(effectiveEnd)
    while (cursor <= end && arrears.length < 36) {
      const label = monthLabel(cursor)
      const paid = money((payments.data ?? []).filter((p: any) => p.period === label && p.status === 'paid')
        .reduce((n: number, p: any) => n + Number(p.amount), 0))
      const balance = money(Math.max(0, Number(t.rent) - paid))
      if (balance > 0) {
        let dueDate: Date | null = null
        let lateFee = 0
        if (terms?.due_day) {
          dueDate = new Date(cursor.getFullYear(), cursor.getMonth(), Number(terms.due_day) + Number(terms.grace_days ?? 0))
          if (now > dueDate && terms.late_fee_amount != null) {
            lateFee = terms.late_fee_type === 'percentage'
              ? money(balance * Number(terms.late_fee_amount) / 100)
              : money(Number(terms.late_fee_amount))
          }
        }
        arrears.push({ period: label, amount: balance, dueDate: dueDate?.toISOString().slice(0, 10) ?? null, lateFee })
      }
      cursor.setMonth(cursor.getMonth() + 1)
    }
  }

  const currentArrear = arrears.find(item => item.period === period)
  if (!readOnly && currentArrear?.dueDate && currentArrear.amount > 0) {
    const due = new Date(`${currentArrear.dueDate}T00:00:00`)
    const reminderWindow = new Date(due.getTime() - 3 * 24 * 60 * 60 * 1000)
    if (now >= reminderWindow) {
      const overdue = now > due
      try {
        await notifyTenant(
          account.id, link.id, 'rent',
          overdue ? 'Rent payment overdue' : 'Rent payment due soon',
          overdue
            ? `Your ${period} rent balance is K${currentArrear.amount.toFixed(2)}. Please contact your landlord if you have already paid.`
            : `Your ${period} rent balance of K${currentArrear.amount.toFixed(2)} is due by ${currentArrear.dueDate}.`,
          `rent:${t.id}:${period}:due`,
        )
      } catch (error) { console.error('Tenant rent reminder failed', error) }
    }
  }

  return ok({
    readOnly,
    summary: readOnly ? null : {
      period, confirmed, pending, remaining: money(Math.max(0, Number(t.rent) - confirmed)),
      arrears, arrearsTotal: money(arrears.reduce((n, item) => n + item.amount, 0)),
      lateFeesTotal: money(arrears.reduce((n, item) => n + item.lateFee, 0)),
      rentDueDay: terms?.due_day ?? null,
      graceDays: terms?.grace_days ?? null,
    },
    tenant: { name: t.name, email: t.email, phone: t.phone, unit: t.unit, property: t.property_name, rent: Number(t.rent), leaseStart: t.lease_start, leaseEnd: t.lease_end },
    payments: signedPayments,
    issues: signedIssues,
    documents: signedDocuments,
  })
}
