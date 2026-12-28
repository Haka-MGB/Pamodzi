// End-to-end check of the tenant API. Creates test accounts, so run it only
// against a disposable database:  BASE_URL=http://localhost:3000 node tests/integration/tenant-flow.mjs
import assert from 'node:assert/strict'

const BASE = process.env.BASE_URL || 'http://localhost:3000'
const run = Date.now().toString(36)
let ip = 0
let failures = 0

async function call(method, path, { body, cookie, token, origin = true } = {}) {
  const res = await fetch(BASE + path, {
    method,
    headers: {
      'x-real-ip': `10.0.${Math.floor(++ip / 250)}.${ip % 250}`,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(cookie ? { Cookie: cookie } : {}),
      ...(cookie && origin ? { Origin: BASE } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  })
  const data = await res.json().catch(() => null)
  return { status: res.status, data, cookie: res.headers.get('set-cookie')?.split(';')[0] }
}

async function check(name, fn) {
  try { await fn(); console.log('PASS', name) }
  catch (e) { failures++; console.log('FAIL', name, '-', e.message) }
}
const is = (r, status) => assert.equal(r.status, status, `got ${r.status} ${JSON.stringify(r.data)}`)

async function landlord(label, nrc) {
  const r = await call('POST', '/api/auth/register', { cookie: 'x=1', body: { name: `Landlord ${label}`, company: `${label} Homes`, phone: '0977000000', email: `ll-${label}-${run}@example.com`, password: 'password123' } })
  is(r, 201)
  const cookie = r.cookie
  const property = await call('POST', '/api/properties', { cookie, body: { name: `${label} Court`, location: 'Kabwe', type: 'Residential', totalUnits: 4 } })
  is(property, 201)
  const records = []
  for (const n of [1, 2]) {
    const unit = await call('POST', '/api/units', { cookie, body: { propertyId: property.data.id, unitName: `${label}${n}`, rentAmount: 1500, status: 'vacant' } })
    is(unit, 201)
    const tenant = await call('POST', '/api/tenants', { cookie, body: { name: `Tenant ${label}${n}`, unit: `${label}${n}`, unitId: unit.data.id, propertyId: property.data.id, propertyName: `${label} Court`, rent: 1500, sex: 'female', nrc: `${nrc}${n}/10/1`, email: '', phone: '', status: 'active', leaseStart: '2026-01-01', leaseEnd: '2027-01-01' } })
    is(tenant, 201)
    records.push(tenant.data.id)
  }
  const code = await call('GET', '/api/landlord/code', { cookie })
  is(code, 200)
  return { cookie, records, code: code.data.code }
}

const account = async label => {
  const email = `t-${label}-${run}@example.com`
  const r = await call('POST', '/api/tenant/register', { body: { name: `App ${label}`, email, phone: '', password: 'password123' } })
  is(r, 201)
  if (!r.data.token) throw new Error('register returned no token; run this flow against a disposable deployment with PAMODZI_AUTO_VERIFY_ACCOUNTS=true')
  return { email, token: r.data.token }
}
const me = token => call('GET', '/api/tenant/me', { token })
const requests = async l => (await call('GET', '/api/tenant-links', { cookie: l.cookie })).data.links
const decide = (l, id, body) => call('PATCH', `/api/tenant-links/${id}`, { cookie: l.cookie, body })

const A = await landlord('A', '11111')
const B = await landlord('B', '22222')
const ann = await account('ann')
const bob = await account('bob')
let annA, annB, bobA

await check('landlord code is 8 characters and stable', async () => {
  assert.match(A.code, /^[A-HJ-NP-Z2-9]{8}$/)
  assert.equal((await call('GET', '/api/landlord/code', { cookie: A.cookie })).data.code, A.code)
})
await check('duplicate email and short password are refused', async () => {
  is(await call('POST', '/api/tenant/register', { body: { name: 'Again', email: ann.email, password: 'password123' } }), 409)
  is(await call('POST', '/api/tenant/register', { body: { name: 'Short', email: `s-${run}@x.co`, password: 'abc' } }), 400)
})
await check('login works; wrong password refused; sixth attempt limited', async () => {
  is(await call('POST', '/api/tenant/login', { body: { email: ann.email, password: 'password123' } }), 200)
  for (let i = 0; i < 4; i++) is(await call('POST', '/api/tenant/login', { body: { email: ann.email, password: 'wrong' } }), 401)
  is(await call('POST', '/api/tenant/login', { body: { email: ann.email, password: 'password123' } }), 429)
})
await check('missing and tampered tokens are refused', async () => {
  is(await me(undefined), 401)
  is(await me(ann.token.slice(0, -3) + 'abc'), 401)
})
await check('tenant token does not work on landlord routes', async () => {
  is(await call('GET', '/api/tenant-links', { token: ann.token }), 401)
  is(await call('GET', '/api/tenant-links', { cookie: `pamodzi_session=${ann.token}` }), 401)
})
await check('landlord cookie does not work on tenant routes', async () => {
  is(await call('GET', '/api/tenant/me', { cookie: A.cookie }), 401)
})
await check('connect creates a pending request with no records', async () => {
  is(await call('POST', '/api/tenant/connect', { token: ann.token, body: { code: 'ZZZZZZZZ' } }), 404)
  is(await call('POST', '/api/tenant/connect', { token: ann.token, body: { code: A.code.toLowerCase() } }), 201)
  is(await call('POST', '/api/tenant/connect', { token: ann.token, body: { code: A.code } }), 409)
  const link = (await me(ann.token)).data.links[0]
  assert.equal(link.status, 'pending'); assert.equal(link.unit, '')
  annA = link.id
  is(await call('GET', `/api/tenant/links/${annA}`, { token: ann.token }), 404)
  is(await call('POST', `/api/tenant/links/${annA}/payments`, { token: ann.token, body: {} }), 403)
})
await check("another landlord cannot see or decide the request", async () => {
  assert.equal((await requests(B)).length, 0)
  is(await decide(B, annA, { action: 'approve', tenantId: B.records[0] }), 409)
  is(await decide(A, annA, { action: 'approve', tenantId: B.records[0] }), 404)
})
await check('cross-site approval is refused', async () => {
  is(await call('PATCH', `/api/tenant-links/${annA}`, { cookie: A.cookie, origin: false, body: { action: 'reject' } }), 403)
})
await check('approval opens that tenancy', async () => {
  is(await decide(A, annA, { action: 'approve', tenantId: A.records[0] }), 200)
  const r = await call('GET', `/api/tenant/links/${annA}`, { token: ann.token })
  is(r, 200)
  assert.equal(r.data.tenant.unit, 'A1'); assert.equal(r.data.tenant.rent, 1500)
  assert.equal(r.data.summary.remaining, 1500); assert.equal(r.data.readOnly, false)
})
await check('one tenant record cannot be connected twice', async () => {
  is(await call('POST', '/api/tenant/connect', { token: bob.token, body: { code: A.code } }), 201)
  bobA = (await me(bob.token)).data.links[0].id
  is(await decide(A, bobA, { action: 'approve', tenantId: A.records[0] }), 409)
  is(await decide(A, bobA, { action: 'approve', tenantId: A.records[1] }), 200)
})
await check("one account cannot reach another's tenancy", async () => {
  is(await call('GET', `/api/tenant/links/${annA}`, { token: bob.token }), 404)
  is(await call('POST', `/api/tenant/links/${annA}/issues`, { token: bob.token, body: { title: 'x', priority: 'low' } }), 403)
})

const period = new Date().toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'Africa/Lusaka' })
const pay = (who, link, extra) => call('POST', `/api/tenant/links/${link}/payments`, { token: who.token, body: { amount: 500, method: 'Airtel Money', period, transactionId: `TX${run}1`, ...extra } })
const landlordData = async l => (await call('GET', '/api/app-data', { cookie: l.cookie })).data

