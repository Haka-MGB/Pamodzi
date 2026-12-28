import assert from 'node:assert/strict'
import test from 'node:test'

import {
  parseIssue,
  parseIssueUpdates,
  parsePayment,
  parseProperty,
  parsePropertyUpdates,
  parseRegisterInput,
  parseTenant,
  parseTenantUpdates,
  parseUnit,
  parseUnitUpdates,
  parseInvoiceInput,
  invoiceRentLineError,
  parsePaymentDestination,
  normalizeZmMobile,
} from '../lib/server/validation.ts'

test('registration normalizes email and phone', () => {
  const input = parseRegisterInput({
    name: 'Ada',
    company: 'North Rentals',
    phone: '+260 97 123 4567',
    email: 'ADA@EXAMPLE.COM',
    password: 'SecurePass123',
  })

  assert.ok(input)
  assert.equal(input.email, 'ada@example.com')
  assert.equal(input.phone, '+260971234567')
})

test('property totals are server-calculated, not client-controlled', () => {
  const property = parseProperty({
    name: 'North House',
    location: 'Lusaka',
    type: 'Residential',
    totalUnits: 8,
    occupiedUnits: 7,
    monthlyRevenue: 50000,
  })

  assert.ok(property)
  assert.equal(property.totalUnits, 8)
  assert.equal(property.occupiedUnits, 0)
  assert.equal(property.monthlyRevenue, 0)
  assert.equal(parseProperty({ name: 'Fractional', location: 'Lusaka', totalUnits: 2.5 }), null)
  assert.equal(parsePropertyUpdates({ totalUnits: 2.5 }), null)
  assert.equal(parsePropertyUpdates({ occupiedUnits: 7, monthlyRevenue: 50000 }), null)
  assert.equal(parsePropertyUpdates({}), null)
})

test('tenant input validates identity and date fields', () => {
  const tenant = parseTenant({
    name: 'Ada',
    initials: 'A',
    unit: 'A1',
    propertyId: 'p1',
    propertyName: 'North House',
    rent: 2500,
    leaseStart: '2026-01-01',
    leaseEnd: '2026-12-31',
    status: 'active',
    email: 'ADA@EXAMPLE.COM',
    phone: '+260 97 123 4567',
    nrc: '123456/78/9',
    sex: 'female',
  })

  assert.ok(tenant)
  assert.equal(tenant.email, 'ada@example.com')
  assert.equal(tenant.phone, '+260971234567')
  assert.equal(parseTenant({ ...tenant, leaseStart: 'not-a-date' }), null)
  assert.equal(parseTenant({ ...tenant, rent: 'not-a-number' }), null)
  assert.equal(parseTenantUpdates({ unit: 'B2' }), null)
  assert.equal(parseTenantUpdates({ propertyId: 'p2' }), null)
  assert.equal(parseTenantUpdates({}), null)
})

test('new payments cannot be created already paid and require a real date', () => {
  const payment = parsePayment({
    tenantId: 't1',
    tenant: 'Ada',
    unit: 'A1',
    amount: 2500,
    method: 'Bank transfer',
    ref: 'TXN-2026-001',
    status: 'paid',
    date: '2026-12-25',
    period: 'December 2026',
  })

  assert.ok(payment)
  assert.equal(payment.status, 'pending')
  assert.equal(parsePayment({
    tenantId: 't1',
    tenant: 'Ada',
    unit: 'A1',
    amount: 2500,
    method: 'Bank transfer',
    ref: 'TXN-2026-001',
    date: 'Today',
    period: 'December 2026',
  }), null)
})

test('unit creation and updates cannot directly assign tenants', () => {
  const unit = parseUnit({
    propertyId: 'p1',
    unitName: 'A1',
    rentAmount: 2500,
    status: 'vacant',
  })

  assert.ok(unit)
  assert.equal(parseUnit({
    propertyId: 'p1',
    unitName: 'A1',
    rentAmount: 2500,
    status: 'occupied',
  }), null)
  assert.equal(parseUnit({
    propertyId: 'p1',
    unitName: 'A1',
    rentAmount: 2500,
    status: 'vacant',
    tenantId: 't1',
  }), null)
  assert.equal(parseUnitUpdates({ tenantId: 't1' }), null)
  assert.equal(parseUnitUpdates({}), null)
  assert.ok(parseUnitUpdates({ unitName: 'A2' }))
})

