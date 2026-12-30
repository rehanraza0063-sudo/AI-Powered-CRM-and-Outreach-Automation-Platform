/* @vitest-environment jsdom */

import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'

import SettingsPage from './Settings'
import { maskSecret, resetMockAdminSettings } from '../../api/adminSettings'

const ADMIN = { id: 'u-1', email: 'admin@example.com', role: 'admin' }
const SECRET = 'test-dummy-key-1234'

let errorSpy
let warnSpy
let logSpy

function jsonResponse(body, status = 200) {
  return { ok: status >= 200 && status < 300, status, statusText: 'x', json: async () => body }
}

function renderPage(user = ADMIN) {
  return render(
    <MemoryRouter initialEntries={['/admin/settings']}>
      <Routes>
        <Route path="/admin/settings" element={<SettingsPage currentUser={user} />} />
        <Route path="/pipeline" element={<div>Pipeline page</div>} />
      </Routes>
    </MemoryRouter>,
  )
}

function consoleOutput() {
  return JSON.stringify([
    ...errorSpy.mock.calls,
    ...warnSpy.mock.calls,
    ...logSpy.mock.calls,
  ])
}

beforeEach(() => {
  localStorage.clear()
  resetMockAdminSettings()
  errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
  warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
  logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
})

afterEach(() => {
  cleanup()
  errorSpy.mockRestore()
  warnSpy.mockRestore()
  logSpy.mockRestore()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe('maskSecret', () => {
  it('keeps masked values and cuts raw values down to the last 4 characters', () => {
    expect(maskSecret('sk-...abcd')).toBe('sk-...abcd')
    expect(maskSecret(SECRET)).toBe(`sk-...${SECRET.slice(-4)}`)
    expect(maskSecret(SECRET)).not.toContain('test-dummy-key')
    expect(maskSecret('')).toBe('Not set')
    expect(maskSecret('abc')).toBe('sk-...••••')
  })
})

describe('FE-41 access', () => {
  it.each(['researcher', 'campaign_manager', 'developer'])(
    'redirects %s away from /admin/settings and makes no request',
    (role) => {
      vi.stubEnv('VITE_USE_MOCKS', 'false')
      const fetchSpy = vi.fn()
      vi.stubGlobal('fetch', fetchSpy)
      renderPage({ id: 'u-9', email: 'x@example.com', role })
      expect(screen.getByText('Pipeline page')).toBeTruthy()
      expect(screen.queryByText('Admin Settings')).toBeNull()
      expect(fetchSpy).not.toHaveBeenCalled()
    },
  )
})

describe('FE-41 API Keys tab (mock mode)', () => {
  beforeEach(() => vi.stubEnv('VITE_USE_MOCKS', 'true'))

  it('shows the four providers with masked keys and the sample banner', async () => {
    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy)
    renderPage()
    await screen.findByText('ContactOut')
    expect(screen.getByText('Snov.io')).toBeTruthy()
    expect(screen.getByText('Hunter / Verifier')).toBeTruthy()
    expect(screen.getByText('Gemini')).toBeTruthy()
    expect(screen.getByText('sk-...4f2a')).toBeTruthy()
    expect(screen.getByText(/Showing sample data/)).toBeTruthy()
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('rejects a too-short key without saving', async () => {
    renderPage()
    await screen.findByText('ContactOut')
    fireEvent.click(screen.getByRole('button', { name: 'Update Gemini key' }))
    fireEvent.click(screen.getByText('Save key'))
    expect(screen.getByText(/at least 8 characters/)).toBeTruthy()
  })

  it('rotates a key, shows a masked confirmation and never renders or logs the secret', async () => {
    const { container } = renderPage()
    await screen.findByText('ContactOut')
    fireEvent.click(screen.getByRole('button', { name: 'Update Gemini key' }))

    const input = document.querySelector('input[type="password"]')
    expect(input.getAttribute('autocomplete')).toBe('new-password')
    fireEvent.change(input, { target: { value: SECRET } })
    fireEvent.click(screen.getByText('Save key'))

    await screen.findByText(/Gemini key updated/)
    const last4 = SECRET.slice(-4)
    expect(screen.getAllByText(new RegExp(`sk-\\.\\.\\.${last4}`)).length).toBeGreaterThan(0)
    expect(document.body.textContent).not.toContain('test-dummy-key')
    expect(container.innerHTML).not.toContain('test-dummy-key')
    expect(consoleOutput()).not.toContain('test-dummy-key')
    expect(document.querySelector('input[type="password"]')).toBeNull()
  })

  it('clears the typed secret when the dialog is cancelled', async () => {
    renderPage()
    await screen.findByText('ContactOut')
    fireEvent.click(screen.getByRole('button', { name: 'Update Snov.io key' }))
    fireEvent.change(document.querySelector('input[type="password"]'), { target: { value: SECRET } })
    fireEvent.click(screen.getByText('Cancel'))
    fireEvent.click(screen.getByRole('button', { name: 'Update Snov.io key' }))
    expect(document.querySelector('input[type="password"]').value).toBe('')
  })
})

describe('FE-41 API Keys tab (real backend)', () => {
  beforeEach(() => vi.stubEnv('VITE_USE_MOCKS', 'false'))

  const KEYS = {
    items: [
      { provider: 'contactout', masked: 'sk-...1111' },
      { provider: 'snov', masked: 'sk-...2222' },
      { provider: 'hunter', masked: 'sk-...3333' },
      { provider: 'gemini', masked: 'sk-...4444' },
    ],
  }

  it('calls PUT /admin/settings/keys and shows the masked value from the response', async () => {
    const fetchSpy = vi.fn(async (url, options = {}) => {
      if (options.method === 'PUT') return jsonResponse({ provider: 'gemini', masked: 'sk-...5555' })
      return jsonResponse(KEYS)
    })
    vi.stubGlobal('fetch', fetchSpy)
    renderPage()
    await screen.findByText('sk-...4444')
    expect(screen.queryByText(/Showing sample data/)).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Update Gemini key' }))
    fireEvent.change(document.querySelector('input[type="password"]'), { target: { value: SECRET } })
    fireEvent.click(screen.getByText('Save key'))

    await screen.findByText(/Gemini key updated/)
    const put = fetchSpy.mock.calls.find(([, o]) => o?.method === 'PUT')
    expect(String(put[0])).toMatch(/\/admin\/settings\/keys$/)
    expect(JSON.parse(put[1].body)).toEqual({ provider: 'gemini', value: SECRET })
    expect(screen.getAllByText('sk-...5555').length).toBeGreaterThan(0)
    expect(document.body.textContent).not.toContain('test-dummy-key')
    expect(consoleOutput()).not.toContain('test-dummy-key')
  })

  it('masks a raw secret even if the backend returns one by mistake', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        jsonResponse({ items: [{ provider: 'gemini', masked: SECRET }] }),
      ),
    )
    renderPage()
    await screen.findByText('Gemini')
    expect(document.body.textContent).not.toContain('test-dummy-key')
    expect(screen.getByText(`sk-...${SECRET.slice(-4)}`)).toBeTruthy()
  })

  it('shows the server error and keeps the dialog open when the update fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url, options = {}) =>
        options.method === 'PUT' ? jsonResponse({ message: 'Key rejected' }, 500) : jsonResponse(KEYS),
      ),
    )
    renderPage()
    await screen.findByText('sk-...4444')
    fireEvent.click(screen.getByRole('button', { name: 'Update Gemini key' }))
    fireEvent.change(document.querySelector('input[type="password"]'), { target: { value: SECRET } })
    fireEvent.click(screen.getByText('Save key'))
    await screen.findByText('Key rejected')
    expect(document.body.textContent).not.toContain('test-dummy-key')
  })

  it('does not hide a 403 behind sample data', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ message: 'Forbidden' }, 403)))
    renderPage()
    await screen.findByText('Forbidden')
    expect(screen.queryByText(/Showing sample data/)).toBeNull()
  })

  it('falls back to sample data when the backend is unreachable', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('Failed to fetch')
      }),
    )
    renderPage()
    await screen.findByText('sk-...4f2a')
    expect(screen.getByText(/Showing sample data/)).toBeTruthy()
  })
})