await check('payment is pending even if the app claims otherwise', async () => {
  is(await pay(ann, annA, { status: 'paid' }), 201)
  const d = (await call('GET', `/api/tenant/links/${annA}`, { token: ann.token })).data
  assert.equal(d.payments[0].status, 'pending'); assert.equal(d.summary.pending, 500); assert.equal(d.summary.remaining, 1500)
})
await check('duplicate transaction ID is refused, also when sent together', async () => {
  is(await pay(ann, annA, {}), 409)
  is(await pay(bob, bobA, {}), 409)
  const both = await Promise.all([pay(ann, annA, { transactionId: `RACE${run}` }), pay(bob, bobA, { transactionId: `RACE${run}` })])
  assert.deepEqual(both.map(r => r.status).sort(), [201, 409])
})
await check('identical pending cash payment is refused', async () => {
  is(await pay(ann, annA, { method: 'Cash', transactionId: '', amount: 100 }), 201)
  is(await pay(ann, annA, { method: 'Cash', transactionId: '', amount: 100 }), 409)
})
await check('bad amounts are refused', async () => {
  for (const amount of [0, -5, 2_000_000, 'abc']) is(await pay(ann, annA, { amount, transactionId: `BAD${run}` }), 400)
})
await check('landlord sees and confirms the payment; tenant sees it confirmed', async () => {
  const p = (await landlordData(A)).payments.find(x => x.ref.endsWith(`TX:TX${run}1`.toUpperCase()))
  assert.ok(p, 'payment not in landlord data'); assert.equal(p.status, 'pending')
  is(await call('PATCH', `/api/payments/${p.id}/confirm`, { cookie: A.cookie }), 200)
  const d = (await call('GET', `/api/tenant/links/${annA}`, { token: ann.token })).data
  assert.equal(d.summary.confirmed, 500); assert.equal(d.summary.remaining, 1000)
})