test('maintenance issue enums and empty updates are rejected', () => {
  const issue = parseIssue({
    title: 'Leaking tap',
    description: 'Kitchen tap is leaking.',
    tenant: 'Ada',
    tenantId: 't1',
    unit: 'A1',
    category: 'Plumbing',
    status: 'open',
    priority: 'medium',
    date: 'Just now',
  })

  assert.ok(issue)
  assert.equal(parseIssue({
    title: 'Leaking tap',
    tenantId: 't1',
    status: 'invalid',
    priority: 'medium',
  }), null)
  assert.equal(parseIssueUpdates({}), null)
  assert.equal(parseIssueUpdates({ status: 'invalid' }), null)
  assert.deepEqual(parseIssueUpdates({ status: 'resolved' }), { status: 'resolved' })
})

test('invoice totals are computed server-side and rent lines must match configured rent', () => {
  const body = {
    tenantId: 't1',
    period: 'January 2027',
    dueDate: '2027-01-05',
    notes: 'Includes water',
    items: [
      { description: 'Monthly rent', amountMinor: 250000 },
      { description: 'Water', amountMinor: 2500 },
    ],
  }
  const invoice = parseInvoiceInput(body)
  assert.ok(invoice)
  assert.equal(invoice.totalMinor, 252500)
  assert.equal(invoiceRentLineError(invoice.items, 250000), null)
  assert.ok(invoiceRentLineError(invoice.items, 249900), 'mismatched rent line is accepted')
  assert.equal(invoiceRentLineError([{ description: 'Water', amountMinor: 100 }], 250000), null)
  assert.equal(parseInvoiceInput({ ...body, period: 'Jan 2027' }), null)
  assert.equal(parseInvoiceInput({ ...body, items: [] }), null)
  assert.equal(parseInvoiceInput({ ...body, tenantId: '' }), null)
  assert.equal(parseInvoiceInput({ ...body, items: [{ description: 'Only', amountMinor: 1.5 }] }), null)
  assert.equal(parseInvoiceInput(null), null)
})

test('Zambian mobile numbers normalise and reject bad prefixes', () => {
  assert.equal(normalizeZmMobile('0971234567'), '+260971234567')
  assert.equal(normalizeZmMobile('+260 96 123 4567'), '+260961234567')
  assert.equal(normalizeZmMobile('260771234567'), '+260771234567')
  assert.equal(normalizeZmMobile('0941234567'), null)
  assert.equal(normalizeZmMobile('097123456'), null)
  assert.equal(normalizeZmMobile('not-a-number'), null)
})

test('payment destinations validate provider, number and type together', () => {
  assert.deepEqual(parsePaymentDestination({
    type: 'manual', provider: 'MTN MoMo', accountName: 'Landlord Co',
    accountNumber: '0961234567', instructions: 'Use your invoice number',
  }), {
    type: 'manual', provider: 'MTN MoMo', accountName: 'Landlord Co',
    accountNumber: '+260961234567', instructions: 'Use your invoice number',
  })
  assert.equal(parsePaymentDestination({
    type: 'manual', provider: 'Airtel Money', accountName: 'Landlord Co',
    accountNumber: '0961234567',
  }), null)
  assert.equal(parsePaymentDestination({
    type: 'automated', provider: 'Bank Transfer', accountName: 'Landlord Co',
    accountNumber: '0123456789',
  }), null)
  assert.equal(parsePaymentDestination({
    type: 'automated', provider: 'Airtel Money', accountName: 'Landlord Co',
    accountNumber: '0971234567',
  }).type, 'automated')
  assert.ok(parsePaymentDestination({
    type: 'manual', provider: 'Bank', accountName: 'Landlord Co',
    accountNumber: '0103456789012',
  }))
  assert.equal(parsePaymentDestination({
    type: 'manual', provider: 'Bank', accountName: 'Landlord Co',
    accountNumber: 'ab',
  }), null)
  assert.equal(parsePaymentDestination(null), null)
})
