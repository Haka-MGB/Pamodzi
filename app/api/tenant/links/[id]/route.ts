import type { NextRequest } from 'next/server'
import { fail, ok } from '@/lib/server/http'
import { db, findLink, requireAccount } from '@/lib/server/tenant'
import { notifyTenant } from '@/lib/server/tenant-features'
import { loadTenantDestinations, loadTenantInvoices, periodLabel } from '@/lib/server/invoices'

const money = (n: number) => Math.round(n * 100) / 100
const monthStart = (d: Date) => new Date(d.getFullYear(), d.getMonth(), 1)

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const account = await requireAccount(request)
  if (!account) return fail('Please sign in again.', 401)
  const found = await findLink(account.id, (await params).id)
  if (!found) return fail('This connection is not available.', 404)
  const { link, tenant: t } = found
  const readOnly = link.status === 'ended'
  const s = await db()

  // Historic ledger, repairs and lease documents keep flowing from the same
  // tables the review found empty on the draft branch.
  let paymentsQuery = s.from('payments')
    .select('id, amount, method, ref, status, date, period, created_at, invoice_id, confirmed_amount, rejection_reason, proof_path')
    .eq('tenant_id', t.id).eq('owner_id', link.owner_id)
  let issuesQuery = s.from('issues')
    .select('id, title, description, category, priority, status, date, assignee, created_at, photo_path')
    .eq('tenant_id', t.id).eq('owner_id', link.owner_id)
  let documentsQuery = s.from('tenant_documents')
    .select('id, title, document_type, storage_path, created_at')
    .eq('tenant_id', t.id).eq('owner_id', link.owner_id)
  if (readOnly && link.ended_at) {
    paymentsQuery = paymentsQuery.lte('created_at', link.ended_at)
    issuesQuery = issuesQuery.lte('created_at', link.ended_at)
    documentsQuery = documentsQuery.lte('created_at', link.ended_at)
  }
  const [payments, issues, documents, termsResult, invoicesResult, destinationsResult] = await Promise.all([
    paymentsQuery.order('created_at', { ascending: false }),
    issuesQuery.order('created_at', { ascending: false }),
    documentsQuery.order('created_at', { ascending: false }),
    s.from('tenant_rent_terms').select('due_day, grace_days, late_fee_amount, late_fee_type')
      .eq('tenant_id', t.id).eq('owner_id', link.owner_id).maybeSingle(),
    loadTenantInvoices(s, link.owner_id, t.id),
    loadTenantDestinations(s, link.owner_id),
  ])
  if (payments.error || issues.error || documents.error || termsResult.error) {
    return fail('Unable to load your records.', 500)
  }
  const invoices = invoicesResult.filter(invoice => !readOnly || new Date(invoice.issueDate ?? 0) <= new Date(link.ended_at ?? 0))

  const signedPayments = await Promise.all((payments.data ?? []).map(async (p: any) => {
    const proofUrl = p.proof_path
      ? (await s.storage.from('tenant-uploads').createSignedUrl(p.proof_path, 300)).data?.signedUrl ?? null
      : null
    const { proof_path, invoice_id, confirmed_amount, rejection_reason, ...rest } = p
    return {
      ...rest,
      invoiceId: invoice_id ?? undefined,
      confirmedAmount: confirmed_amount ?? undefined,
      rejectionReason: rejection_reason ?? undefined,
      proofUrl,
    }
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

  const period = periodLabel()
  const currentInvoice = invoices.find(invoice => invoice.period === period && invoice.status !== 'cancelled') ?? null

  // Arrears: invoice periods use invoice balances and recorded late fees; older
  // periods without an invoice fall back to the ledger calculation.
  const terms = termsResult.data
  const legacyArrears: Array<{ period: string; amount: number; dueDate: string | null; lateFee: number }> = []
  const leaseStart = new Date(`${t.lease_start}T00:00:00`)
  const now = new Date()
  if (!readOnly && Number.isFinite(leaseStart.getTime())) {
    const cursor = monthStart(leaseStart)
    const leaseEndDate = new Date(`${t.lease_end}T00:00:00`)
    const effectiveEnd = Number.isFinite(leaseEndDate.getTime()) && leaseEndDate < now ? leaseEndDate : now
    const end = monthStart(effectiveEnd)
    while (cursor <= end && legacyArrears.length < 240) {
      const label = periodLabel(cursor)
      if (!invoices.some(invoice => invoice.period === label)) {
        const paid = money((payments.data ?? []).filter((p: any) => p.period === label && p.status === 'paid')
          .reduce((n: number, p: any) => n + Number(p.confirmed_amount ?? p.amount), 0))
        const balance = money(Math.max(0, Number(t.rent) - paid))
        if (balance > 0) {
          let dueDate: string | null = null
          let lateFee = 0
          if (terms?.due_day) {
            const due = new Date(cursor.getFullYear(), cursor.getMonth(), Number(terms.due_day) + Number(terms.grace_days ?? 0))
            dueDate = due.toISOString().slice(0, 10)
            if (now > due && terms.late_fee_amount != null) {
              lateFee = terms.late_fee_type === 'percentage'
                ? money(balance * Number(terms.late_fee_amount) / 100)
                : money(Number(terms.late_fee_amount))
            }
          }
          legacyArrears.push({ period: label, amount: balance, dueDate, lateFee })
        }
      }
      cursor.setMonth(cursor.getMonth() + 1)
    }
  }
  const invoiceArrears = invoices
    .filter(invoice => invoice.remainingAmount > 0 && invoice.status !== 'cancelled')
    .map(invoice => ({ period: invoice.period, amount: invoice.remainingAmount, dueDate: invoice.dueDate, lateFee: invoice.lateFeeAmount }))
  const arrears = [...legacyArrears, ...invoiceArrears]
    .filter((entry, index, list) => list.findIndex(other => other.period === entry.period) === index)
    .sort((a, b) => a.period.localeCompare(b.period))

  // Summary prefers the issued invoice; the ledger fallback keeps older tenants
  // working before their landlord adopts invoices.
  const legacyPaid = money((payments.data ?? [])
    .filter((p: any) => p.period === period && p.status === 'paid')
    .reduce((n: number, p: any) => n + Number(p.confirmed_amount ?? p.amount), 0))
  const summary = readOnly ? null : currentInvoice ? {
    period,
    total: currentInvoice.totalAmount,
    confirmed: currentInvoice.confirmedAmount,
    pending: currentInvoice.pendingAmount,
    remaining: currentInvoice.remainingAmount,
    availableToSubmit: currentInvoice.availableToSubmit,
    arrears,
    arrearsTotal: money(arrears.reduce((n, item) => n + item.amount, 0)),
    lateFeesTotal: money(arrears.reduce((n, item) => n + item.lateFee, 0)),
    rentDueDay: terms?.due_day ?? null,
    graceDays: terms?.grace_days ?? null,
  } : {
    period,
    confirmed: legacyPaid,
    pending: money((payments.data ?? []).filter((p: any) => p.period === period && p.status === 'pending')
      .reduce((n: number, p: any) => n + Number(p.amount), 0)),
    remaining: money(Math.max(0, Number(t.rent) - legacyPaid)),
    availableToSubmit: money(Math.max(0, Number(t.rent) - legacyPaid)),
    arrears,
    arrearsTotal: money(arrears.reduce((n, item) => n + item.amount, 0)),
    lateFeesTotal: money(arrears.reduce((n, item) => n + item.lateFee, 0)),
    rentDueDay: terms?.due_day ?? null,
    graceDays: terms?.grace_days ?? null,
  }

  // Rent reminders only run for tenants whose landlord has not issued an
  // invoice for the current period; the invoice path has its own notifications.
  if (!readOnly && !currentInvoice) {
    const currentArrear = arrears.find(item => item.period === period)
    if (currentArrear?.dueDate && currentArrear.amount > 0) {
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
  }

  return ok({
    readOnly,
    summary,
    tenant: {
      name: t.name, email: t.email, phone: t.phone, unit: t.unit,
      property: t.property_name, rent: Number(t.rent),
      leaseStart: t.lease_start, leaseEnd: t.lease_end,
    },
    invoices,
    paymentDestinations: destinationsResult,
    paymentDestination: destinationsResult[0] ?? null,
    payments: signedPayments,
    issues: signedIssues,
    documents: signedDocuments,
  })
}
