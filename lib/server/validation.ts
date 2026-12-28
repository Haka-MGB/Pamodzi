import type { IssuePriority, IssueStatus, PaymentStatus, Property, Tenant, Unit } from '@/types'

export interface RegisterInput {
  name: string
  company: string
  phone: string
  email: string
  password: string
}

export function cleanText(value: unknown, maxLength = 120) {
  if (typeof value !== 'string') return ''
  
  // Remove control characters and trim
  let cleaned = value.replace(/[\u0000-\u001F\u007F]/g, '').trim()
  
  // Basic HTML/script tag sanitization
  cleaned = cleaned
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '')
    .replace(/<iframe\b[^<]*(?:(?!<\/iframe>)<[^<]*)*<\/iframe>/gi, '')
    .replace(/javascript:/gi, '')
    .replace(/on\w+\s*=\s*["'][^"']*["']/gi, '')
  
  return cleaned.slice(0, maxLength)
}

export function cleanEmail(value: unknown) {
  return cleanText(value, 254).toLowerCase()
}

export function isEmail(value: string) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)
}

export function parseRegisterInput(value: Partial<RegisterInput> | null) {
  if (!value) return null
  const phone = normalizePhone(value.phone)
  const input = {
    name: cleanText(value.name),
    company: cleanText(value.company),
    email: cleanEmail(value.email),
    password: typeof value.password === 'string' ? value.password : '',
  }

  if (input.name.length < 2 || input.company.length < 2 || phone === null || phone.length < 7) return null
  if (!isEmail(input.email) || input.password.length < 8 || input.password.length > 128) return null
  return { ...input, phone }
}

export function parseLoginInput(value: { email?: unknown; password?: unknown } | null) {
  if (!value) return null
  const email = cleanEmail(value.email)
  const password = typeof value.password === 'string' ? value.password : ''
  if (!isEmail(email) || password.length < 1 || password.length > 128) return null
  return { email, password }
}

export function parseProperty(value: Partial<Property> | null) {
  if (!value) return null
  const property = {
    name: cleanText(value.name),
    location: cleanText(value.location),
    type: cleanText(value.type, 60) || 'Residential',
    totalUnits: cleanNumber(value.totalUnits),
    occupiedUnits: 0,
    monthlyRevenue: 0,
  }
  if (!property.name || !property.location || !Number.isInteger(property.totalUnits) || property.totalUnits < 1) return null
  return property
}

export function parsePropertyUpdates(value: Record<string, unknown> | null) {
  if (!value) return null
  const updates: Partial<Property> = {}
  if (value.name !== undefined) {
    updates.name = cleanText(value.name)
    if (updates.name.length < 2) return null
  }
  if (value.location !== undefined) {
    updates.location = cleanText(value.location)
    if (!updates.location) return null
  }
  if (value.type !== undefined) {
    updates.type = cleanText(value.type, 60)
    if (!updates.type) return null
  }
  if (value.totalUnits !== undefined) updates.totalUnits = cleanNumber(value.totalUnits)
  if (updates.totalUnits !== undefined && (!Number.isInteger(updates.totalUnits) || updates.totalUnits < 1)) return null
  return Object.keys(updates).length > 0 ? updates : null
}

export function parseTenant(value: Partial<Tenant> | null) {
  if (!value) return null
  const sex = normalizeSex(value.sex)
  if (!sex) return null

  const status = value.status === undefined
    ? 'active'
    : isOneOf(value.status, ['active', 'overdue', 'vacating'] as const) ? value.status : undefined
  const phone = normalizePhone(value.phone)
  if (!status || phone === null) return null

  const tenant = {
    name: cleanText(value.name),
    initials: cleanText(value.initials, 4),
    unit: cleanText(value.unit, 30),
    propertyId: cleanText(value.propertyId, 60),
    propertyName: cleanText(value.propertyName),
    rent: Number(value.rent),
    leaseStart: cleanText(value.leaseStart, 40),
    leaseEnd: cleanText(value.leaseEnd, 40),
    status,
    email: cleanEmail(value.email),
    phone,
    nrc: normalizeNrc(value.nrc),
    sex,
  }
  if (!tenant.name || !tenant.unit || !tenant.propertyId || !Number.isFinite(tenant.rent) || tenant.rent < 0) return null
  if (tenant.email && !isEmail(tenant.email)) return null
  if (!tenant.nrc) return null
  if (!tenant.sex) return null
  
  // Validate lease dates
  if ((tenant.leaseStart && !isDateOnly(tenant.leaseStart)) || (tenant.leaseEnd && !isDateOnly(tenant.leaseEnd))) return null
  if (tenant.leaseStart && tenant.leaseEnd && tenant.leaseEnd < tenant.leaseStart) return null
  
  return tenant
}

