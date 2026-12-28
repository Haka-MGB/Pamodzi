// ─── Core domain types ────────────────────────────────────────────────────────

export type PaymentStatus = 'paid' | 'pending' | 'overdue' | 'rejected'
export type IssueStatus   = 'open' | 'in-progress' | 'resolved'
export type IssuePriority = 'urgent' | 'high' | 'medium' | 'low'
export type TenantStatus  = 'active' | 'overdue' | 'vacating'
export type TenantSex     = 'male' | 'female'
export type UnitStatus    = 'vacant' | 'occupied' | 'maintenance'

export interface User {
  id: string
  name: string
  email: string
  role: string
  location: string
  phone: string
  company: string
  initials: string
}

export interface Property {
  id: string
  name: string
  location: string
  type: string
  totalUnits: number
  occupiedUnits: number
  monthlyRevenue: number
}

export interface Unit {
  id: string
  propertyId: string
  unitName: string
  unitNumber?: string
  rentAmount: number
  status: UnitStatus
  tenantId?: string
  tenantName?: string
  tenantEmail?: string
  tenantPhone?: string
  notes?: string
}

export interface Tenant {
  id: string
  name: string
  initials: string
  unit: string
  propertyId: string
  propertyName: string
  rent: number
  leaseStart: string
  leaseEnd: string
  status: TenantStatus
  email: string
  phone: string
  nrc: string
  sex: TenantSex
}

export interface Payment {
  id: string
  tenantId: string
  tenant: string
  unit: string
  amount: number
  method: string
  ref: string
  status: PaymentStatus
  date: string
  period: string
  rejectionReason?: string
  invoiceId?: string | null
  confirmedAmount?: number | null
  hasProof?: boolean
}

export type InvoiceStatus = 'pending' | 'partial' | 'paid' | 'overdue' | 'cancelled'
export type DestinationType = 'manual' | 'automated'

export interface InvoiceItem {
  id?: string
  description: string
  amount: number
}

export interface InvoicePaymentSummary {
  paymentId: string
  amount: number
  status: string
  method: string
  reference: string
  submittedAt: string
}

export interface Invoice {
  id: string
  tenantId: string
  tenantName: string
  unit: string
  propertyName: string
  period: string
  status: InvoiceStatus
  issueDate: string | null
  dueDate: string | null
  totalAmount: number
  confirmedAmount: number
  pendingAmount: number
  remainingAmount: number
  lateFeeAmount: number
  currency: string
  notes: string
  cancellationReason?: string | null
  items: InvoiceItem[]
  payments?: InvoicePaymentSummary[]
}

export interface MaintenanceIssue {
  id: string
  title: string
  description: string
  tenant: string
  tenantId: string
  unit: string
  category: string
  status: IssueStatus
  priority: IssuePriority
  date: string
  assignee?: string
  icon: string
}

export interface Notification {
  id: string
  type: 'warning' | 'info' | 'success' | 'error'
  title: string
  message: string
  time: string
  read: boolean
  link?: string
}

export interface ActivityItem {
  id: string
  type: 'success' | 'warning' | 'info' | 'error'
  icon: string
  text: string
  time: string
}

export interface RevenueDataPoint {
  month: string
  [key: string]: number | string  // Allow dynamic property IDs
  total: number
}

// ─── Store / Context types ─────────────────────────────────────────────────────

export interface AppState {
  user: User
  properties: Property[]
  units: Unit[]
  tenants: Tenant[]
  payments: Payment[]
  issues: MaintenanceIssue[]
  notifications: Notification[]
  activity: ActivityItem[]
  revenueData: RevenueDataPoint[]
  sidebarCollapsed: boolean
  darkMode: boolean
}

export interface Toast {
  id: string
  type: 'success' | 'error' | 'info' | 'warning'
  message: string
}
