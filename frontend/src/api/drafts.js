/**
 * FE-22 draft API.
 * Real backend requests are the default. Local fixtures are used only when
 * VITE_USE_MOCKS=true; draft content is never persisted in browser storage.
 */
import { apiClient } from './client'

const USE_MOCKS = import.meta.env.VITE_USE_MOCKS === 'true'

const MOCK_DRAFT = {
  draft_id: 'draft-mock-fe22-001',
  model: 'mock-mode',
  prompt_version: 'mock-fixture-v1',
  ai_output: {
    subject: 'Following up about your open role',
    body: 'Hello,\n\nI wanted to reach out about the opportunity. Would you be available for a short conversation?\n\nBest regards',
    personalization_summary: 'Mock draft for local UI development only.',
    claims_used: [],
    missing_information_warnings: ['Mock mode is enabled; this is not a generated production draft.'],
    confidence_note: 'No model confidence is available in mock mode.'
  },
  edited_subject: null,
  edited_body: null,
  input_refs: { opportunity: {}, facts: [] }
}

const mockDrafts = new Map([[MOCK_DRAFT.draft_id, structuredClone(MOCK_DRAFT)]])

function normalizeDraft(draft) {
  if (!draft || typeof draft !== 'object' || !draft.draft_id || !draft.ai_output) {
    throw new Error('The draft API returned an invalid response.')
  }
  return draft
}

export async function fetchDraft(draftId) {
  if (!draftId) throw new Error('A draft ID is required to load a draft.')
  if (USE_MOCKS) {
    const draft = mockDrafts.get(draftId) || { ...structuredClone(MOCK_DRAFT), draft_id: draftId }
    mockDrafts.set(draftId, draft)
    return normalizeDraft(structuredClone(draft))
  }
  return normalizeDraft(await apiClient(`/drafts/${encodeURIComponent(draftId)}`, { method: 'GET' }))
}

export async function createDraft({ campaignId, opportunityId, recipientContactMethodId, tone = 'hr' }) {
  if (!campaignId || !opportunityId || !recipientContactMethodId) {
    throw new Error('Campaign, opportunity and recipient contact method IDs are required to generate a draft.')
  }
  if (USE_MOCKS) {
    const draft = {
      ...structuredClone(MOCK_DRAFT),
      draft_id: `draft-mock-${Date.now()}`,
      ai_output: { ...structuredClone(MOCK_DRAFT.ai_output), confidence_note: `Mock tone: ${tone}` }
    }
    mockDrafts.set(draft.draft_id, draft)
    return normalizeDraft(draft)
  }
  return normalizeDraft(await apiClient(`/campaigns/${encodeURIComponent(campaignId)}/drafts`, {
    method: 'POST',
    body: JSON.stringify({
      opportunity_id: opportunityId,
      recipient_contact_method_id: recipientContactMethodId,
      tone
    })
  }))
}

export async function updateDraft({ draftId, subject, body }) {
  if (!draftId) throw new Error('A draft ID is required to save edits.')
  if (typeof subject !== 'string' || !subject.trim() || subject.length > 80) {
    throw new Error('Subject must contain 1–80 characters.')
  }
  if (typeof body !== 'string' || !body.trim()) {
    throw new Error('Email body cannot be empty.')
  }
  if (USE_MOCKS) {
    const existing = mockDrafts.get(draftId) || { ...structuredClone(MOCK_DRAFT), draft_id: draftId }
    const updated = { ...existing, edited_subject: subject, edited_body: body }
    mockDrafts.set(draftId, updated)
    return structuredClone(updated)
  }
  return normalizeDraft(await apiClient(`/drafts/${encodeURIComponent(draftId)}`, {
    method: 'PATCH',
    body: JSON.stringify({ subject, body })
  }))
}

export const draftsUseMocks = USE_MOCKS