export function parseTenantUpdates(value: Record<string, unknown> | null) {
  if (!value) return null
  // Unit/property reassignment needs a dedicated workflow so both sides of
  // the tenant-unit relationship can be changed together.
  if (value.unit !== undefined || value.propertyId !== undefined || value.propertyName !== undefined) return null
  const updates: Partial<Tenant> = {}
  if (value.name !== undefined) {
    updates.name = cleanText(value.name)
    if (updates.name.length < 2) return null
  }
  if (value.initials !== undefined) updates.initials = cleanText(value.initials, 4)
  if (value.rent !== undefined) {
    const rent = Number(value.rent)
    if (!Number.isFinite(rent) || rent < 0) return null
    updates.rent = rent
  }
  if (value.leaseStart !== undefined) {
    updates.leaseStart = cleanText(value.leaseStart, 40)
    if (updates.leaseStart && !isDateOnly(updates.leaseStart)) return null
  }
  if (value.leaseEnd !== undefined) {
    updates.leaseEnd = cleanText(value.leaseEnd, 40)
    if (updates.leaseEnd && !isDateOnly(updates.leaseEnd)) return null
  }
  if (value.email !== undefined) updates.email = cleanEmail(value.email)
  if (value.phone !== undefined) updates.phone = cleanText(value.phone, 40)
  if (value.nrc !== undefined) updates.nrc = normalizeNrc(value.nrc)
  if (value.sex !== undefined) {
    const normalizedSex = normalizeSex(value.sex)
    if (!normalizedSex) return null
    updates.sex = normalizedSex
  }

  if (value.status !== undefined) {
    if (!isOneOf(value.status, ['active', 'overdue', 'vacating'] as const)) return null
    updates.status = value.status
  }
  if (value.phone !== undefined) {
    const phone = normalizePhone(value.phone)
    if (phone === null) return null
    updates.phone = phone
  }
  if (updates.email !== undefined && updates.email && !isEmail(updates.email)) return null
  if (updates.nrc !== undefined && !updates.nrc) return null
  return Object.keys(updates).length > 0 ? updates : null
}

function normalizePhone(value: unknown) {
  const phone = cleanText(value, 40).replace(/[\s()-]/g, '')
  if (!phone) return ''
  return /^\+?\d{7,15}$/.test(phone) ? phone : null
}

function normalizeNrc(value: unknown) {
  if (typeof value !== 'string') return ''
  const normalized = value.trim().toUpperCase()
  return /^[0-9]{6}\/[0-9]{2}\/[0-9]$/.test(normalized) ? normalized : ''
}

function normalizeSex(value: unknown): Tenant['sex'] | undefined {
  const normalized = typeof value === 'string' ? value.trim().toLowerCase() : ''
  if (normalized === 'male' || normalized === 'female') return normalized
  return undefined
}

export function parsePayment(value: Record<string, unknown> | null) {
  if (!value) return null
  const payment = {
    tenantId: cleanText(value.tenantId, 60),
    tenant: cleanText(value.tenant),
    unit: cleanText(value.unit),
    amount: cleanNumber(value.amount),
    method: cleanText(value.method, 60),
    ref: cleanText(value.ref, 80),
    // New payments must start pending; only the confirmation endpoint can mark them paid.
    status: 'pending' as PaymentStatus,
    date: cleanText(value.date, 40),
    period: cleanText(value.period, 40),
  }
  if (!payment.tenantId || !payment.tenant || !payment.ref || !payment.method || !payment.period || !isDateOnly(payment.date) || payment.amount <= 0) return null
  return payment
}

export function parseUnit(value: Record<string, unknown> | null) {
  if (!value) return null
  if (value.tenantId !== undefined && value.tenantId !== null && value.tenantId !== '') return null
  const unit = {
    propertyId: cleanText(value.propertyId, 60),
    unitName: cleanText(value.unitName, 120),
    unitNumber: cleanText(value.unitNumber, 60) || undefined,
    rentAmount: Number(value.rentAmount),
    status: value.status,
    notes: cleanText(value.notes, 1000) || undefined,
  }
  if (!unit.propertyId || !unit.unitName || !Number.isFinite(unit.rentAmount) || unit.rentAmount < 0) return null
  if (!['vacant', 'maintenance'].includes(unit.status as string)) return null
  return unit as Omit<Unit, 'id'>
}