// ─── Invoice flow ──────────────────────────────────────────────────────────
const invoiceTenantId = () => A.records[1]
let invoiceId = null
await check('rent terms can be configured for recurring invoicing', async () => {
  is(await call('PATCH', `/api/tenants/${invoiceTenantId()}/rent-terms`, { cookie: A.cookie, body: { dueDay: 5, graceDays: 2, lateFeeAmount: null, lateFeeType: null } }), 200)
})
await check('invoice rent line must match the tenant rent and totals are server-side', async () => {
  const bad = await call('POST', '/api/invoices', { cookie: A.cookie, body: { tenantId: invoiceTenantId(), period, items: [{ description: 'Monthly rent', amountMinor: 140000 }] } })
  is(bad, 422)
  const noTotal = await call('POST', '/api/invoices', { cookie: A.cookie, body: { tenantId: invoiceTenantId(), period, totalMinor: 1, items: [{ description: 'Monthly rent', amountMinor: 150000 }, { description: 'Water', amountMinor: 20000 }] } })
  is(noTotal, 201)
  invoiceId = noTotal.data.invoiceId
  assert.equal(noTotal.data.totalMinor, 170000)
  is(await call('POST', '/api/invoices', { cookie: A.cookie, body: { tenantId: invoiceTenantId(), period, items: [{ description: 'Monthly rent', amountMinor: 150000 }] } }), 409)
})
await check('landlord payment destinations validate Zambian numbers', async () => {
  is(await call('POST', '/api/payment-destinations', { cookie: A.cookie, body: { type: 'manual', provider: 'Airtel Money', accountName: 'Landlord', accountNumber: '0961234567', instructions: 'Quote your name' } }), 400)
  const dest = await call('POST', '/api/payment-destinations', { cookie: A.cookie, body: { type: 'manual', provider: 'MTN MoMo', accountName: 'Landlord', accountNumber: '0961234567', instructions: 'Quote your name' } })
  is(dest, 201)
  const list = (await call('GET', '/api/payment-destinations', { cookie: A.cookie })).data.destinations
  assert.equal(list.length, 1); assert.equal(list[0].accountNumber, '+260961234567')
})
await check('tenant sees the invoice, destinations and availableToSubmit', async () => {
  const d = (await call('GET', `/api/tenant/links/${bobA}`, { token: bob.token })).data
  const invoice = d.invoices.find(i => i.id === invoiceId)
  assert.ok(invoice, 'issued invoice missing from tenancy payload')
  assert.equal(invoice.status, 'pending')
  assert.equal(invoice.totalAmount, 1700)
  assert.equal(invoice.items.length, 2)
  assert.deepEqual(invoice.items.map(i => i.amount).sort(), [200, 1500])
  assert.equal(d.summary.total, 1700); assert.equal(d.summary.availableToSubmit, 1700)
  assert.equal(d.paymentDestinations.length, 1)
  assert.equal(d.paymentDestinations[0].provider, 'MTN MoMo')
  const single = (await call('GET', `/api/tenant/links/${bobA}/invoices/${invoiceId}`, { token: bob.token })).data.invoice
  assert.equal(single.id, invoiceId)
  const list = (await call('GET', `/api/tenant/links/${bobA}/invoices`, { token: bob.token })).data.invoices
  assert.ok(list.some(i => i.id === invoiceId))
})
await check('partial invoice submissions are capped and duplicate references refused', async () => {
  const payInv = extra => call('POST', `/api/tenant/links/${bobA}/payments`, { token: bob.token, body: { amount: 200, method: 'Airtel Money', invoiceId, transactionId: `INV${run}`, ...extra } })
  is(await payInv({}), 201)
  is(await payInv({ transactionId: `INV${run}` }), 409)
  is(await payInv({ transactionId: `BIG${run}`, amount: 2000 }), 409)
  const d = (await call('GET', `/api/tenant/links/${bobA}`, { token: bob.token })).data
  assert.equal(d.summary.availableToSubmit, 1500)
  assert.equal(d.summary.pending, 200)
})
await check('partial confirmation leaves the invoice partially paid', async () => {
  const p = (await landlordData(A)).payments.find(x => x.ref.endsWith(`TX:INV${run}`))
  assert.ok(p, 'invoice payment missing from landlord ledger')
  is(await call('PATCH', `/api/payments/${p.id}/confirm`, { cookie: A.cookie, body: { confirmedAmount: 150 } }), 200)
  const single = (await call('GET', `/api/tenant/links/${bobA}/invoices/${invoiceId}`, { token: bob.token })).data.invoice
  assert.equal(single.status, 'partial')
  assert.equal(single.confirmedAmount, 150)
  assert.equal(single.remainingAmount, 1550)
})
await check('rejection notifies the tenant with the reason and releases the balance', async () => {
  is(await call('POST', `/api/tenant/links/${bobA}/payments`, { token: bob.token, body: { amount: 100, method: 'Airtel Money', invoiceId, transactionId: `REJ${run}` } }), 201)
  const p = (await landlordData(A)).payments.find(x => x.ref.endsWith(`TX:REJ${run}`))
  assert.ok(p, 'rejection-path payment missing')
  is(await call('PATCH', `/api/payments/${p.id}/reject`, { cookie: A.cookie, body: { reason: 'Reference does not match our statement.' } }), 200)
  const notes = (await call('GET', '/api/tenant/notifications', { token: bob.token })).data.notifications
  assert.ok(notes.some(n => n.message.includes('Reference does not match our statement.')), 'rejection reason not delivered')
  const single = (await call('GET', `/api/tenant/links/${bobA}/invoices/${invoiceId}`, { token: bob.token })).data.invoice
  assert.equal(single.remainingAmount, 1550)
  assert.equal(single.status, 'partial')
})
await check('repair request reaches the landlord', async () => {
  const body = { title: 'Leaking tap', description: 'Kitchen', category: 'Plumbing', priority: 'high' }
  is(await call('POST', `/api/tenant/links/${annA}/issues`, { token: ann.token, body }), 201)
  is(await call('POST', `/api/tenant/links/${annA}/issues`, { token: ann.token, body }), 409)
  assert.ok((await landlordData(A)).issues.some(i => i.title === 'Leaking tap'))
})
await check('one account holds two landlords and records do not mix', async () => {
  is(await call('POST', '/api/tenant/connect', { token: ann.token, body: { code: B.code } }), 201)
  annB = (await me(ann.token)).data.links.find(l => l.status === 'pending').id
  is(await decide(B, annB, { action: 'approve', tenantId: B.records[0] }), 200)
  const d = (await call('GET', `/api/tenant/links/${annB}`, { token: ann.token })).data
  assert.equal(d.tenant.unit, 'B1'); assert.equal(d.payments.length, 0); assert.equal(d.issues.length, 0)
  assert.equal((await me(ann.token)).data.links.filter(l => l.status === 'approved').length, 2)
})
await check('ended connection is read only and hides later records', async () => {
  const before = (await call('GET', `/api/tenant/links/${annA}`, { token: ann.token })).data.payments.length
  is(await decide(A, annA, { action: 'end' }), 200)
  const tenant = (await landlordData(A)).tenants.find(t => t.id === A.records[0])
  is(await call('POST', '/api/payments', { cookie: A.cookie, body: { tenantId: tenant.id, tenant: tenant.name, unit: 'A1', amount: 900, method: 'Cash', ref: `LATER-${run}`, date: '2026-12-26', period } }), 201)
  const d = (await call('GET', `/api/tenant/links/${annA}`, { token: ann.token })).data
  assert.equal(d.readOnly, true); assert.equal(d.summary, null); assert.equal(d.payments.length, before)
  is(await pay(ann, annA, { transactionId: `END${run}` }), 403)
})
await check('rejected request gives nothing', async () => {
  const eve = await account('eve')
  is(await call('POST', '/api/tenant/connect', { token: eve.token, body: { code: B.code } }), 201)
  const id = (await me(eve.token)).data.links[0].id
  is(await decide(B, id, { action: 'reject' }), 200)
  is(await call('GET', `/api/tenant/links/${id}`, { token: eve.token }), 404)
})
await check('a new code replaces the old one', async () => {
  const fresh = await call('POST', '/api/landlord/code', { cookie: A.cookie })
  is(fresh, 200); assert.notEqual(fresh.data.code, A.code)
  const sam = await account('sam')
  is(await call('POST', '/api/tenant/connect', { token: sam.token, body: { code: A.code } }), 404)
})
await check('existing landlord login still works', async () => {
  is(await call('POST', '/api/auth/login', { cookie: 'x=1', body: { email: `ll-A-${run}@example.com`, password: 'password123' } }), 200)
})

console.log(failures ? `\n${failures} check(s) failed` : '\nAll checks passed')
process.exit(failures ? 1 : 0)
