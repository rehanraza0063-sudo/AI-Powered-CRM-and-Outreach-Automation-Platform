/* @vitest-environment jsdom */

import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'

import ErrorCenterPage, { ErrorDetailPanel, ErrorTable } from './index'

const RECORDS = [
  {
    id: 'err_001', workflow: 'daily_discovery', job_id: 'job_a', correlation_id: 'corr_a',
    failed_step: 'fetch_listings', category: 'rate_limit', status: 'open', retry_count: 2,
    next_retry_at: '2026-11-21T14:30:00Z', owner: 'automation', replay_eligible: true,
    redacted_message: 'HTTP 429 Too Many Requests', payload_snapshot: { page: 7 },
    ai_suggestion: 'Increase the backoff window.',
  },
  {
    id: 'err_002', workflow: 'dispatch_send', job_id: 'job_b', correlation_id: 'corr_b',
    failed_step: 'provider_send', category: 'send_timeout', status: 'open', retry_count: 0,
    next_retry_at: null, owner: 'campaign_manager', replay_eligible: false,
    redacted_message: 'Socket timeout',
  },
  {
    id: 'err_003', workflow: 'draft_generation', job_id: 'job_c', correlation_id: 'corr_c',
    failed_step: 'fact_check', category: 'ai_output_invalid', status: 'resolved', retry_count: 1,
    next_retry_at: null, owner: 'ai', replay_eligible: true, redacted_message: 'Schema invalid',
    resolution_notes: 'Fixed by retry',
  },
]

function panelError(overrides = {}) {
  return {
    id: 'err_x', workflow: 'wf', job_id: 'job_x', correlation_id: 'corr_x', failed_step: 'step',
    category: 'rate_limit', status: 'open', retry_count: 0, next_retry_at: null, owner: 'automation',
    replay_eligible: true, stack_trace: 'trace', payload_snapshot: { a: 1 }, ai_suggestion: 'hint',
    ...overrides,
  }
}

function renderPanel(error, props = {}) {
  return render(<ErrorDetailPanel error={error} isOpen onClose={() => {}} {...props} />)
}

