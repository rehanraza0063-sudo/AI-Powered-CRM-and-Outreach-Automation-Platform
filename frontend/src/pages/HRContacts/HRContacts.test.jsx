/* @vitest-environment jsdom */

import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

import HRContactsPage, { ContactsTable } from './index'

const ALL = Array.from({ length: 25 }, (_, i) => ({
  id: `c${i + 1}`,
  name: `Contact ${i + 1}`,
  role_title: 'HR Manager',
  organization_name: `Company ${i + 1}`,
  email: `contact${i + 1}@company${i + 1}.example`,
  verification_status: i % 2 === 0 ? 'deliverable' : 'risky',
  phone: `+91 90000 000${String(i).padStart(2, '0')}`,
  linkedin_url: `https://www.linkedin.com/in/contact-${i + 1}`,
  last_verified_at: '2026-11-20T10:00:00Z',
}))

function pageResponse(url, all = ALL) {
  const params = new URL(String(url)).searchParams
  const page = Number(params.get('page') || 1)
  const size = Number(params.get('page_size') || 10)
  const search = (params.get('search') || '').toLowerCase()
  const status = params.get('verification_status')
  let items = all
  if (search) {
    items = items.filter((c) => `${c.name} ${c.organization_name} ${c.email}`.toLowerCase().includes(search))
  }
  if (status === 'valid') items = items.filter((c) => c.verification_status === 'deliverable')
  if (status === 'risky') items = items.filter((c) => c.verification_status === 'risky')
  const total = items.length
  return {
    items: items.slice((page - 1) * size, page * size),
    total,
    page,
    page_size: size,
    total_pages: Math.max(1, Math.ceil(total / size)),
  }
}

function stubBackend(all = ALL) {
  const spy = vi.fn(async (url) => ({ ok: true, status: 200, json: async () => pageResponse(url, all) }))
  vi.stubGlobal('fetch', spy)
  return spy
}

function stubStatus(status, body = {}) {
  const spy = vi.fn(async () => ({ ok: false, status, statusText: 'Error', json: async () => body }))
  vi.stubGlobal('fetch', spy)
  return spy
}

const requests = () => fetch.mock.calls.map(([url]) => new URL(String(url)))
const lastRequest = () => requests()[requests().length - 1]

async function press(name) {
  const button = await screen.findByRole('button', { name })
  await waitFor(() => expect(button.disabled).toBe(false))
  fireEvent.click(button)
}

