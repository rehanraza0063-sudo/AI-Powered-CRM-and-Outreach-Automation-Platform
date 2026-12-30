/* @vitest-environment jsdom */
import React from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import DraftEditorPage from './DraftEditorPage'
import { fetchDraft, updateDraft } from '../../api/drafts'

vi.mock('../../api/drafts', () => ({
  createDraft: vi.fn(),
  draftsUseMocks: false,
  fetchDraft: vi.fn(),
  updateDraft: vi.fn()
}))

const savedDraft = {
  draft_id: '00000000-0000-4000-8000-000000000001',
  campaign_id: '00000000-0000-4000-8000-000000000002',
  opportunity_id: '00000000-0000-4000-8000-000000000003',
  recipient_contact_method_id: '00000000-0000-4000-8000-000000000004',
  model: 'server-template',
  prompt_version: 'draft-template-v1',
  ai_output: {
    subject: 'Original subject',
    body: 'Original body',
    personalization_summary: 'Grounded summary',
    claims_used: [],
    missing_information_warnings: [],
    confidence_note: 'Grounded confidence note'
  },
  edited_subject: null,
  edited_body: null,
  input_refs: { opportunity: { role: 'Engineer', company: 'Example Co', recruiter_name: 'Recruiter' }, facts: [] }
}

function renderPage() {
  return render(
    <MemoryRouter initialEntries={[`/campaigns?draftId=${savedDraft.draft_id}`]}>
      <Routes>
        <Route path="/campaigns" element={<DraftEditorPage />} />
      </Routes>
    </MemoryRouter>
  )
}
describe('FE-22 DraftEditorPage backend integration', () => {
  afterEach(() => {
    cleanup()
  })

  beforeEach(() => {
    vi.clearAllMocks()
    fetchDraft.mockResolvedValue(savedDraft)
    updateDraft.mockResolvedValue({
      ...savedDraft,
      edited_subject: 'Updated subject',
      edited_body: 'Updated body',
      status: 'needs_review'
    })
  })

  it('creates a persisted draft when campaign context is supplied', async () => {
    const { createDraft } = await import('../../api/drafts')
    createDraft.mockResolvedValue(savedDraft)
    render(
      <MemoryRouter initialEntries={[`/campaigns?campaignId=${savedDraft.campaign_id}&opportunityId=${savedDraft.opportunity_id}&recipientContactMethodId=${savedDraft.recipient_contact_method_id}`]}>
        <Routes>
          <Route path="/campaigns" element={<DraftEditorPage />} />
        </Routes>
      </MemoryRouter>
    )

    expect(await screen.findByDisplayValue('Original subject')).toBeTruthy()
    expect(createDraft).toHaveBeenCalledWith({
      campaignId: savedDraft.campaign_id,
      opportunityId: savedDraft.opportunity_id,
      recipientContactMethodId: savedDraft.recipient_contact_method_id,
      tone: 'hr'
    })
  })

  it('allows retrying draft creation after a backend failure', async () => {
    const { createDraft } = await import('../../api/drafts')
    createDraft
      .mockRejectedValueOnce(new Error('Temporary backend failure'))
      .mockResolvedValueOnce(savedDraft)

    render(
      <MemoryRouter initialEntries={[`/campaigns?campaignId=${savedDraft.campaign_id}&opportunityId=${savedDraft.opportunity_id}&recipientContactMethodId=${savedDraft.recipient_contact_method_id}`]}>
        <Routes>
          <Route path="/campaigns" element={<DraftEditorPage />} />
        </Routes>
      </MemoryRouter>
    )

    expect(await screen.findByText('Temporary backend failure')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))

    expect(await screen.findByDisplayValue('Original subject')).toBeTruthy()
    expect(createDraft).toHaveBeenCalledTimes(2)
  })

  it('loads the persisted draft from the API and saves edits through the API', async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem')
    renderPage()

    expect(await screen.findByDisplayValue('Original subject')).toBeTruthy()
    expect(fetchDraft).toHaveBeenCalledWith(savedDraft.draft_id)

    fireEvent.change(screen.getByLabelText('Subject'), { target: { value: 'Updated subject' } })
    fireEvent.change(screen.getByLabelText('Email body'), { target: { value: 'Updated body' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save Edits' }))

    await waitFor(() => {
      expect(updateDraft).toHaveBeenCalledWith({
        draftId: savedDraft.draft_id,
        subject: 'Updated subject',
        body: 'Updated body'
      })
    })
    expect(await screen.findByText('Edits saved to the backend.')).toBeTruthy()
    expect(setItem).not.toHaveBeenCalled()
    setItem.mockRestore()
  })
})