export function parseUnitUpdates(value: Record<string, unknown> | null) {
  if (!value) return null
  // Tenant assignment is managed through tenant creation/deletion, not unit PATCH.
  if (value.tenantId !== undefined) return null

  const updates: Omit<Partial<Unit>, 'tenantId' | 'unitNumber' | 'notes'> & {
    tenantId?: string | null
    unitNumber?: string | null
    notes?: string | null
  } = {}

  if (value.unitName !== undefined) {
    const unitName = cleanText(value.unitName, 120)
    if (!unitName) return null
    updates.unitName = unitName
  }

  if (value.unitNumber !== undefined) {
    updates.unitNumber = value.unitNumber === null
      ? null
      : cleanText(value.unitNumber, 60) || null
  }

  if (value.rentAmount !== undefined) {
    const rentAmount = Number(value.rentAmount)
    if (!Number.isFinite(rentAmount) || rentAmount < 0) return null
    updates.rentAmount = rentAmount
  }

  if (value.status !== undefined) {
    if (!['vacant', 'maintenance'].includes(value.status as string)) return null
    updates.status = value.status as Unit['status']
  }

  if (value.tenantId !== undefined) {
    updates.tenantId = value.tenantId === null
      ? null
      : cleanText(value.tenantId, 60) || null
  }

  if (value.notes !== undefined) {
    updates.notes = value.notes === null
      ? null
      : cleanText(value.notes, 1000) || null
  }

  return Object.keys(updates).length > 0 ? updates : null
}

export function parseIssue(value: Record<string, unknown> | null) {
  if (!value) return null
  const status = value.status === undefined
    ? 'open'
    : isOneOf(value.status, ['open', 'in-progress', 'resolved'] as const) ? value.status : undefined
  const priority = value.priority === undefined
    ? 'medium'
    : isOneOf(value.priority, ['urgent', 'high', 'medium', 'low'] as const) ? value.priority : undefined
  if (!status || !priority) return null

  const issue = {
    title: cleanText(value.title, 160),
    description: cleanText(value.description, 1000),
    tenant: cleanText(value.tenant),
    tenantId: cleanText(value.tenantId, 60),
    unit: cleanText(value.unit),
    category: cleanText(value.category, 80),
    status,
    priority,
    date: cleanText(value.date, 40),
    assignee: cleanText(value.assignee, 120) || undefined,
    icon: cleanText(value.icon, 40) || 'wrench',
  }
  if (!issue.title || !issue.tenantId) return null
  return issue
}

export function parseIssueUpdates(value: Record<string, unknown> | null) {
  if (!value) return null
  let status: IssueStatus | undefined
  if (value.status !== undefined) {
    if (!isOneOf(value.status, ['open', 'in-progress', 'resolved'] as const)) return null
    status = value.status
  }
  const assignee = value.assignee !== undefined ? cleanText(value.assignee, 120) : undefined
  const updates = { ...(status ? { status } : {}), ...(assignee !== undefined ? { assignee } : {}) }
  return Object.keys(updates).length > 0 ? updates : null
}

function isDateOnly(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(`${value}T00:00:00.000Z`)
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
}

function cleanNumber(value: unknown) {
  const number = Number(value)
  return Number.isFinite(number) ? Math.max(0, number) : 0
}

function isOneOf<T extends readonly string[]>(value: unknown, allowed: T): value is T[number] {
  return typeof value === 'string' && allowed.includes(value as T[number])
}

