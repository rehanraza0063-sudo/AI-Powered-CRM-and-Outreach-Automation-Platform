import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Badge } from '../../components/ui/Badge'
import { Button } from '../../components/ui/Button'
import { Input, Select } from '../../components/ui/Input'
import { ScoreBadge } from '../../components/score/ScoreBadge'
import { EmptyState, ErrorBanner, Spinner } from '../../components/feedback/Spinner'
import { listLeads } from '../../api/leads'
import { MOCK_LEADS } from '../../mocks/sampleLeads'
import { can } from '../../utils/roles'
import EnrichContactPanel from './EnrichContactPanel'

const USE_MOCKS = import.meta.env.VITE_USE_MOCKS === 'true'

const STATUS_BADGE_MAP = {
  new: { label: 'New', variant: 'info' },
  needs_enrichment: { label: 'Needs Enrichment', variant: 'warning' },
  verified: { label: 'Verified', variant: 'success' },
  draft_ready: { label: 'Draft Ready', variant: 'info' },
  approved: { label: 'Approved', variant: 'success' },
  sent: { label: 'Sent', variant: 'success' },
  needs_research: { label: 'Needs Research', variant: 'warning' },
  closed: { label: 'Closed', variant: 'neutral' },
}

const STATUS_FILTER_OPTIONS = [
  { value: 'all', label: 'All Statuses' },
  { value: 'new', label: 'New' },
  { value: 'needs_enrichment', label: 'Needs Enrichment' },
  { value: 'verified', label: 'Verified' },
  { value: 'draft_ready', label: 'Draft Ready' },
]

function getStoredUser() {
  try {
    return JSON.parse(localStorage.getItem('auth_user'))
  } catch {
    return null
  }
}

function formatExperience(min, max) {
  if (min == null && max == null) return '—'
  if ((min === 0 || min == null) && (max === 0 || max == null)) return 'Fresher'
  if (max == null || min === max) return `${min} yr${min === 1 ? '' : 's'}`
  return `${min}–${max} yrs`
}

function formatDate(iso) {
  if (!iso) return '—'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return '—'
  return date.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
}

/**
 * My Leads Page (FE-14 + FE-40).
 *
 * Lists leads claimed by or assigned to the signed-in user via GET /leads?assigned_to=<id>
 * and embeds EnrichContactPanel inline so researchers/admins can find HR contacts and
 * view returned email, phone, and LinkedIn details without leaving My Leads.
 */
