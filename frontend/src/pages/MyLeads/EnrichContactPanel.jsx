import React, { useCallback, useMemo, useState } from 'react'
import { Badge } from '../../components/ui/Badge'
import { Button } from '../../components/ui/Button'
import { ErrorBanner } from '../../components/feedback/Spinner'
import EnrichConfirmModal from '../EnrichmentQueue/EnrichConfirmModal'
import {
  DEFAULT_PROVIDER,
  PROVIDERS,
  enrichLead,
  getCreditBudget,
  providerLabel,
} from '../../api/enrichment'

// Matches backend/app/services/enrichment_service.py (1 credit per lookup for both ContactOut & Snov.io)
const BACKEND_CREDITS_PER_LOOKUP = { contactout: 1, snov: 1 }
function getEstimatedCredits(provider) {
  return BACKEND_CREDITS_PER_LOOKUP[provider] ?? 1
}

/**
 * Normalizes contact details returned by either the backend enrichment service
 * ({ email, phone, linkedin_url }) or OpenAPI ContactDetail ({ name, role_title, methods: [...] }).
 */
function normalizeContact(contact) {
  if (!contact) return null

  const methods = Array.isArray(contact.methods) ? contact.methods : []
  const findMethod = (kinds) => methods.find((m) => kinds.includes(m.kind))

  const emailMethod = findMethod(['email'])
  const phoneMethod = findMethod(['phone'])
  const linkedinMethod = findMethod(['linkedin_url', 'linkedin'])

  const email = emailMethod?.value || contact.email || null
  const emailStatus = emailMethod?.verified_status || contact.email_verified_status || null
  const phone = phoneMethod?.value || contact.phone || null
  const linkedinUrl = linkedinMethod?.value || contact.linkedin_url || contact.linkedin || null

  if (!email && !phone && !linkedinUrl && !contact.name) {
    return null
  }

  return {
    id: contact.id || 'enriched-contact',
    name: contact.name || null,
    roleTitle: contact.role_title || null,
    email,
    emailStatus,
    phone,
    linkedinUrl,
    provenance: emailMethod?.provenance || phoneMethod?.provenance || linkedinMethod?.provenance || null,
  }
}

function getEmailBadgeVariant(status) {
  if (status === 'deliverable' || status === 'verified') return 'success'
  if (status === 'undeliverable' || status === 'failed') return 'danger'
  if (status === 'catch_all' || status === 'risky') return 'warning'
  return 'info'
}

/**
 * FE-40: Built-in inline Contact Enrichment Panel inside My Leads.
 *
 * Allows choosing ContactOut or Snov.io, displays estimated credit cost and
 * remaining budget, requires confirmation via EnrichConfirmModal, calls
 * POST /leads/{id}/enrich through src/api/enrichment.js, and renders returned
 * verified email, phone number, and LinkedIn profile inline on the lead card.
 */