function replayButton() {
  return screen.getByRole('button', { name: 'Replay Job' })
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe('FE-28 ErrorTable', () => {
  it('shows every required column', () => {
    render(<ErrorTable errors={[]} />)
    for (const header of [
      'Workflow', 'Job ID', 'Correlation ID', 'Failed Step',
      'Error Category', 'Retry Count', 'Next Retry At', 'Owner',
    ]) {
      expect(screen.getByText(header)).toBeTruthy()
    }
  })

  it('renders a row per error and a dash for a missing retry time', () => {
    const rows = RECORDS.map((r) => ({
      id: r.id, workflow: r.workflow, job_id: r.job_id, correlation_id: r.correlation_id,
      failed_step: r.failed_step, category: r.category, status: r.status,
      retry_count: r.retry_count, next_retry_at: r.next_retry_at, owner: r.owner,
    }))
    render(<ErrorTable errors={rows} />)
    expect(screen.getByText('job_a')).toBeTruthy()
    expect(screen.getByText('job_b')).toBeTruthy()
    expect(screen.getAllByText('—').length).toBeGreaterThan(0)
  })
})

describe('FE-28 ErrorDetailPanel', () => {
  it('renders nothing when closed', () => {
    const { container } = render(<ErrorDetailPanel error={panelError()} isOpen={false} />)
    expect(container.innerHTML).toBe('')
  })

  it('shows trace, payload, AI suggestion and a notes input', () => {
    renderPanel(panelError())
    expect(screen.getByText('Redacted stack trace')).toBeTruthy()
    expect(screen.getByText('trace')).toBeTruthy()
    expect(screen.getByText('Payload snapshot')).toBeTruthy()
    expect(screen.getByText('hint')).toBeTruthy()
    expect(screen.getByLabelText('Resolution notes')).toBeTruthy()
  })

  it('closes on Escape', () => {
    const onClose = vi.fn()
    renderPanel(panelError(), { onClose })
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(onClose).toHaveBeenCalled()
  })

  it('enables Replay for a replayable open error', () => {
    renderPanel(panelError())
    expect(replayButton().disabled).toBe(false)
  })

  it.each(['send_timeout', 'provider_rejection', 'permanent_provider_rejection'])(
    'disables Replay for %s',
    (category) => {
      renderPanel(panelError({ category }))
      expect(replayButton().disabled).toBe(true)
    }
  )

  it('disables Replay when the backend says replay_eligible is false', () => {
    renderPanel(panelError({ replay_eligible: false }))
    expect(replayButton().disabled).toBe(true)
  })

  it('disables Replay while retrying, when resolved, and for roles without permission', () => {
    renderPanel(panelError({ status: 'retrying' }))
    expect(replayButton().disabled).toBe(true)
    cleanup()
    renderPanel(panelError({ status: 'resolved' }))
    expect(replayButton().disabled).toBe(true)
    cleanup()
    renderPanel(panelError(), { canReplay: false })
    expect(replayButton().disabled).toBe(true)
  })

  it('shows the saved resolution note and keeps Save note disabled until it changes', () => {
    renderPanel(panelError({ resolution_notes: 'Raised backoff' }))
    expect(screen.getByLabelText('Resolution notes').value).toBe('Raised backoff')
    expect(screen.getByRole('button', { name: 'Save note' }).disabled).toBe(true)
    fireEvent.change(screen.getByLabelText('Resolution notes'), { target: { value: 'Raised backoff to 30s' } })
    expect(screen.getByRole('button', { name: 'Save note' }).disabled).toBe(false)
  })

  it('sends the trimmed note when Save note is clicked', () => {
    const onSave = vi.fn()
    renderPanel(panelError(), { onSave })
    fireEvent.change(screen.getByLabelText('Resolution notes'), { target: { value: '  Fixed backoff  ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save note' }))
    expect(onSave).toHaveBeenCalledWith('err_x', { resolution_notes: 'Fixed backoff' })
  })

  it('marks an open error resolved and adds the note only when it changed', () => {
    const onSave = vi.fn()
    renderPanel(panelError(), { onSave })
    fireEvent.click(screen.getByRole('button', { name: 'Mark resolved' }))
    expect(onSave).toHaveBeenLastCalledWith('err_x', { status: 'resolved' })
    fireEvent.change(screen.getByLabelText('Resolution notes'), { target: { value: 'Done' } })
    fireEvent.click(screen.getByRole('button', { name: 'Mark resolved' }))
    expect(onSave).toHaveBeenLastCalledWith('err_x', { status: 'resolved', resolution_notes: 'Done' })
  })

  it('offers Reopen for a resolved error', () => {
    const onSave = vi.fn()
    renderPanel(panelError({ status: 'resolved' }), { onSave })
    fireEvent.click(screen.getByRole('button', { name: 'Reopen' }))
    expect(onSave).toHaveBeenCalledWith('err_x', { status: 'open' })
  })

  it('offers no status change while a retry is in progress', () => {
    renderPanel(panelError({ status: 'retrying' }))
    expect(screen.queryByRole('button', { name: 'Mark resolved' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Reopen' })).toBeNull()
    expect(screen.getByText('The status can be changed after the retry finishes.')).toBeTruthy()
  })

  it('shows the save result and disables the buttons while saving', () => {
    renderPanel(panelError(), { saveFeedback: { type: 'error', message: 'Could not save.' }, isSaving: true })
    expect(screen.getByRole('alert').textContent).toContain('Could not save.')
    expect(screen.getByRole('button', { name: 'Saving...' }).disabled).toBe(true)
    expect(screen.getByRole('button', { name: 'Mark resolved' }).disabled).toBe(true)
  })

  it('passes the error to onReplay when clicked', () => {
    const onReplay = vi.fn()
    const error = panelError()
    renderPanel(error, { onReplay })
    fireEvent.click(replayButton())
    expect(onReplay).toHaveBeenCalledWith(error)
  })
})

describe('FE-28 ErrorCenterPage', () => {
  beforeEach(() => {
    localStorage.clear()
    sessionStorage.clear()
    vi.stubEnv('VITE_USE_MOCKS', 'false')
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url, options = {}) => {
        if (String(url).endsWith('/replay') && options.method === 'POST') {
          return { ok: true, status: 200, json: async () => ({ status: 'replay_queued' }) }
        }
        return { ok: true, status: 200, json: async () => RECORDS }
      })
    )
  })

  it('blocks roles that are not developer or admin', () => {
    render(<ErrorCenterPage currentUser={{ role: 'researcher' }} />)
    expect(screen.getByText('Error Center is restricted')).toBeTruthy()
    expect(fetch).not.toHaveBeenCalled()
  })

  it('loads errors and filters by category and status', async () => {
    render(<ErrorCenterPage currentUser={{ role: 'developer' }} />)
    await screen.findByText('job_a')
    expect(screen.getByText('job_b')).toBeTruthy()
    expect(screen.getByText('job_c')).toBeTruthy()

    fireEvent.change(screen.getByLabelText('Filter by error category'), { target: { value: 'send_timeout' } })
    expect(screen.queryByText('job_a')).toBeNull()
    expect(screen.getByText('job_b')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }))
    fireEvent.change(screen.getByLabelText('Filter by status'), { target: { value: 'resolved' } })
    expect(screen.getByText('job_c')).toBeTruthy()
    expect(screen.queryByText('job_a')).toBeNull()
  })

  it('shows an empty state when nothing matches the filters', async () => {
    render(<ErrorCenterPage currentUser={{ role: 'admin' }} />)
    await screen.findByText('job_a')
    fireEvent.change(screen.getByLabelText('Filter by error category'), { target: { value: 'credit_exhaustion' } })
    expect(screen.getByText('No errors match these filters')).toBeTruthy()
  })

  it('opens the slide-over and replays an eligible job', async () => {
    render(<ErrorCenterPage currentUser={{ role: 'developer' }} />)
    await screen.findByText('job_a')
    fireEvent.click(screen.getByRole('button', { name: 'View details for job job_a' }))

    const dialog = screen.getByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Replay Job' }))

    await waitFor(() => expect(screen.getByText('Replay queued for job job_a.')).toBeTruthy())
    const call = fetch.mock.calls.find(([url]) => String(url).endsWith('/error_center/err_001/replay'))
    expect(call[1].method).toBe('POST')
  })

  it('keeps Replay disabled for a send timeout in the slide-over', async () => {
    render(<ErrorCenterPage currentUser={{ role: 'admin' }} />)
    await screen.findByText('job_b')
    fireEvent.click(screen.getByRole('button', { name: 'View details for job job_b' }))
    expect(within(screen.getByRole('dialog')).getByRole('button', { name: 'Replay Job' }).disabled).toBe(true)
  })
})

