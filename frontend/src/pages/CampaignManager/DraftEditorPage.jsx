import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { Badge } from '../../components/ui/Badge'
import { Spinner } from '../../components/feedback/Spinner'
import { createDraft, draftsUseMocks, fetchDraft, updateDraft } from '../../api/drafts'
import { DraftEditor } from './DraftEditor'

function getDraftContext(draft) {
  const refs = draft?.input_refs || {}
  const opportunity = refs.opportunity || {}
  const facts = Array.isArray(refs.facts) ? refs.facts : []
  return {
    opportunity: {
      role: opportunity.role || 'Not provided by the campaign workflow',
      company: opportunity.company || 'Not provided by the campaign workflow',
      recruiter_name: opportunity.recruiter_name || 'Not provided by the campaign workflow'
    },
    facts
  }
}

export default function DraftEditorPage() {
  const [searchParams] = useSearchParams()
  const draftId = searchParams.get('draftId')
  const campaignId = searchParams.get('campaignId')
  const opportunityId = searchParams.get('opportunityId')
  const recipientContactMethodId = searchParams.get('recipientContactMethodId')
  const tone = searchParams.get('tone') || 'hr'

  const [draft, setDraft] = useState(null)
  const [loading, setLoading] = useState(true)
  const [pageError, setPageError] = useState('')
  const requestSequence = useRef(0)
  const pendingGeneration = useRef({ key: null, promise: null })

  const loadDraft = useCallback(async () => {
    const requestId = ++requestSequence.current
    setLoading(true)
    setPageError('')
    try {
      let result
      if (draftId) {
        result = await fetchDraft(draftId)
      } else if (campaignId && opportunityId && recipientContactMethodId) {
        const generationKey = [campaignId, opportunityId, recipientContactMethodId, tone].join(':')
        if (pendingGeneration.current.key !== generationKey) {
          pendingGeneration.current = {
            key: generationKey,
            promise: createDraft({ campaignId, opportunityId, recipientContactMethodId, tone })
          }
        }
        result = await pendingGeneration.current.promise
      } else {
        throw new Error(
          'Draft context is missing. Open this screen with draftId, or provide campaignId, opportunityId and recipientContactMethodId from the campaign workflow.'
        )
      }
      if (requestId === requestSequence.current) setDraft(result)
    } catch (error) {
      // Allow a failed create request to be retried instead of reusing its
      // rejected promise on the next attempt.
      if (!draftId) pendingGeneration.current = { key: null, promise: null }
      if (requestId === requestSequence.current) {
        setPageError(error?.message || 'Unable to load the draft. Please try again.')
        setDraft(null)
      }
    } finally {
      if (requestId === requestSequence.current) setLoading(false)
    }
  }, [draftId, campaignId, opportunityId, recipientContactMethodId, tone])

  useEffect(() => {
    loadDraft()
    return () => { requestSequence.current += 1 }
  }, [loadDraft])

  async function handleSave({ draft_id, subject, body }) {
    const updated = await updateDraft({ draftId: draft_id, subject, body })
    setDraft((current) => current ? { ...current, ...updated } : updated)
  }

  const context = getDraftContext(draft)

  return (
    <div style={{ padding: 'var(--space-6)', maxWidth: '1440px', margin: '0 auto' }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 'var(--space-3)', marginBottom: 'var(--space-4)' }}>
        <div>
          <Link to="/campaigns" style={{ color: 'var(--color-primary)', fontSize: '13px', textDecoration: 'none' }}>
            ← Campaign Manager
          </Link>
          <h1 style={{ margin: '8px 0 0', fontSize: '22px', color: 'var(--color-text-main)' }}>AI Draft Review &amp; Editor</h1>
        </div>
        <Badge variant={draftsUseMocks ? 'warning' : 'success'}>
          {draftsUseMocks ? 'Mock fallback enabled' : 'Backend API mode'}
        </Badge>
      </div>

      {loading && (
        <div role="status" style={{ display: 'flex', alignItems: 'center', gap: '12px', padding: '24px' }}>
          <Spinner /> Loading draft from {draftsUseMocks ? 'mock fallback' : 'backend'}...
        </div>
      )}

      {!loading && pageError && (
        <div role="alert" style={{ padding: '16px', border: '1px solid var(--color-danger)', borderRadius: 'var(--radius-md)', color: 'var(--color-text-main)' }}>
          <p style={{ marginTop: 0 }}>{pageError}</p>
          <button type="button" onClick={loadDraft} style={{ cursor: 'pointer' }}>Retry</button>
        </div>
      )}

      {!loading && draft && (
        <DraftEditor
          key={draft.draft_id}
          draft={draft}
          initialEdits={
            typeof draft.edited_subject === 'string' && typeof draft.edited_body === 'string'
              ? { subject: draft.edited_subject, body: draft.edited_body }
              : undefined
          }
          opportunity={context.opportunity}
          facts={context.facts}
          campaignId={draft.campaign_id || campaignId}
          opportunityId={draft.opportunity_id || opportunityId}
          recipientContactMethodId={draft.recipient_contact_method_id || recipientContactMethodId}
          tone={tone}
          onSave={handleSave}
        />
      )}
    </div>
  )
}
