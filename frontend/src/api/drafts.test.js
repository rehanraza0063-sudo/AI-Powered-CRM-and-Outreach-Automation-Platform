import { beforeEach, describe, expect, it, vi } from 'vitest'
import { apiClient } from './client'
import { createDraft, fetchDraft, updateDraft } from './drafts'

vi.mock('./client', () => ({
  apiClient: vi.fn()
}))

const draft = {
  draft_id: '00000000-0000-4000-8000-000000000001',
  model: 'server-template',
  prompt_version: 'draft-template-v1',
  ai_output: {
    subject: 'Original subject',
    body: 'Original body',
    personalization_summary: '',
    claims_used: [],
    missing_information_warnings: [],
    confidence_note: ''
  }
}

describe('FE-22 draft API service', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('loads an existing draft from the backend', async () => {
    apiClient.mockResolvedValue(draft)

    await expect(fetchDraft(draft.draft_id)).resolves.toEqual(draft)
    expect(apiClient).toHaveBeenCalledWith(`/drafts/${draft.draft_id}`, { method: 'GET' })
  })

  it('creates a draft through the campaign backend endpoint', async () => {
    apiClient.mockResolvedValue(draft)

    await expect(createDraft({
      campaignId: 'campaign-1',
      opportunityId: 'opportunity-1',
      recipientContactMethodId: 'contact-1',
      tone: 'tpo'
    })).resolves.toEqual(draft)

    expect(apiClient).toHaveBeenCalledWith('/campaigns/campaign-1/drafts', {
      method: 'POST',
      body: JSON.stringify({
        opportunity_id: 'opportunity-1',
        recipient_contact_method_id: 'contact-1',
        tone: 'tpo'
      })
    })
  })

  it('saves edited subject and body through PATCH', async () => {
    apiClient.mockResolvedValue({ ...draft, edited_subject: 'Updated', edited_body: 'Updated body' })

    await updateDraft({ draftId: draft.draft_id, subject: 'Updated', body: 'Updated body' })

    expect(apiClient).toHaveBeenCalledWith(`/drafts/${draft.draft_id}`, {
      method: 'PATCH',
      body: JSON.stringify({ subject: 'Updated', body: 'Updated body' })
    })
  })

  it('rejects invalid edits before sending a request', async () => {
    await expect(updateDraft({ draftId: draft.draft_id, subject: ' ', body: 'Body' })).rejects.toThrow(
      'Subject must contain 1–80 characters.'
    )
    expect(apiClient).not.toHaveBeenCalled()
  })

  it('does not silently switch to mock data when the real backend request fails', async () => {
    const networkError = { status: 0, code: 'NETWORK_ERROR', message: 'Backend unavailable' }
    apiClient.mockRejectedValue(networkError)

    await expect(fetchDraft(draft.draft_id)).rejects.toEqual(networkError)
  })

  it('rejects malformed draft API responses', async () => {
    apiClient.mockResolvedValue({ draft_id: 'missing-ai-output' })
    await expect(fetchDraft('missing-ai-output')).rejects.toThrow('The draft API returned an invalid response.')
  })
})