export default function EnrichContactPanel({ lead, canEnrich = true, onEnriched }) {
  const [isOpen, setIsOpen] = useState(false)
  const [provider, setProvider] = useState(DEFAULT_PROVIDER)
  const [budget, setBudget] = useState(null)
  const [budgetLoading, setBudgetLoading] = useState(false)
  const [isConfirmOpen, setIsConfirmOpen] = useState(false)
  const [enrichmentResult, setEnrichmentResult] = useState(null)
  const [error, setError] = useState(null)

  const existingContacts = useMemo(() => {
    const rawList = Array.isArray(lead?.contacts) ? lead.contacts : []
    return rawList.map(normalizeContact).filter(Boolean)
  }, [lead?.contacts])

  const displayedContacts = useMemo(() => {
    const enrichedContact = normalizeContact(enrichmentResult?.contact)
    if (!enrichedContact) return existingContacts
    const withoutDup = existingContacts.filter((c) => c.id !== enrichedContact.id)
    return [enrichedContact, ...withoutDup]
  }, [enrichmentResult, existingContacts])

  const estimatedCost = getEstimatedCredits(provider)
  const remainingDaily = budget ? Math.max(0, budget.dailyBudget - budget.dailyUsed) : null
  const remainingMonthly = budget ? Math.max(0, budget.monthlyBudget - budget.monthlyUsed) : null

  const loadBudget = useCallback(async () => {
    setBudgetLoading(true)
    try {
      const data = await getCreditBudget()
      setBudget(data)
    } catch (err) {
      setError(err?.message || 'Unable to load credit budget.')
    } finally {
      setBudgetLoading(false)
    }
  }, [])

  const handleTogglePanel = () => {
    const nextOpen = !isOpen
    setIsOpen(nextOpen)
    setError(null)
    if (nextOpen && !budget) {
      loadBudget()
    }
  }

  const handleOpenConfirm = async () => {
    setError(null)
    if (!budget) {
      await loadBudget()
    }
    setIsConfirmOpen(true)
  }

  const handleConfirmEnrich = async () => {
    setError(null)
    try {
      const res = await enrichLead(lead.id, {
        provider,
        confirmedCredits: estimatedCost,
      })

      setEnrichmentResult(res)
      setIsConfirmOpen(false)
      setIsOpen(false)

      // Update local budget snapshot after a successful lookup
      const used = res?.credits_used ?? estimatedCost
      setBudget((prev) =>
        prev
          ? {
              ...prev,
              dailyUsed: prev.dailyUsed + used,
              monthlyUsed: prev.monthlyUsed + used,
            }
          : prev
      )

      onEnriched?.(lead.id, res)
    } catch (err) {
      setIsConfirmOpen(false)
      setError(err?.message || 'Enrichment request failed. Please try again.')
    }
  }

  const noContactReturned =
    enrichmentResult && !normalizeContact(enrichmentResult.contact)

  return (
    <div
      style={{
        marginTop: '12px',
        paddingTop: '12px',
        borderTop: '1px solid var(--color-border)',
        display: 'flex',
        flexDirection: 'column',
        gap: '12px',
      }}
    >
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: '8px',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          <span style={{ fontSize: '13px', fontWeight: 600, color: 'var(--color-text-main)' }}>
            HR &amp; Recruiter Contact
          </span>
          {enrichmentResult && (
            <Badge variant="success">
              Enriched via {providerLabel(enrichmentResult.provider || provider)} (
              {enrichmentResult.credits_used ?? estimatedCost} credit
              {(enrichmentResult.credits_used ?? estimatedCost) === 1 ? '' : 's'})
            </Badge>
          )}
        </div>

        {canEnrich ? (
          <Button
            variant={isOpen ? 'secondary' : 'primary'}
            onClick={handleTogglePanel}
            style={{ padding: '6px 12px', fontSize: '13px' }}
          >
            {isOpen
              ? 'Close'
              : displayedContacts.length > 0
                ? 'Find Another Contact'
                : 'Find HR Contact'}
          </Button>
        ) : (
          <span style={{ fontSize: '12px', color: 'var(--color-text-muted)' }}>
            Enrichment requires researcher or admin role
          </span>
        )}
      </div>

      {error && <ErrorBanner message={error} />}

      {noContactReturned && (
        <div
          style={{
            padding: '10px 12px',
            borderRadius: 'var(--radius-md)',
            backgroundColor: 'var(--color-score-medium-bg)',
            color: 'var(--color-score-medium)',
            fontSize: '13px',
          }}
        >
          Lookup completed, but no verified contact details were found for this lead. Marked for manual research.
        </div>
      )}

      {displayedContacts.length > 0 && (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
            gap: '10px',
          }}
        >
          {displayedContacts.map((contact) => (
            <div
              key={contact.id}
              style={{
                padding: '12px',
                borderRadius: 'var(--radius-md)',
                backgroundColor: 'var(--color-bg-subtle)',
                border: '1px solid var(--color-border)',
                display: 'flex',
                flexDirection: 'column',
                gap: '6px',
                fontSize: '13px',
              }}
            >
              {(contact.name || contact.roleTitle) && (
                <div style={{ fontWeight: 600, color: 'var(--color-text-main)' }}>
                  {contact.name || 'Contact'}
                  {contact.roleTitle && (
                    <span style={{ fontWeight: 400, color: 'var(--color-text-muted)' }}>
                      {' '}· {contact.roleTitle}
                    </span>
                  )}
                </div>
              )}

              <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                <span style={{ color: 'var(--color-text-muted)' }}>Email:</span>
                {contact.email ? (
                  <>
                    <a
                      href={`mailto:${contact.email}`}
                      style={{ color: 'var(--color-primary)', fontWeight: 500, wordBreak: 'break-all' }}
                    >
                      {contact.email}
                    </a>
                    <Badge variant={getEmailBadgeVariant(contact.emailStatus)}>
                      {contact.emailStatus ? contact.emailStatus.replace('_', ' ') : 'verified'}
                    </Badge>
                  </>
                ) : (
                  <span style={{ color: 'var(--color-text-light)' }}>—</span>
                )}
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                <span style={{ color: 'var(--color-text-muted)' }}>Phone:</span>
                {contact.phone ? (
                  <span style={{ color: 'var(--color-text-main)', fontWeight: 500 }}>
                    {contact.phone}
                  </span>
                ) : (
                  <span style={{ color: 'var(--color-text-light)' }}>—</span>
                )}
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                <span style={{ color: 'var(--color-text-muted)' }}>LinkedIn:</span>
                {contact.linkedinUrl ? (
                  <a
                    href={contact.linkedinUrl}
                    target="_blank"
                    rel="noreferrer"
                    style={{ color: 'var(--color-primary)', fontWeight: 500, wordBreak: 'break-all' }}
                  >
                    View Profile
                  </a>
                ) : (
                  <span style={{ color: 'var(--color-text-light)' }}>—</span>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {isOpen && (
        <div
          style={{
            padding: '14px',
            borderRadius: 'var(--radius-md)',
            backgroundColor: 'var(--color-bg-subtle)',
            border: '1px solid var(--color-border)',
            display: 'flex',
            flexDirection: 'column',
            gap: '12px',
          }}
        >
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: '12px',
            }}
          >
            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
              <span style={{ fontSize: '12px', fontWeight: 600, color: 'var(--color-text-muted)' }}>
                Select Enrichment Provider
              </span>
              <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap' }}>
                {PROVIDERS.map((p) => {
                  const selected = provider === p.value
                  const cost = getEstimatedCredits(p.value)
                  return (
                    <label
                      key={p.value}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '6px',
                        padding: '6px 12px',
                        borderRadius: 'var(--radius-md)',
                        border: '1px solid',
                        borderColor: selected ? 'var(--color-primary)' : 'var(--color-border)',
                        backgroundColor: selected ? 'var(--color-primary-light)' : 'var(--color-bg-surface)',
                        color: selected ? 'var(--color-primary)' : 'var(--color-text-main)',
                        fontSize: '13px',
                        fontWeight: selected ? 600 : 500,
                        cursor: 'pointer',
                      }}
                    >
                      <input
                        type="radio"
                        name={`provider-${lead.id}`}
                        value={p.value}
                        checked={selected}
                        onChange={() => setProvider(p.value)}
                      />
                      <span>{p.label}</span>
                      <span style={{ fontSize: '12px', color: 'var(--color-text-muted)' }}>
                        ({cost} credit{cost === 1 ? '' : 's'})
                      </span>
                    </label>
                  )
                })}
              </div>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
              <div style={{ textAlign: 'right', fontSize: '12px', color: 'var(--color-text-muted)' }}>
                <div>
                  Estimated cost:{' '}
                  <strong style={{ color: 'var(--color-text-main)' }}>
                    {estimatedCost} credit{estimatedCost === 1 ? '' : 's'}
                  </strong>
                </div>
                <div>
                  {budgetLoading
                    ? 'Checking budget...'
                    : remainingDaily !== null
                      ? `Daily remaining: ${remainingDaily} · Monthly remaining: ${remainingMonthly}`
                      : 'Budget checked on confirm'}
                </div>
              </div>

              <Button onClick={handleOpenConfirm} disabled={budgetLoading}>
                Enrich Contact
              </Button>
            </div>
          </div>
        </div>
      )}

      <EnrichConfirmModal
        isOpen={isConfirmOpen}
        onClose={() => setIsConfirmOpen(false)}
        onConfirm={handleConfirmEnrich}
        provider={providerLabel(provider)}
        selectedCount={1}
        estimatedCredits={estimatedCost}
        remainingDailyCredits={remainingDaily}
        remainingMonthlyCredits={remainingMonthly}
      />
    </div>
  )
}