describe('FE-41 Scraper Army tab', () => {
  beforeEach(() => vi.stubEnv('VITE_USE_MOCKS', 'true'))

  async function openSources() {
    renderPage()
    await screen.findByText('ContactOut')
    fireEvent.click(screen.getByRole('tab', { name: 'Scraper Army' }))
    await screen.findByText('Internshala')
  }

  it('lists sources with status, concurrency and schedule', async () => {
    await openSources()
    expect(screen.getByText('Government Job Portal')).toBeTruthy()
    expect(screen.getByText('Every 12 hours')).toBeTruthy()
    expect(screen.getAllByText('Paused').length).toBe(1)
  })

  it('pauses and resumes a source', async () => {
    await openSources()
    fireEvent.click(screen.getByRole('switch', { name: 'Pause Internshala' }))
    await screen.findByText('Internshala paused.')
    fireEvent.click(screen.getByRole('switch', { name: 'Resume Internshala' }))
    await screen.findByText('Internshala resumed.')
  })

  it('triggers a manual test run and shows the result', async () => {
    await openSources()
    fireEvent.click(screen.getByRole('button', { name: 'Run test for Internshala' }))
    await screen.findByText(/12 records parsed/)
    expect(screen.getByText('Passed')).toBeTruthy()
  })
})