describe('FE-28 mock and fallback behaviour', () => {
  let errorSpy
  let warnSpy

  beforeEach(() => {
    sessionStorage.clear()
    errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
  })

  afterEach(() => {
    errorSpy.mockRestore()
    warnSpy.mockRestore()
  })

  function expectQuietConsole() {
    expect(errorSpy).not.toHaveBeenCalled()
    expect(warnSpy).not.toHaveBeenCalled()
  }

  it('uses sample data without any request when mock mode is on', async () => {
    vi.stubEnv('VITE_USE_MOCKS', 'true')
    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy)
    render(<ErrorCenterPage currentUser={{ role: 'developer' }} />)
    await screen.findByText('job_sample_01')
    expect(screen.getByText(/Showing sample data/)).toBeTruthy()
    expect(fetchSpy).not.toHaveBeenCalled()
    expectQuietConsole()
  })

  it('falls back to sample data when the backend is unreachable', async () => {
    vi.stubEnv('VITE_USE_MOCKS', 'false')
    const fetchSpy = vi.fn(async () => {
      throw new TypeError('Failed to fetch')
    })
    vi.stubGlobal('fetch', fetchSpy)
    render(<ErrorCenterPage currentUser={{ role: 'developer' }} />)
    await screen.findByText('job_sample_01')
    expect(screen.getByText(/Showing sample data/)).toBeTruthy()
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    expectQuietConsole()
  })

  it.each([404, 501, 502, 503, 504])('falls back to sample data on HTTP %i', async (status) => {
    vi.stubEnv('VITE_USE_MOCKS', 'false')
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: false, status, statusText: 'Unavailable', json: async () => ({}) }))
    )
    render(<ErrorCenterPage currentUser={{ role: 'developer' }} />)
    await screen.findByText('job_sample_01')
    expect(screen.getByText(/Showing sample data/)).toBeTruthy()
    expectQuietConsole()
  })

  it('shows an error banner and no sample data on HTTP 403', async () => {
    vi.stubEnv('VITE_USE_MOCKS', 'false')
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: false,
        status: 403,
        statusText: 'Forbidden',
        json: async () => ({ message: 'Forbidden' }),
      }))
    )
    render(<ErrorCenterPage currentUser={{ role: 'developer' }} />)
    await screen.findByText(/Forbidden/)
    expect(screen.queryByText('job_sample_01')).toBeNull()
    expect(screen.queryByText(/Showing sample data/)).toBeNull()
  })

  it('sends a single request when the page mounts twice under StrictMode', async () => {
    vi.stubEnv('VITE_USE_MOCKS', 'false')
    const fetchSpy = vi.fn(async () => {
      throw new TypeError('Failed to fetch')
    })
    vi.stubGlobal('fetch', fetchSpy)
    render(
      <React.StrictMode>
        <ErrorCenterPage currentUser={{ role: 'developer' }} />
      </React.StrictMode>
    )
    await screen.findByText('job_sample_01')
    expect(fetchSpy).toHaveBeenCalledTimes(1)
  })

  it('saves notes and status in sample data mode without any request', async () => {
    vi.stubEnv('VITE_USE_MOCKS', 'true')
    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy)
    render(<ErrorCenterPage currentUser={{ role: 'developer' }} />)
    await screen.findByText('job_sample_05')
    fireEvent.click(screen.getByRole('button', { name: 'View details for job job_sample_05' }))
    fireEvent.change(screen.getByLabelText('Resolution notes'), { target: { value: 'Selector updated' } })
    fireEvent.click(screen.getByRole('button', { name: 'Mark resolved' }))
    await screen.findByText('Marked as resolved.')
    expect(within(screen.getByRole('dialog')).getByRole('button', { name: 'Reopen' })).toBeTruthy()
    expect(fetchSpy).not.toHaveBeenCalled()
    expectQuietConsole()
  })

  it('replays a sample error without any request', async () => {
    vi.stubEnv('VITE_USE_MOCKS', 'true')
    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy)
    render(<ErrorCenterPage currentUser={{ role: 'developer' }} />)
    await screen.findByText('job_sample_01')
    fireEvent.click(screen.getByRole('button', { name: 'View details for job job_sample_01' }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Replay Job' }))
    await screen.findByText('Replay queued for job job_sample_01.')
    expect(fetchSpy).not.toHaveBeenCalled()
    expectQuietConsole()
  })
})