// ─── Invoices and landlord payment destinations ─────────────────────────────
export interface InvoiceItemInput {
  description: string
  amountMinor: number
}
export interface InvoiceInput {
  tenantId: string
  period: string
  dueDate: string | null
  notes: string
  items: InvoiceItemInput[]
  totalMinor: number
}
const MAX_INVOICE_MINOR = 100_000_000_00
export function parseInvoiceItems(value: unknown): InvoiceItemInput[] | null {
  if (!Array.isArray(value) || value.length < 1 || value.length > 20) return null
  const items: InvoiceItemInput[] = []
  for (const entry of value) {
    const record = (entry ?? {}) as Record<string, unknown>
    const description = cleanText(record.description, 120)
    const amountMinor = Number(record.amountMinor ?? record.amount)
    if (!description || !Number.isSafeInteger(amountMinor) || amountMinor < 0) return null
    items.push({ description, amountMinor })
  }
  const totalMinor = items.reduce((sum, item) => sum + item.amountMinor, 0)
  if (!Number.isSafeInteger(totalMinor) || totalMinor <= 0 || totalMinor > MAX_INVOICE_MINOR) return null
  return items
}
const PERIOD_PATTERN = /^(January|February|March|April|May|June|July|August|September|October|November|December) \d{4}$/
export function parseInvoiceInput(value: Record<string, unknown> | null): InvoiceInput | null {
  if (!value) return null
  const tenantId = cleanText(value.tenantId, 60)
  const period = cleanText(value.period, 40)
  const dueDate = typeof value.dueDate === 'string' && isDateOnly(value.dueDate) ? value.dueDate : null
  const notes = cleanText(value.notes, 500)
  const items = parseInvoiceItems(value.items)
  if (!tenantId || !PERIOD_PATTERN.test(period) || !items) return null
  return {
    tenantId, period, dueDate, notes, items,
    totalMinor: items.reduce((sum, item) => sum + item.amountMinor, 0),
  }
}
// The rent line may be worded freely, but its amount must equal the tenant's
// configured rent. Other lines are additional charges and are not constrained.
const RENT_LINE = /^(monthly\s+)?rent(\s+for\s+[a-z]+\s+\d{4})?$/i
export function invoiceRentLineError(items: InvoiceItemInput[], rentMinor: number): string | null {
  const rentLine = items.find(item => RENT_LINE.test(item.description.trim()))
  if (!rentLine) return null
  return rentLine.amountMinor === rentMinor
    ? null
    : `The rent line must match the tenant's configured rent of K ${(rentMinor / 100).toFixed(2)}.`
}
export function invoiceItemsTotalMinor(items: InvoiceItemInput[]) {
  return items.reduce((sum, item) => sum + item.amountMinor, 0)
}

export type PaymentDestinationInput = {
  type: 'manual' | 'automated'
  provider: string
  accountName: string
  accountNumber: string
  instructions: string
}
const MOBILE_PROVIDERS: Record<string, string[]> = {
  'Airtel Money': ['97', '77'],
  'MTN MoMo': ['96', '76', '75'],
  'Zamtel Kwacha': ['95', '75'],
}
const BANK_PROVIDERS = ['Bank Transfer', 'Direct Deposit', 'Bank', 'Cash']
// Canonical Zambian mobile number: +260 followed by nine digits starting with
// one of the national mobile prefixes (95, 96, 97, 75, 76, 77).
export function normalizeZmMobile(value: unknown): string | null {
  const raw = typeof value === 'string' ? value.replace(/[\s()\-.]/g, '') : ''
  if (!raw) return null
  let digits = raw.replace(/^\+/, '')
  if (/^260\d{9}$/.test(digits)) digits = digits.slice(3)
  else if (/^0\d{9}$/.test(digits)) digits = digits.slice(1)
  else return null
  if (!/^(95|96|97|75|76|77)\d{7}$/.test(digits)) return null
  return `+260${digits}`
}
export function normalizeBankAccount(value: unknown): string | null {
  const raw = typeof value === 'string' ? value.replace(/\s+/g, '') : ''
  if (!/^[A-Za-z0-9\-/]{4,34}$/.test(raw)) return null
  if ((raw.match(/\d/g) ?? []).length < 4) return null
  return raw
}
export function parsePaymentDestination(value: Record<string, unknown> | null): PaymentDestinationInput | null {
  if (!value) return null
  const type = value.type === 'automated' ? 'automated' : 'manual'
  const provider = cleanText(value.provider, 60)
  const accountName = cleanText(value.accountName, 100)
  const instructions = cleanText(value.instructions, 300)
  let accountNumber = ''
  if (!provider || !accountName) return null
  const isMobile = provider in MOBILE_PROVIDERS
  const isBank = BANK_PROVIDERS.includes(provider)
  if (!isMobile && !isBank) return null
  if (isBank) {
    if (provider === 'Cash') {
      accountNumber = cleanText(value.accountNumber, 60)
    } else {
      const normalized = normalizeBankAccount(value.accountNumber)
      if (!normalized) return null
      accountNumber = normalized
    }
    if (type === 'automated') return null
  } else {
    const normalized = normalizeZmMobile(value.accountNumber)
    if (!normalized) return null
    accountNumber = normalized
    if (!MOBILE_PROVIDERS[provider].includes(normalized.slice(4, 6))) return null
    if (type === 'automated' && !['Airtel Money', 'MTN MoMo'].includes(provider)) return null
  }
  return { type, provider, accountName, accountNumber, instructions }
}

