import type { NextRequest } from 'next/server'
import { fail, ok } from '@/lib/server/http'
import { findTenantLink, requireTenantAccount, tenantDb } from '@/lib/server/tenant-auth'

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const account = await requireTenantAccount(request)
  if (!account) return fail('Please sign in again.', 401)

  const found = await findTenantLink(account.id, (await params).id)
  if (!found) return fail('This connection is not available.', 404)

  const { link, tenant } = found
  const readOnly = link.status === 'ended'
  const db = await tenantDb()

  let paymentsQuery = db.from('payments')
    .select('id,amount,method,ref,status,date,period,created_at')
    .eq('tenant_id', tenant.id).eq('owner_id', link.owner_id)
  if (readOnly && link.ended_at) paymentsQuery = paymentsQuery.lte('created_at', link.ended_at)

  let issuesQuery = db.from('issues').select('title,description,category,priority,status,date,assignee,created_at').eq('tenant_id', tenant.id).eq('owner_id', link.owner_id)\n  if (readOnly && link.ended_at) issuesQuery = issuesQuery.lte('created_at', link.ended_at)\n\n  let invoicesQuery = db.from('rent_invoices')
    .select('id,period,due_date,rent_minor,total_minor,currency,status,notes,created_at')
    .eq('tenant_id', tenant.id).eq('owner_id', link.owner_id)
    .in('status', ['issued', 'partially_paid', 'paid'])
  if (readOnly && link.ended_at) invoicesQuery = invoicesQuery.lte('created_at', link.ended_at)

  const [paymentsResult, invoicesResult, settingsResult] = await Promise.all([
    paymentsQuery.order('created_at', { ascending: false }),
    invoicesQuery.order('created_at', { ascending: false }),
    db.from('landlord_payment_settings')
      .select('collection_mode,destination_type,provider,account_name,account_number,instructions')
      .eq('owner_id', link.owner_id).maybeSingle(),
  ])

  if (paymentsResult.error || invoicesResult.error || settingsResult.error || issuesResult.error) {
    return fail('Unable to load your tenancy records.', 500)
  }

  const invoiceIds = (invoicesResult.data ?? []).map((invoice: any) => invoice.id)
  const [itemsResult, submissionsResult] = invoiceIds.length ? await Promise.all([
    db.from('rent_invoice_items').select('id,invoice_id,description,amount_minor,position')
      .in('invoice_id', invoiceIds).order('position'),
    db.from('invoice_payment_submissions')
      .select('id,invoice_id,amount_minor,status,method,transaction_reference,submitted_at')
      .in('invoice_id', invoiceIds),
  ]) : [{ data: [], error: null }, { data: [], error: null }]

  if (itemsResult.error || submissionsResult.error) return fail('Unable to load invoice details.', 500)

  const invoices = (invoicesResult.data ?? []).map((invoice: any) => {
    const submissions = (submissionsResult.data ?? []).filter((p: any) => p.invoice_id === invoice.id)
    const settledMinor = submissions.filter((p: any) => p.status === 'confirmed')
      .reduce((sum: number, p: any) => sum + Number(p.amount_minor), 0)
    const pendingMinor = submissions.filter((p: any) => p.status === 'pending')
      .reduce((sum: number, p: any) => sum + Number(p.amount_minor), 0)
    return {
      id: invoice.id,
      period: invoice.period,
      dueDate: invoice.due_date,
      currency: invoice.currency,
      rentMinor: Number(invoice.rent_minor),
      totalMinor: Number(invoice.total_minor),
      confirmedMinor: settledMinor,
      pendingMinor,
      remainingMinor: Math.max(0, Number(invoice.total_minor) - settledMinor),
      status: invoice.status,
      notes: invoice.notes,
      items: (itemsResult.data ?? []).filter((item: any) => item.invoice_id === invoice.id)
        .map((item: any) => ({ id: item.id, description: item.description, amountMinor: Number(item.amount_minor) })),
      payments: submissions.map((p: any) => ({
        id: p.id, amountMinor: Number(p.amount_minor), status: p.status,
        method: p.method, reference: p.transaction_reference, submittedAt: p.submitted_at,
      })),
    }
  })

  const currentInvoice = invoices.find((invoice: any) => invoice.status !== 'paid') ?? invoices[0] ?? null
  const period = new Date().toLocaleDateString('en-US', {
    month: 'long', year: 'numeric', timeZone: 'Africa/Lusaka',
  })
  const legacyPaid = (paymentsResult.data ?? [])
    .filter((p: any) => p.period === period && p.status === 'paid')
    .reduce((sum: number, p: any) => sum + Math.round(Number(p.amount) * 100), 0)

  return ok({
    readOnly,
    tenant: {
      name: tenant.name, email: tenant.email, phone: tenant.phone, unit: tenant.unit,
      property: tenant.property_name, rent: Number(tenant.rent),
      leaseStart: tenant.lease_start, leaseEnd: tenant.lease_end,
    },
    summary: readOnly ? null : currentInvoice ? {
      period: currentInvoice.period,
      confirmed: currentInvoice.confirmedMinor / 100,
      pending: currentInvoice.pendingMinor / 100,
      remaining: currentInvoice.remainingMinor / 100,
      total: currentInvoice.totalMinor / 100,
    } : {
      period, confirmed: legacyPaid / 100, pending: 0,
      remaining: Math.max(0, Number(tenant.rent) - legacyPaid / 100),
    },
    invoices,
    paymentDestination: settingsResult.data ?? null,
    payments: paymentsResult.data ?? [],
    issues: [],
    documents: [],
  })
}
