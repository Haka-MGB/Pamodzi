'use client'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useApp } from '@/context/AppContext'
import { fmtK, localDateInputValue } from '@/lib/utils'
import Badge from '@/components/ui/Badge'
import Modal from '@/components/ui/Modal'
import { FileText, Plus, Search, Trash2 } from 'lucide-react'

type Charge = { description: string; amount: string }
type InvoiceItem = { id?: string; description: string; amount: number }
type InvoicePayment = { paymentId: string; amount: number; status: string; method: string; reference: string; submittedAt: string }
type Invoice = {
  id: string
  tenantId: string
  tenantName: string
  unit: string
  propertyName: string
  period: string
  status: 'pending' | 'partial' | 'paid' | 'overdue' | 'cancelled'
  issueDate: string | null
  dueDate: string | null
  totalAmount: number
  confirmedAmount: number
  pendingAmount: number
  remainingAmount: number
  lateFeeAmount: number
  currency: string
  notes: string
  cancellationReason?: string
  items: InvoiceItem[]
  payments?: InvoicePayment[]
}

export default function InvoicesPage() {
  const { tenants, showToast } = useApp()
  const [invoices, setInvoices] = useState<Invoice[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('all')
  const [detailId, setDetailId] = useState<string | null>(null)
  const [createOpen, setCreateOpen] = useState(false)
  const [editId, setEditId] = useState<string | null>(null)
  const [cancelId, setCancelId] = useState<string | null>(null)
  const [cancelReason, setCancelReason] = useState('')
  const [busy, setBusy] = useState(false)
  const now = new Date()
  const defaultPeriod = now.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })
  const [form, setForm] = useState({
    tenantId: '', period: defaultPeriod,
    dueDate: localDateInputValue(new Date(now.getFullYear(), now.getMonth(), 5)),
    notes: '',
  })
  const [charges, setCharges] = useState<Charge[]>([{ description: 'Monthly rent', amount: '' }])
  const detail = invoices.find(invoice => invoice.id === detailId)
  const editing = invoices.find(invoice => invoice.id === editId)

  const loadInvoices = useCallback(async () => {
    try {
      const response = await fetch('/api/invoices', { cache: 'no-store' })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Unable to load invoices.')
      setInvoices(data.invoices ?? [])
    } catch (error) {
      showToast('error', error instanceof Error ? error.message : 'Unable to load invoices.')
    } finally {
      setLoading(false)
    }
  }, [showToast])

  useEffect(() => {
    const timer = setTimeout(loadInvoices, 0)
    return () => clearTimeout(timer)
  }, [loadInvoices])

  const filtered = useMemo(() => invoices.filter(invoice => {
    const matchesStatus = statusFilter === 'all' || invoice.status === statusFilter
    const needle = search.trim().toLowerCase()
    const matchesSearch = !needle
      || invoice.tenantName.toLowerCase().includes(needle)
      || invoice.period.toLowerCase().includes(needle)
      || invoice.unit.toLowerCase().includes(needle)
    return matchesStatus && matchesSearch
  }), [invoices, search, statusFilter])

  const totals = useMemo(() => ({
    outstanding: filtered.reduce((sum, invoice) => sum + (invoice.status === 'cancelled' ? 0 : invoice.remainingAmount), 0),
    awaiting: filtered.filter(invoice => invoice.pendingAmount > 0).length,
    overdue: filtered.filter(invoice => invoice.status === 'overdue').length,
  }), [filtered])

  const chargesTotal = useMemo(() => charges.reduce((sum, item) => sum + (Number(item.amount) || 0), 0), [charges])
  const formTenant = tenants.find(item => item.id === form.tenantId)

  function updateCharge(index: number, patch: Partial<Charge>) {
    setCharges(current => current.map((item, i) => i === index ? { ...item, ...patch } : item))
  }

  function startCreate() {
    setForm({ tenantId: '', period: defaultPeriod, dueDate: localDateInputValue(new Date(now.getFullYear(), now.getMonth(), 5)), notes: '' })
    setCharges([{ description: 'Monthly rent', amount: '' }])
    setCreateOpen(true)
  }

  function startEdit(invoice: Invoice) {
    setForm({ tenantId: invoice.tenantId, period: invoice.period, dueDate: invoice.dueDate ?? '', notes: invoice.notes })
    setCharges(invoice.items.map(item => ({ description: item.description, amount: String(item.amount) })))
    setEditId(invoice.id)
  }

  async function submitCreate() {
    if (!formTenant) { showToast('error', 'Select a tenant.'); return }
    if (!/^[A-Z][a-z]+ \d{4}$/.test(form.period.trim())) { showToast('error', 'Use a billing period like "January 2027".'); return }
    const items = charges.map(item => ({
      description: item.description.trim(),
      amountMinor: Math.round(Number(item.amount) * 100),
    }))
    if (charges.some(item => !item.description.trim() || !Number.isFinite(Number(item.amount)) || Number(item.amount) < 0)) {
      showToast('error', 'Check the invoice items and amounts.'); return
    }
    setBusy(true)
    try {
      const response = await fetch('/api/invoices', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tenantId: form.tenantId, period: form.period.trim(), dueDate: form.dueDate || null, notes: form.notes, items }),
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Unable to issue invoice.')
      showToast('success', 'Invoice issued to the tenant.')
      setCreateOpen(false)
      await loadInvoices()
    } catch (error) {
      showToast('error', error instanceof Error ? error.message : 'Unable to issue invoice.')
    } finally { setBusy(false) }
  }

  async function submitEdit() {
    if (!editId) return
    const items = charges.map(item => ({
      description: item.description.trim(),
      amountMinor: Math.round(Number(item.amount) * 100),
    }))
    setBusy(true)
    try {
      const response = await fetch(`/api/invoices/${editId}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items, dueDate: form.dueDate || null, notes: form.notes }),
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Unable to save the invoice.')
      showToast('success', 'Invoice updated.')
      setEditId(null)
      await loadInvoices()
    } catch (error) {
      showToast('error', error instanceof Error ? error.message : 'Unable to save the invoice.')
    } finally { setBusy(false) }
  }

  async function submitCancel() {
    if (!cancelId || cancelReason.trim().length < 3) {
      showToast('error', 'Give a cancellation reason of at least 3 characters.')
      return
    }
    setBusy(true)
    try {
      const response = await fetch(`/api/invoices/${cancelId}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'cancel', reason: cancelReason.trim() }),
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Unable to cancel the invoice.')
      showToast('success', 'Invoice cancelled. The tenant has been notified.')
      setCancelId(null)
      setCancelReason('')
      setDetailId(null)
      await loadInvoices()
    } catch (error) {
      showToast('error', error instanceof Error ? error.message : 'Unable to cancel the invoice.')
    } finally { setBusy(false) }
  }

  const itemsEditor = (
    <div className="pt-2">
      <div className="flex items-center justify-between mb-3">
        <h2 className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>Invoice items</h2>
        <button className="btn btn-sm" onClick={() => setCharges(items => [...items, { description: '', amount: '' }])}><Plus size={13} /> Add charge</button>
      </div>
      <div className="space-y-3">
        {charges.map((item, index) => (
          <div key={index} className="grid grid-cols-1 sm:grid-cols-[1fr_160px_36px] gap-2 items-end">
            <div className="field">
              <label className="field-label">{index === 0 ? 'Description' : 'Additional charge'}</label>
              <input className="field-input" value={item.description} onChange={e => updateCharge(index, { description: e.target.value })} placeholder="e.g. Water, security, refuse" />
            </div>
            <div className="field">
              <label className="field-label">Amount (ZMW)</label>
              <input type="number" min="0" step="0.01" className="field-input" value={item.amount} onChange={e => updateCharge(index, { amount: e.target.value })} placeholder="0.00" />
            </div>
            <button className="btn h-10" aria-label="Remove invoice item" disabled={charges.length === 1} onClick={() => setCharges(items => items.filter((_, i) => i !== index))}><Trash2 size={14} /></button>
          </div>
        ))}
      </div>
    </div>
  )

  const formFields = (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
      <div className="field">
        <label className="field-label">Tenant *</label>
        <select className="field-select" value={form.tenantId} onChange={e => {
          const nextId = e.target.value
          const selected = tenants.find(item => item.id === nextId)
          setForm(current => ({ ...current, tenantId: nextId }))
          setCharges([{ description: 'Monthly rent', amount: selected ? selected.rent.toFixed(2) : '' }])
        }} disabled={!!editId}>
          <option value="">{editId ? editing?.tenantName : 'Select tenant'}</option>
          {!editId && tenants.map(item => <option key={item.id} value={item.id}>{item.name} · {item.unit} ({item.propertyName})</option>)}
        </select>
      </div>
      <div className="field">
        <label className="field-label">Billing period *</label>
        <input className="field-input" value={form.period} onChange={e => setForm(current => ({ ...current, period: e.target.value }))} placeholder="e.g. January 2027" disabled={!!editId} />
      </div>
      <div className="field">
        <label className="field-label">Due date</label>
        <input type="date" className="field-input" value={form.dueDate} onChange={e => setForm(current => ({ ...current, dueDate: e.target.value }))} />
      </div>
      <div className="field">
        <label className="field-label">Tenant&apos;s current monthly rent</label>
        <input className="field-input" value={(editId ? editing?.tenantId : form.tenantId) ? fmtK(tenants.find(item => item.id === (editId ? editing?.tenantId : form.tenantId))?.rent ?? 0) : 'Select a tenant'} readOnly />
      </div>
    </div>
  )

  return (
    <div className="animate-fade-in max-w-6xl">
      <div className="flex items-start justify-between gap-4 mb-6 flex-wrap">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight" style={{ color: 'var(--text-primary)' }}>Rent invoices</h1>
          <p className="text-xs mt-1" style={{ color: 'var(--text-secondary)' }}>Issue, track and settle itemised rent requests for your tenants.</p>
        </div>
        <div className="flex items-center gap-3">
          <button className="btn-primary btn" onClick={startCreate}><Plus size={14} /> Issue invoice</button>
          <div className="rounded-xl p-3" style={{ background: 'var(--bg-surface)', color: 'var(--accent-primary)' }}><FileText size={22} /></div>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-5">
        <div className="panel p-4"><p className="text-xs" style={{ color: 'var(--text-secondary)' }}>Outstanding balance</p><p className="text-xl font-extrabold mt-1">{fmtK(totals.outstanding)}</p></div>
        <div className="panel p-4"><p className="text-xs" style={{ color: 'var(--text-secondary)' }}>Invoices with pending submissions</p><p className="text-xl font-extrabold mt-1">{totals.awaiting}</p></div>
        <div className="panel p-4"><p className="text-xs" style={{ color: 'var(--text-secondary)' }}>Overdue invoices</p><p className="text-xl font-extrabold mt-1">{totals.overdue}</p></div>
      </div>

      <div className="panel">
        <div className="panel-header">
          <FileText size={14} style={{ color: 'var(--accent-primary)' }} />
          <span className="panel-title">Issued invoices</span>
          <div className="flex items-center gap-2 flex-wrap ml-auto">
            {['all', 'pending', 'partial', 'paid', 'overdue', 'cancelled'].map(status => (
              <button key={status} onClick={() => setStatusFilter(status)}
                className={`text-xs px-3 py-1.5 rounded-full font-semibold cursor-pointer transition-all border ${statusFilter === status ? 'border-transparent text-white' : 'border-[var(--border-light)] text-[var(--text-secondary)]'}`}
                style={{ background: statusFilter === status ? 'var(--accent-primary)' : 'transparent' }}>
                {status === 'all' ? 'All' : status}
              </button>
            ))}
          </div>
        </div>
        <div className="p-3 sm:p-5">
          <div className="field mb-4">
            <div className="relative">
              <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2" style={{ color: 'var(--text-muted)' }} />
              <input className="field-input pl-9" value={search} onChange={e => setSearch(e.target.value)} placeholder="Search by tenant, unit or period…" />
            </div>
          </div>
          {loading ? (
            <p className="text-sm py-6 text-center" style={{ color: 'var(--text-muted)' }}>Loading invoices…</p>
          ) : filtered.length === 0 ? (
            <p className="text-sm py-6 text-center" style={{ color: 'var(--text-muted)' }}>No invoices match. Issue your first invoice above.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-[11px] uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
                    <th className="py-2 pr-4">Tenant</th>
                    <th className="py-2 pr-4">Period</th>
                    <th className="py-2 pr-4">Status</th>
                    <th className="py-2 pr-4 text-right">Total</th>
                    <th className="py-2 pr-4 text-right">Confirmed</th>
                    <th className="py-2 pr-4 text-right">Outstanding</th>
                    <th className="py-2 pr-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map(invoice => (
                    <tr key={invoice.id} className="border-t" style={{ borderColor: 'var(--border-light)' }}>
                      <td className="py-3 pr-4">
                        <p className="font-semibold">{invoice.tenantName}</p>
                        <p className="text-xs" style={{ color: 'var(--text-muted)' }}>{invoice.unit}{invoice.propertyName ? ` · ${invoice.propertyName}` : ''}</p>
                      </td>
                      <td className="py-3 pr-4">
                        <p>{invoice.period}</p>
                        <p className="text-xs" style={{ color: 'var(--text-muted)' }}>{invoice.dueDate ? `due ${invoice.dueDate}` : 'no due date'}</p>
                      </td>
                      <td className="py-3 pr-4"><Badge status={invoice.status} /></td>
                      <td className="py-3 pr-4 text-right font-semibold">{fmtK(invoice.totalAmount)}</td>
                      <td className="py-3 pr-4 text-right" style={{ color: 'var(--text-secondary)' }}>{fmtK(invoice.confirmedAmount)}</td>
                      <td className="py-3 pr-4 text-right font-semibold" style={{ color: invoice.remainingAmount > 0 ? 'var(--accent-secondary)' : 'var(--text-muted)' }}>{fmtK(invoice.remainingAmount)}</td>
                      <td className="py-3 pr-4 text-right">
                        <div className="flex items-center justify-end gap-2">
                          <button className="btn btn-sm" onClick={() => setDetailId(invoice.id)}>View</button>
                          {invoice.status === 'pending' && <button className="btn btn-sm" onClick={() => startEdit(invoice)}>Edit</button>}
                          {['pending', 'partial', 'overdue'].includes(invoice.status) && (
                            <button className="btn btn-sm" onClick={() => { setCancelId(invoice.id); setCancelReason('') }}>Cancel</button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      <Modal open={createOpen} onClose={() => setCreateOpen(false)} title="Issue invoice" size="lg"
        footer={<><button className="btn" onClick={() => setCreateOpen(false)}>Cancel</button><button className="btn-primary btn" onClick={submitCreate} disabled={busy || !form.tenantId}>{busy ? 'Issuing…' : 'Issue invoice'}</button></>}>
        <div className="space-y-4">
          {formFields}
          {itemsEditor}
          <div className="field">
            <label className="field-label">Note for tenant (optional)</label>
            <textarea className="field-input" rows={3} value={form.notes} onChange={e => setForm(current => ({ ...current, notes: e.target.value }))} placeholder="Additional context about this invoice." />
          </div>
          <div className="rounded-xl p-4 flex items-center justify-between" style={{ background: 'var(--bg-page)' }}>
            <div>
              <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>Invoice total</p>
              <p className="text-xl font-extrabold" style={{ color: 'var(--text-primary)' }}>{fmtK(chargesTotal)}</p>
            </div>
            <p className="text-[10px] max-w-[60%] text-right" style={{ color: 'var(--text-muted)' }}>
              The tenant sees each item and the exact total. A rent line must match the tenant&apos;s configured rent, and the server recalculates totals.
            </p>
          </div>
        </div>
      </Modal>

      <Modal open={!!editId} onClose={() => setEditId(null)} title="Edit invoice" size="lg"
        footer={<><button className="btn" onClick={() => setEditId(null)}>Cancel</button><button className="btn-primary btn" onClick={submitEdit} disabled={busy}>{busy ? 'Saving…' : 'Save changes'}</button></>}>
        <div className="space-y-4">
          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>Editing replaces the item list and the stored total. Only invoices without payment submissions can be edited.</p>
          {formFields}
          {itemsEditor}
        </div>
      </Modal>

      <Modal open={!!cancelId} onClose={() => { setCancelId(null); setCancelReason('') }} title="Cancel invoice"
        footer={<><button className="btn" onClick={() => { setCancelId(null); setCancelReason('') }}>Cancel</button><button className="btn-primary btn" onClick={submitCancel} disabled={busy}>Cancel invoice</button></>}>
        <div className="space-y-3">
          <p className="text-sm">Cancelling records the reason, rejects any pending submissions against this invoice and notifies the tenant. Invoices with confirmed payments must be settled with a credit-adjustment invoice instead.</p>
          <div className="field">
            <label className="field-label">Reason *</label>
            <textarea className="field-input" rows={3} maxLength={300} value={cancelReason} onChange={e => setCancelReason(e.target.value)} placeholder="e.g. Duplicate invoice for this period." />
          </div>
        </div>
      </Modal>

      <Modal open={!!detailId} onClose={() => setDetailId(null)} title="Invoice detail" size="lg"
        footer={<button className="btn" onClick={() => setDetailId(null)}>Close</button>}>
        {detail && (
          <div className="space-y-4">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="font-bold">{detail.tenantName}</p>
                <p className="text-xs" style={{ color: 'var(--text-muted)' }}>{detail.unit} · {detail.propertyName}</p>
                <p className="text-xs mt-1" style={{ color: 'var(--text-muted)' }}>{detail.period}{detail.dueDate ? ` · due ${detail.dueDate}` : ''}{detail.issueDate ? ` · issued ${String(detail.issueDate).slice(0, 10)}` : ''}</p>
              </div>
              <Badge status={detail.status} />
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="panel p-3"><p className="text-[10px]" style={{ color: 'var(--text-muted)' }}>Total</p><p className="font-bold">{fmtK(detail.totalAmount)}</p></div>
              <div className="panel p-3"><p className="text-[10px]" style={{ color: 'var(--text-muted)' }}>Confirmed</p><p className="font-bold">{fmtK(detail.confirmedAmount)}</p></div>
              <div className="panel p-3"><p className="text-[10px]" style={{ color: 'var(--text-muted)' }}>Pending</p><p className="font-bold">{fmtK(detail.pendingAmount)}</p></div>
              <div className="panel p-3"><p className="text-[10px]" style={{ color: 'var(--text-muted)' }}>Outstanding</p><p className="font-bold">{fmtK(detail.remainingAmount)}</p></div>
            </div>
            <div>
              <p className="text-xs font-bold mb-2" style={{ color: 'var(--text-primary)' }}>Itemised charges</p>
              <div className="space-y-1">
                {detail.items.map((item, index) => (
                  <div key={item.id ?? index} className="flex items-center justify-between text-sm py-1 px-2 rounded-lg" style={{ background: 'var(--bg-page)' }}>
                    <span>{item.description}</span><span className="font-semibold">{fmtK(item.amount)}</span>
                  </div>
                ))}
              </div>
            </div>
            {detail.lateFeeAmount > 0 && (
              <p className="text-xs" style={{ color: 'var(--accent-secondary)' }}>Late fee recorded: {fmtK(detail.lateFeeAmount)}</p>
            )}
            {detail.notes && <p className="text-xs" style={{ color: 'var(--text-muted)' }}>Note: {detail.notes}</p>}
            {detail.cancellationReason && <p className="text-xs" style={{ color: 'var(--text-muted)' }}>Cancellation reason: {detail.cancellationReason}</p>}
            <div>
              <p className="text-xs font-bold mb-2" style={{ color: 'var(--text-primary)' }}>Payment submissions</p>
              {(detail.payments ?? []).length === 0 ? (
                <p className="text-xs" style={{ color: 'var(--text-muted)' }}>No submissions yet.</p>
              ) : (
                <div className="space-y-1">
                  {(detail.payments ?? []).map(payment => (
                    <div key={payment.paymentId} className="flex items-center justify-between text-xs py-1 px-2 rounded-lg" style={{ background: 'var(--bg-page)' }}>
                      <span>{payment.method} · {payment.reference}</span>
                      <span>{fmtK(payment.amount)} · {payment.status}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </Modal>
    </div>
  )
}
