'use client'

import { useMemo, useState } from 'react'
import { useApp } from '@/context/AppContext'
import { fmtK, localDateInputValue } from '@/lib/utils'
import { FileText, Plus, Trash2 } from 'lucide-react'

type Charge = { description: string; amount: string }

export default function InvoicesPage() {
  const { tenants, showToast } = useApp()
  const now = new Date()
  const defaultPeriod = now.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })
  const [tenantId, setTenantId] = useState('')
  const [period, setPeriod] = useState(defaultPeriod)
  const [dueDate, setDueDate] = useState(localDateInputValue(new Date(now.getFullYear(), now.getMonth(), 5)))
  const [charges, setCharges] = useState<Charge[]>([{ description: 'Monthly rent', amount: '' }])
  const [notes, setNotes] = useState('')
  const [saving, setSaving] = useState(false)
  const tenant = tenants.find(item => item.id === tenantId)
  const rent = tenant?.rent ?? 0
  const total = useMemo(() => charges.reduce((sum, item) => sum + (Number(item.amount) || 0), 0), [charges])

  function updateCharge(index: number, patch: Partial<Charge>) {
    setCharges(current => current.map((item, i) => i === index ? { ...item, ...patch } : item))
  }

  async function createInvoice() {
    if (!tenant) { showToast('error', 'Select a tenant.'); return }
    if (!period.trim() || charges.some(item => !item.description.trim() || !Number.isFinite(Number(item.amount)) || Number(item.amount) < 0)) {
      showToast('error', 'Check the invoice items and amounts.'); return
    }
    const items = charges.map(item => ({
      description: item.description.trim(),
      amountMinor: Math.round(Number(item.amount) * 100),
    }))
    if (items.every(item => item.amountMinor === 0)) { showToast('error', 'Enter an invoice amount.'); return }
    setSaving(true)
    try {
      const response = await fetch('/api/invoices', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tenantId, period, dueDate: dueDate || null, notes, items }),
      })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || 'Unable to issue invoice.')
      showToast('success', 'Invoice issued to the tenant.')
      setTenantId('')
      setCharges([{ description: 'Monthly rent', amount: '' }])
      setNotes('')
    } catch (error) {
      showToast('error', error instanceof Error ? error.message : 'Unable to issue invoice.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="animate-fade-in max-w-4xl">
      <div className="flex items-start justify-between gap-4 mb-6">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight" style={{ color: 'var(--text-primary)' }}>Rent invoices</h1>
          <p className="text-xs mt-1" style={{ color: 'var(--text-secondary)' }}>Create clear, itemised rent requests for your tenants.</p>
        </div>
        <div className="rounded-xl p-3" style={{ background: 'var(--bg-surface)', color: 'var(--accent-primary)' }}><FileText size={22} /></div>
      </div>

      <div className="panel">
        <div className="panel-header"><FileText size={14} style={{ color: 'var(--accent-primary)' }} /><span className="panel-title">Create invoice</span></div>
        <div className="p-4 sm:p-6 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="field">
              <label className="field-label">Tenant *</label>
              <select className="field-select" value={tenantId} onChange={e => {
                const nextId = e.target.value
                const selected = tenants.find(item => item.id === nextId)
                setTenantId(nextId)
                setCharges([{ description: 'Monthly rent', amount: selected ? selected.rent.toFixed(2) : '' }])
              }}>
                <option value="">Select tenant</option>
                {tenants.map(item => <option key={item.id} value={item.id}>{item.name} · {item.unit} ({item.propertyName})</option>)}
              </select>
            </div>
            <div className="field">
              <label className="field-label">Billing period *</label>
              <input className="field-input" value={period} onChange={e => setPeriod(e.target.value)} placeholder="e.g. January 2027" />
            </div>
            <div className="field">
              <label className="field-label">Due date</label>
              <input type="date" className="field-input" value={dueDate} onChange={e => setDueDate(e.target.value)} />
            </div>
            <div className="field">
              <label className="field-label">Tenant's current monthly rent</label>
              <input className="field-input" value={tenant ? fmtK(rent) : 'Select a tenant'} readOnly />
            </div>
          </div>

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

          <div className="field">
            <label className="field-label">Note for tenant (optional)</label>
            <textarea className="field-input" rows={3} value={notes} onChange={e => setNotes(e.target.value)} placeholder="Additional context about this invoice." />
          </div>

          <div className="rounded-xl p-4 flex items-center justify-between" style={{ background: 'var(--bg-page)' }}>
            <div>
              <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>Invoice total</p>
              <p className="text-xl font-extrabold" style={{ color: 'var(--text-primary)' }}>{fmtK(total)}</p>
            </div>
            <button className="btn-primary btn" onClick={createInvoice} disabled={saving || !tenantId}>
              {saving ? 'Issuing…' : 'Issue invoice'}
            </button>
          </div>
          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
            The tenant will see each item and the exact total. Pamodzi does not add transaction fees to the tenant's invoice.
          </p>
        </div>
      </div>
    </div>
  )
}