describe('FE-28 resolution persistence', () => {
  let patchResponder

  beforeEach(() => {
    sessionStorage.clear()
    vi.stubEnv('VITE_USE_MOCKS', 'false')
    patchResponder = (body) => ({ ok: true, status: 200, json: async () => ({ ...RECORDS[0], ...body }) })
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url, options = {}) => {
        if (options.method === 'PATCH') return patchResponder(JSON.parse(options.body))
        return { ok: true, status: 200, json: async () => RECORDS }
      })
    )
  })

  function patchCalls() {
    return fetch.mock.calls.filter(([, options]) => options?.method === 'PATCH')
  }

  async function openFirstError() {
    render(<ErrorCenterPage currentUser={{ role: 'developer' }} />)
    await screen.findByText('job_a')
    fireEvent.click(screen.getByRole('button', { name: 'View details for job job_a' }))
  }

  it('shows a resolution note that came from the server', async () => {
    render(<ErrorCenterPage currentUser={{ role: 'developer' }} />)
    await screen.findByText('job_c')
    fireEvent.click(screen.getByRole('button', { name: 'View details for job job_c' }))
    expect(screen.getByLabelText('Resolution notes').value).toBe('Fixed by retry')
  })

  it('saves a note to the server and shows it after reopening', async () => {
    await openFirstError()
    fireEvent.change(screen.getByLabelText('Resolution notes'), { target: { value: 'Check backoff' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save note' }))
    await screen.findByText('Note saved.')

    const [url, options] = patchCalls()[0]
    expect(String(url)).toMatch(/\/error_center\/err_001$/)
    expect(JSON.parse(options.body)).toEqual({ resolution_notes: 'Check backoff' })

    fireEvent.click(screen.getByRole('button', { name: 'Close error details' }))
    fireEvent.click(screen.getByRole('button', { name: 'View details for job job_a' }))
    expect(screen.getByLabelText('Resolution notes').value).toBe('Check backoff')
    expect(sessionStorage.getItem('error_center_notes')).toBeNull()
  })

  it('marks an error resolved on the server and updates the panel', async () => {
    await openFirstError()
    fireEvent.click(screen.getByRole('button', { name: 'Mark resolved' }))
    await screen.findByText('Marked as resolved.')

    expect(JSON.parse(patchCalls()[0][1].body)).toEqual({ status: 'resolved' })
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByRole('button', { name: 'Reopen' })).toBeTruthy()
    expect(within(dialog).getByRole('button', { name: 'Replay Job' }).disabled).toBe(true)
  })

  it('keeps the text and explains when the server cannot save (404)', async () => {
    patchResponder = () => ({
      ok: false,
      status: 404,
      statusText: 'Not Found',
      json: async () => ({ message: 'Not Found' }),
    })
    await openFirstError()
    fireEvent.change(screen.getByLabelText('Resolution notes'), { target: { value: 'Unsaved text' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save note' }))
    await screen.findByText(/may not be available yet/)
    expect(screen.getByLabelText('Resolution notes').value).toBe('Unsaved text')
  })

  it('shows the server message when the change is refused (409)', async () => {
    patchResponder = () => ({
      ok: false,
      status: 409,
      statusText: 'Conflict',
      json: async () => ({ message: 'Status cannot change while a retry is in progress.' }),
    })
    await openFirstError()
    fireEvent.click(screen.getByRole('button', { name: 'Mark resolved' }))
    await screen.findByText(/Status cannot change while a retry is in progress/)
  })

  it('reports a network failure without losing the text', async () => {
    patchResponder = () => {
      throw new TypeError('Failed to fetch')
    }
    await openFirstError()
    fireEvent.change(screen.getByLabelText('Resolution notes'), { target: { value: 'Keep me' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save note' }))
    await screen.findByText(/Could not reach the server/)
    expect(screen.getByLabelText('Resolution notes').value).toBe('Keep me')
  })
})