export default function MyLeadsPage({ currentUser }) {
  const navigate = useNavigate()
  const me = currentUser || getStoredUser()
  const canEnrich = can(me?.role, 'enrich_contact')

  const [leads, setLeads] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [usingOfflineSamples, setUsingOfflineSamples] = useState(false)
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('all')

  const loadAssignedLeads = useCallback(async () => {
    setLoading(true)
    setError(null)
    setUsingOfflineSamples(false)

    try {
      const filters = me?.id ? { assigned_to: me.id } : {}
      const result = await listLeads({
        page: 1,
        pageSize: 100,
        sortBy: 'discovered_at',
        sortOrder: 'desc',
        filters,
      })

      const items = Array.isArray(result?.items) ? result.items : []

      if (items.length === 0 && USE_MOCKS) {
        setLeads(
          MOCK_LEADS.slice(0, 5).map((lead) => ({
            ...lead,
            assigned_to: me?.id || 'mock-user',
          }))
        )
        setUsingOfflineSamples(true)
      } else {
        setLeads(items)
      }
    } catch (err) {
      setError(err?.message || 'Unable to load assigned leads.')
    } finally {
      setLoading(false)
    }
  }, [me?.id])

  useEffect(() => {
    loadAssignedLeads()
  }, [loadAssignedLeads])

  const handleLoadOfflineSamples = () => {
    setLeads(
      MOCK_LEADS.slice(0, 5).map((lead) => ({
        ...lead,
        assigned_to: me?.id || 'local-user',
      }))
    )
    setUsingOfflineSamples(true)
    setError(null)
  }

  const handleLeadEnriched = (leadId, enrichmentResponse) => {
    setLeads((prev) =>
      prev.map((lead) => {
        if (lead.id !== leadId) return lead
        const existing = Array.isArray(lead.contacts) ? lead.contacts : []
        const newContact = enrichmentResponse?.contact
        const updatedContacts = newContact
          ? [newContact, ...existing.filter((c) => c.id !== newContact.id)]
          : existing
        const hasDetails = Boolean(
          newContact?.email ||
            newContact?.phone ||
            newContact?.linkedin_url ||
            (Array.isArray(newContact?.methods) && newContact.methods.length > 0)
        )
        return {
          ...lead,
          contacts: updatedContacts,
          status: hasDetails ? 'verified' : 'needs_research',
        }
      })
    )
  }

  const filteredLeads = useMemo(() => {
    const query = search.trim().toLowerCase()
    return leads.filter((lead) => {
      if (statusFilter !== 'all' && lead.status !== statusFilter) return false
      if (query) {
        const haystack = `${lead.organization_name || ''} ${lead.title || ''} ${lead.location || ''}`.toLowerCase()
        if (!haystack.includes(query)) return false
      }
      return true
    })
  }, [leads, search, statusFilter])

  return (
    <div style={{ padding: '24px', maxWidth: '1200px', margin: '0 auto', display: 'flex', flexDirection: 'column', gap: '20px' }}>
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'flex-start',
          flexWrap: 'wrap',
          gap: '16px',
          borderBottom: '1px solid var(--color-border)',
          paddingBottom: '16px',
        }}
      >
        <div>
          <h1 style={{ margin: 0, fontSize: '22px', fontWeight: 700, color: 'var(--color-text-main)' }}>
            My Assigned Leads
          </h1>
          <p style={{ margin: '4px 0 0 0', fontSize: '13px', color: 'var(--color-text-muted)' }}>
            Review leads claimed by you and run inline HR contact enrichment via ContactOut or Snov.io.
          </p>
        </div>

        <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
          <Button variant="secondary" onClick={loadAssignedLeads} disabled={loading}>
            Refresh
          </Button>
          <Button onClick={() => navigate('/pipeline')}>Browse Lead Pipeline</Button>
        </div>
      </div>

      {usingOfflineSamples && (
        <div
          style={{
            padding: '10px 14px',
            borderRadius: 'var(--radius-md)',
            border: '1px solid var(--color-border)',
            backgroundColor: 'var(--color-primary-light)',
            color: 'var(--color-primary)',
            fontSize: '13px',
          }}
        >
          Showing offline sample assigned leads for preview. Connect the backend to view live claimed leads.
        </div>
      )}

      {error && <ErrorBanner message={error} onRetry={loadAssignedLeads} />}

      <div
        style={{
          display: 'flex',
          gap: '12px',
          flexWrap: 'wrap',
          alignItems: 'flex-end',
          padding: '14px 16px',
          backgroundColor: 'var(--color-bg-surface)',
          border: '1px solid var(--color-border)',
          borderRadius: 'var(--radius-md)',
        }}
      >
        <div style={{ flex: '1 1 240px' }}>
          <Input
            label="Search Assigned Leads"
            placeholder="Search by company, job title, or city..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <div style={{ width: '200px' }}>
          <Select
            label="Status"
            options={STATUS_FILTER_OPTIONS}
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
          />
        </div>
      </div>

      {loading ? (
        <div style={{ display: 'flex', justifyContent: 'center', padding: '48px' }}>
          <Spinner />
        </div>
      ) : filteredLeads.length === 0 ? (
        <EmptyState
          title="No assigned leads found"
          message={
            leads.length === 0
              ? 'You have no leads claimed yet. Claim leads from the Lead Pipeline, or load sample leads to test enrichment offline.'
              : 'No assigned leads match your current search or status filter.'
          }
          action={
            <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', justifyContent: 'center' }}>
              <Button onClick={() => navigate('/pipeline')}>Go to Lead Pipeline</Button>
              {leads.length === 0 && (
                <Button variant="secondary" onClick={handleLoadOfflineSamples}>
                  Load Sample Assigned Leads
                </Button>
              )}
            </div>
          }
        />
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          {filteredLeads.map((lead) => {
            const statusInfo = STATUS_BADGE_MAP[lead.status] || {
              label: lead.status || 'Unknown',
              variant: 'neutral',
            }

            return (
              <div
                key={lead.id}
                style={{
                  backgroundColor: 'var(--color-bg-surface)',
                  border: '1px solid var(--color-border)',
                  borderRadius: 'var(--radius-lg)',
                  padding: '20px',
                  boxShadow: 'var(--shadow-sm)',
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'flex-start',
                    flexWrap: 'wrap',
                    gap: '12px',
                  }}
                >
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                      <h2 style={{ margin: 0, fontSize: '16px', fontWeight: 600, color: 'var(--color-text-main)' }}>
                        {lead.organization_name || 'Unknown Organization'}
                      </h2>
                      <Badge variant={statusInfo.variant}>{statusInfo.label}</Badge>
                      {lead.source_name && <Badge variant="neutral">{lead.source_name}</Badge>}
                    </div>
                    <p style={{ margin: '4px 0 0 0', fontSize: '14px', color: 'var(--color-text-muted)' }}>
                      {lead.title || 'Untitled Role'}
                    </p>
                  </div>

                  <ScoreBadge
                    score={lead.score ?? 0}
                    band={lead.score_band || 'low'}
                    reasons={lead.score_reasons || []}
                  />
                </div>

                <div
                  style={{
                    display: 'flex',
                    flexWrap: 'wrap',
                    gap: '16px',
                    marginTop: '12px',
                    fontSize: '13px',
                    color: 'var(--color-text-muted)',
                  }}
                >
                  <span>Location: {lead.location || '—'}</span>
                  <span>Experience: {formatExperience(lead.experience_min, lead.experience_max)}</span>
                  <span>Compensation: {lead.salary_text || '—'}</span>
                  <span>Discovered: {formatDate(lead.discovered_at)}</span>
                  {lead.source_url && (
                    <a
                      href={lead.source_url}
                      target="_blank"
                      rel="noreferrer"
                      style={{ color: 'var(--color-primary)', fontWeight: 500 }}
                    >
                      View Listing
                    </a>
                  )}
                </div>

                <EnrichContactPanel
                  lead={lead}
                  canEnrich={canEnrich}
                  onEnriched={handleLeadEnriched}
                />
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