function footerText() {
  return screen.getByText(/Showing \d+/, { selector: 'p' }).textContent
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe('FE-39 ContactsTable', () => {
  const contact = {
    id: '1',
    name: 'Asha Rao',
    role_title: 'Talent Lead',
    organization_name: 'Acme Labs',
    email: 'asha@acme.example',
    verification_status: 'deliverable',
    phone: '+91 98000 00000',
    linkedin_url: 'https://www.linkedin.com/in/asha-rao',
    last_verified_at: '2026-11-20T10:00:00Z',
  }

  it('shows every required column', () => {
    render(<ContactsTable contacts={[]} />)
    for (const header of ['Name', 'Role / Title', 'Company', 'Verified Email', 'Phone', 'LinkedIn', 'Last Verified']) {
      expect(screen.getByText(header)).toBeTruthy()
    }
  })

  it('shows the contact details, a verification badge and a formatted date', () => {
    render(<ContactsTable contacts={[contact]} />)
    expect(screen.getByText('Asha Rao')).toBeTruthy()
    expect(screen.getByText('Talent Lead')).toBeTruthy()
    expect(screen.getByText('Acme Labs')).toBeTruthy()
    expect(screen.getByText('asha@acme.example')).toBeTruthy()
    expect(screen.getByText('Valid')).toBeTruthy()
    expect(screen.getByText('+91 98000 00000')).toBeTruthy()
    expect(screen.getByText('20 Nov 2026')).toBeTruthy()
  })

  it.each([
    ['risky', 'Risky'],
    ['catch_all', 'Catch-all'],
    ['undeliverable', 'Undeliverable'],
    ['unknown', 'Unverified'],
  ])('labels the %s status as %s', (status, label) => {
    render(<ContactsTable contacts={[{ ...contact, verification_status: status }]} />)
    expect(screen.getByText(label)).toBeTruthy()
  })

  it('opens LinkedIn profiles safely in a new tab', () => {
    render(<ContactsTable contacts={[contact]} />)
    const link = screen.getByRole('link', { name: /LinkedIn profile of Asha Rao/ })
    expect(link.getAttribute('href')).toBe('https://www.linkedin.com/in/asha-rao')
    expect(link.getAttribute('target')).toBe('_blank')
    expect(link.getAttribute('rel')).toContain('noreferrer')
  })

  it('never renders a link for a non-http(s) LinkedIn value', () => {
    render(
      <ContactsTable
        contacts={[
          { ...contact, id: '2', linkedin_url: 'javascript:alert(1)' },
          { ...contact, id: '3', linkedin_url: 'data:text/html,<b>x</b>' },
        ]}
      />
    )
    expect(screen.queryByRole('link')).toBeNull()
  })

  it('shows dashes and no badge for missing values', () => {
    render(
      <ContactsTable
        contacts={[{ id: '9', name: 'No Data', email: null, phone: null, linkedin_url: null, last_verified_at: null }]}
      />
    )
    expect(screen.getAllByText('—').length).toBeGreaterThanOrEqual(5)
    expect(screen.queryByText('Unverified')).toBeNull()
  })
})

describe('FE-39 HRContactsPage with the backend', () => {
  beforeEach(() => {
    vi.stubEnv('VITE_USE_MOCKS', 'false')
  })

  it('loads the first page from GET /contacts', async () => {
    stubBackend()
    render(<HRContactsPage />)
    await screen.findByText('Contact 1')
    expect(screen.getByText('Contact 10')).toBeTruthy()
    expect(screen.queryByText('Contact 11')).toBeNull()
    expect(footerText()).toMatch(/Showing 1\D+10 of 25 contacts/)

    const first = requests()[0]
    expect(first.pathname).toMatch(/\/contacts$/)
    expect(first.searchParams.get('page')).toBe('1')
    expect(first.searchParams.get('page_size')).toBe('10')
    expect(first.searchParams.has('search')).toBe(false)
    expect(first.searchParams.has('verification_status')).toBe(false)
    expect(screen.queryByText(/Showing sample data/)).toBeNull()
  })

  it('sends the search text to the server after a short pause', async () => {
    stubBackend()
    render(<HRContactsPage />)
    await screen.findByText('Contact 1')
    fireEvent.change(screen.getByLabelText('Search contacts'), { target: { value: 'Company 7' } })
    await waitFor(() => expect(lastRequest().searchParams.get('search')).toBe('Company 7'))
    expect(lastRequest().searchParams.get('page')).toBe('1')
    await screen.findByText('Contact 7')
    await waitFor(() => expect(screen.queryByText('Contact 1')).toBeNull())
    expect(requests().filter((u) => u.searchParams.has('search'))).toHaveLength(1)
  })

  it('filters by verification status and leaves the filter out for All', async () => {
    stubBackend()
    render(<HRContactsPage />)
    await screen.findByText('Contact 1')
    fireEvent.change(screen.getByLabelText('Filter by verification status'), { target: { value: 'valid' } })
    await waitFor(() => expect(lastRequest().searchParams.get('verification_status')).toBe('valid'))
    await waitFor(() => expect(footerText()).toMatch(/of 13 contacts/))

    fireEvent.change(screen.getByLabelText('Filter by verification status'), { target: { value: 'all' } })
    await waitFor(() => expect(footerText()).toMatch(/of 25 contacts/))
    expect(lastRequest().searchParams.has('verification_status')).toBe(false)
  })

  it('paginates with Previous, Next and page numbers', async () => {
    stubBackend()
    render(<HRContactsPage />)
    await screen.findByText('Contact 1')
    expect(screen.getByRole('button', { name: 'Previous' }).disabled).toBe(true)

    await press('Next')
    await screen.findByText('Contact 11')
    expect(lastRequest().searchParams.get('page')).toBe('2')
    expect(footerText()).toMatch(/Showing 11\D+20 of 25 contacts/)

    await press('Page 3')
    await screen.findByText('Contact 21')
    expect(footerText()).toMatch(/Showing 21\D+25 of 25 contacts/)
    expect(screen.getByRole('button', { name: 'Next' }).disabled).toBe(true)
    expect(screen.getByRole('button', { name: 'Page 3' }).getAttribute('aria-current')).toBe('page')

    await press('Previous')
    await screen.findByText('Contact 11')
  })

  it('goes back to page 1 when a filter changes', async () => {
    stubBackend()
    render(<HRContactsPage />)
    await screen.findByText('Contact 1')
    await press('Next')
    await screen.findByText('Contact 11')

    fireEvent.change(screen.getByLabelText('Filter by verification status'), { target: { value: 'risky' } })
    await waitFor(() => expect(lastRequest().searchParams.get('verification_status')).toBe('risky'))
    expect(lastRequest().searchParams.get('page')).toBe('1')
  })

  it('shows a message and lets you clear the filters when nothing matches', async () => {
    stubBackend()
    render(<HRContactsPage />)
    await screen.findByText('Contact 1')
    fireEvent.change(screen.getByLabelText('Search contacts'), { target: { value: 'zzz' } })
    await screen.findByText('No contacts match your search')
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }))
    await screen.findByText('Contact 1')
    expect(screen.getByLabelText('Search contacts').value).toBe('')
  })

  it('shows a friendly message when there are no contacts at all', async () => {
    stubBackend([])
    render(<HRContactsPage />)
    await screen.findByText('No HR contacts yet')
  })

  it('shows the server error and no sample data on HTTP 403, and can retry', async () => {
    const spy = stubStatus(403, { message: 'Forbidden' })
    render(<HRContactsPage />)
    await screen.findByText(/Forbidden/)
    expect(screen.queryByText(/Showing sample data/)).toBeNull()
    expect(screen.queryByRole('table')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    await waitFor(() => expect(spy).toHaveBeenCalledTimes(2))
  })
})