describe('FE-41 Scraper Army tab (real backend)', () => {
  beforeEach(() => vi.stubEnv('VITE_USE_MOCKS', 'false'))

  const SOURCES = {
    items: [{ key: 'alpha', name: 'Alpha Board', status: 'active', concurrency: 2, schedule: 'Hourly' }],
  }

  function backend(handlers = {}) {
    return vi.fn(async (url, options = {}) => {
      const u = String(url)
      const method = options.method || 'GET'
      if (handlers[`${method} ${u.split('/api/v1')[1]}`]) return handlers[`${method} ${u.split('/api/v1')[1]}`]()
      if (u.endsWith('/admin/settings/keys')) return jsonResponse({ items: [] })
      if (u.endsWith('/admin/sources')) return jsonResponse(SOURCES)
      throw new Error(`unexpected ${method} ${u}`)
    })
  }

  async function openSources() {
    renderPage()
    await screen.findByText('Gemini')
    fireEvent.click(screen.getByRole('tab', { name: 'Scraper Army' }))
    await screen.findByText('Alpha Board')
  }

  it('calls PATCH /admin/sources/{key} to pause and POST .../test for a test run', async () => {
    const fetchSpy = backend({
      'PATCH /admin/sources/alpha': () => jsonResponse({ key: 'alpha', status: 'paused' }),
      'POST /admin/sources/alpha/test': () =>
        jsonResponse({ status: 'failed', message: 'Selector missing' }),
    })
    vi.stubGlobal('fetch', fetchSpy)
    await openSources()

    fireEvent.click(screen.getByRole('switch', { name: 'Pause Alpha Board' }))
    await screen.findByText('Alpha Board paused.')
    const patch = fetchSpy.mock.calls.find(([, o]) => o?.method === 'PATCH')
    expect(JSON.parse(patch[1].body)).toEqual({ status: 'paused' })

    fireEvent.click(screen.getByRole('button', { name: 'Run test for Alpha Board' }))
    await screen.findByText('Selector missing')
    expect(screen.getByText('Failed')).toBeTruthy()
  })

  it('shows an error and keeps the old status when pausing fails', async () => {
    vi.stubGlobal(
      'fetch',
      backend({ 'PATCH /admin/sources/alpha': () => jsonResponse({ message: 'Nope' }, 500) }),
    )
    await openSources()
    fireEvent.click(screen.getByRole('switch', { name: 'Pause Alpha Board' }))
    await screen.findByText('Nope')
    expect(screen.getByRole('switch', { name: 'Pause Alpha Board' })).toBeTruthy()
  })
})