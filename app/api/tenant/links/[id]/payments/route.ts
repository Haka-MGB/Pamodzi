import crypto from 'crypto'
import type { NextRequest } from 'next/server'
import { fail, ok, readJson } from '@/lib/server/http'
import { db, findLink, requireAccount, today } from '@/lib/server/tenant'
import { cleanText } from '@/lib/server/validation'

const METHODS = ['Airtel Money', 'MTN MoMo', 'Bank Transfer', 'Direct Deposit', 'Cash']

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const account = await requireAccount(request)
  if (!account) return fail('Please sign in again.', 401)
  const found = await findLink(account.id, (await params).id)
  if (!found || found.link.status !== 'approved') return fail('You cannot submit payments for this tenancy.', 403)
  const t = found.tenant

  const b = await readJson<Record<string, unknown>>(request)
  const amount = Math.round(Number(b?.amount) * 100) / 100
  const method = cleanText(b?.method, 60)
  const period = cleanText(b?.period, 40)
  const txn = cleanText(b?.transactionId, 40).replace(/\s+/g, '').toUpperCase()
  if (!(amount > 0 && amount <= 1_000_000) || !METHODS.includes(method) || !/^[A-Z][a-z]+ \d{4}$/.test(period)) return fail('Check the payment details.')
  if (method !== 'Cash' && !/^[A-Z0-9./-]{4,}$/.test(txn)) return fail('Enter the transaction ID from your receipt or SMS.')

  const s = await db()
  if (txn) {
    // Also catches IDs on payments that were recorded before this table existed.
    const { data: rows, error } = await s.from('payments').select('ref').eq('owner_id', t.owner_id)
    if (error) return fail('Unable to check for duplicates.', 500)
    if (rows.some((r: { ref: string }) => r.ref.toUpperCase().endsWith(` TX:${txn}`))) return fail('That transaction ID was already submitted.', 409)
    const reserved = await s.from('tenant_payment_txns').insert({ owner_id: t.owner_id, txn })
    if (reserved.error) return reserved.error.code === '23505' ? fail('That transaction ID was already submitted.', 409) : fail('Unable to submit payment.', 500)
  } else {
    const same = await s.from('payments').select('id').eq('tenant_id', t.id).eq('status', 'pending')
      .eq('amount', amount).eq('method', method).eq('period', period).limit(1)
    if (same.error) return fail('Unable to check for duplicates.', 500)
    if (same.data.length) return fail('An identical payment is already awaiting confirmation.', 409)
  }

  const now = new Date().toISOString()
  const code = `PM-${crypto.randomBytes(5).toString('hex').toUpperCase()}`
  const paymentId = `pay_${crypto.randomUUID()}`
  const { error } = await s.from('payments').insert({
    id: paymentId, owner_id: t.owner_id, tenant_id: t.id, tenant: t.name,
    unit: `${t.unit} · ${t.property_name}`, amount, method, ref: txn ? `${code} TX:${txn}` : code,
    status: 'pending', date: today(), period, created_at: now, updated_at: now,
  })
  if (error) {
    if (txn) await s.from('tenant_payment_txns').delete().eq('owner_id', t.owner_id).eq('txn', txn)
    return fail('Unable to submit payment.', 500)
  }
  const { error: notificationError } = await s.from('notifications').insert({
    id: `n_${crypto.randomUUID()}`, owner_id: t.owner_id, type: 'info',
    title: 'Tenant submitted a payment',
    message: `${t.name} submitted K${amount.toFixed(2)} for ${period}.`,
    time: 'Just now', read: false, link: '/payments',
    created_at: now, updated_at: now,
  })
  if (notificationError) console.error('Landlord payment notification failed', notificationError)
  return ok({ success: true, paymentId }, { status: 201 })
}