describe('FE-39 mock and fallback behaviour', () => {
  let errorSpy
  let warnSpy

  beforeEach(() => {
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
    const spy = vi.fn()
    vi.stubGlobal('fetch', spy)
    render(<HRContactsPage />)
    await screen.findByText(/Showing sample data/)
    await waitFor(() => expect(footerText()).toMatch(/Showing 1\D+10 of 36 contacts/))
    expect(screen.getAllByRole('row')).toHaveLength(11)
    expect(spy).not.toHaveBeenCalled()
    expectQuietConsole()
  })

  it('filters and paginates the sample data in mock mode', async () => {
    vi.stubEnv('VITE_USE_MOCKS', 'true')
    vi.stubGlobal('fetch', vi.fn())
    render(<HRContactsPage />)
    await waitFor(() => expect(footerText()).toMatch(/of 36 contacts/))

    fireEvent.change(screen.getByLabelText('Filter by verification status'), { target: { value: 'risky' } })
    await waitFor(() => expect(footerText()).toMatch(/of 6 contacts/))
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }))
    await waitFor(() => expect(footerText()).toMatch(/of 36 contacts/))

    await press('Next')
    await waitFor(() => expect(footerText()).toMatch(/Showing 11\D+20 of 36 contacts/))
  })

  it('falls back to sample data with a single request when the backend is unreachable', async () => {
    vi.stubEnv('VITE_USE_MOCKS', 'false')
    const spy = vi.fn(async () => {
      throw new TypeError('Failed to fetch')
    })
    vi.stubGlobal('fetch', spy)
    render(
      <React.StrictMode>
        <HRContactsPage />
      </React.StrictMode>
    )
    await screen.findByText(/Showing sample data/)
    await waitFor(() => expect(footerText()).toMatch(/of 36 contacts/))
    expect(spy).toHaveBeenCalledTimes(1)
    expectQuietConsole()
  })

  it.each([404, 501, 502, 503, 504])('falls back to sample data on HTTP %i', async (status) => {
    vi.stubEnv('VITE_USE_MOCKS', 'false')
    stubStatus(status)
    render(<HRContactsPage />)
    await screen.findByText(/Showing sample data/)
    expectQuietConsole()
  })
})