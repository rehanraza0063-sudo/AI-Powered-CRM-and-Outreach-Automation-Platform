import { CommandPalette } from './components/common/CommandPalette'
import React, { useState, useEffect } from 'react'
import {
  BrowserRouter,
  Routes,
  Route,
  Navigate,
  useLocation,
} from 'react-router-dom'
import { Sidebar } from './components/layout/Sidebar'
import { Header } from './components/layout/Header'
import LoginPage from './pages/Login/index'
import LeadPipelinePage from './pages/LeadPipeline/index'
import EnrichmentQueuePage from './pages/EnrichmentQueue/index'
import KitchenSinkPage from './pages/_Kitchen/index'
import ApprovalPage from './pages/CampaignManager/Approval'
import DraftEditorPage from './pages/CampaignManager/DraftEditorPage'
import History from './pages/EnrichmentQueue/History'

import Outcomes from './pages/CampaignManager/Outcomes'

import SystemHealthDashboard from './pages/SystemHealth/index'
import ErrorCenterPage from './pages/ErrorCenter/index'
import UsersPage from './pages/Admin/Users'
import HRContactsPage from './pages/HRContacts/index'
import SettingsPage from './pages/Admin/Settings'
import HackathonsPage from './pages/Hackathons'
import MyLeadsPage from './pages/MyLeads/index'


function PlaceholderPage({ title, description, roleRequirement }) {
  return (
    <div style={{ padding: '32px' }}>

      <div style={{ backgroundColor: 'var(--color-bg-surface)', padding: '32px', borderRadius: 'var(--radius-md)', border: '1px solid var(--color-border)' }}>
        <h2 style={{ fontSize: '20px', fontWeight: 600, marginBottom: '8px' }}>{title}</h2>
        <p style={{ color: 'var(--color-text-muted)', marginBottom: '16px' }}>{description}</p>

       {title?.includes('Campaign Manager') && (
  <div style={{ marginBottom: '16px' }}>

    <a
      href="/campaigns/approval"
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        padding: '8px 16px',
        backgroundColor: 'var(--color-primary)',
        color: '#ffffff',
        borderRadius: 'var(--radius-md)',
        fontWeight: 600,
        fontSize: '13px',
        textDecoration: 'none'
      }}
    >
      Open Campaign Approval Screen (FE-23) &rarr;
    </a>

    <div style={{ marginTop: '12px' }}>
      <a
        href="/campaigns/outcomes"
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          padding: '8px 16px',
          backgroundColor: '#16a34a',
          color: '#ffffff',
          borderRadius: 'var(--radius-md)',
          fontWeight: 600,
          fontSize: '13px',
          textDecoration: 'none'
        }}
      >
        Open Campaign Outcomes Dashboard (FE-25) &rarr;
      </a>
    </div>

  </div>

)}
    {roleRequirement && (
       <div style={{ fontSize: '13px', color: 'var(--color-text-light)' }}>
       Requires role: <code>{roleRequirement}</code>
          </div>
        )}
      </div>
    </div>
  )
}

function MainLayout({ user, onLogout, children }) {
  const location = useLocation()
  if (location.pathname === '/login') {
    return children
  }

  return (
    <div
      style={{
        display: 'flex',
        height: '100vh',
        width: '100vw',
        overflow: 'hidden',
      }}
    >
      <Sidebar userRole={user?.role || 'admin'} />
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          flex: 1,
          minWidth: 0,
          overflowY: 'auto',
        }}
      >
        <Header user={user} onLogout={onLogout} />
        <CommandPalette userRole={user?.role} />
        <main style={{ flex: 1 }}>{children}</main>
      </div>
    </div>
  )
}

export default function App() {
  const [currentUser, setCurrentUser] = useState(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    const savedUser = localStorage.getItem('auth_user')
    if (savedUser) {
      try {
        setCurrentUser(JSON.parse(savedUser))
      } catch {
        localStorage.removeItem('auth_user')
      }
    }
    setLoading(false)
  }, [])

  function handleLogout() {
    localStorage.removeItem('auth_token')
    localStorage.removeItem('auth_user')
    setCurrentUser(null)
  }

  if (loading) return null

  return (
    <BrowserRouter>
      <MainLayout user={currentUser} onLogout={handleLogout}>
        <Routes>
          <Route
            path="/login"
            element={
              currentUser ? (
                <Navigate to="/pipeline" replace />
              ) : (
                <LoginPage onLoginSuccess={(u) => setCurrentUser(u)} />
              )
            }
          />
          <Route
            path="/pipeline"
            element={
              currentUser ? (
                <LeadPipelinePage currentUser={currentUser} />
              ) : (
                <Navigate to="/login" replace />
              )
            }
          />
          <Route path="/kitchen" element={<KitchenSinkPage />} />
          <Route path="/hackathons" element={currentUser ? <HackathonsPage /> : <Navigate to="/login" replace />} />
          <Route
            path="/my-leads"
            element={
              currentUser ? (
                <MyLeadsPage currentUser={currentUser} />
              ) : (
                <Navigate to="/login" replace />
              )
            }
          />
          <Route
            path="/enrichment"
            element={
              currentUser ? (
                <EnrichmentQueuePage currentUser={currentUser} />
              ) : (
                <Navigate to="/login" replace />
              )
            }
          />
          <Route
            path="/enrichment/history"
            element={
              currentUser ? <History /> : <Navigate to="/login" replace />
            }
          />
          <Route
            path="/hr-contacts"
            element={
              currentUser ? <HRContactsPage /> : <Navigate to="/login" replace />
            }
          />
          <Route
            path="/campaigns/approval"
            element={
              currentUser || import.meta.env.DEV ? (
                <ApprovalPage />
              ) : (
                <Navigate to="/login" replace />
              )
            }
          />
          <Route
            path="/campaigns/outcomes"
            element={
             (currentUser || import.meta.env.DEV) ? (
              <Outcomes />
               ) : (
                  <Navigate to="/login" replace />
               )
              }
               />
          <Route
            path="/campaigns"
            element={
              currentUser ? (
                      <DraftEditorPage />
              ) : (
                <Navigate to="/login" replace />
              )
            }
          />
          <Route
            path="/suppression"
            element={
              currentUser ? (
                <PlaceholderPage
                  title="Suppression & Do-Not-Contact List (FE-26)"
                  description="Manage unsubscribed emails and opt-out domains to preserve sender reputation."
                  roleRequirement="campaign_manager, admin"
                />
              ) : (
                <Navigate to="/login" replace />
              )
            }
          />
          <Route
            path="/system-health"
            element={
              currentUser ? (
                <SystemHealthDashboard />
              ) : (
                <Navigate to="/login" replace />
              )
            }
          />
          <Route
            path="/error-center"
            element={
              currentUser ? (
                <ErrorCenterPage currentUser={currentUser} />
              ) : (
                <Navigate to="/login" replace />
              )
            }
          />
          <Route
            path="/admin"
            element={
              currentUser ? (
                <UsersPage currentUser={currentUser} />
              ) : (
                <Navigate to="/login" replace />
              )
            }
          />

          <Route
            path="/admin/settings"
            element={
              currentUser ? (
                <SettingsPage currentUser={currentUser} />
              ) : (
                <Navigate to="/login" replace />
              )
            }
          />
          
          <Route path="/" element={<Navigate to="/pipeline" replace />} />
          <Route
            path="*"
            element={
              <div style={{ padding: '48px', textAlign: 'center' }}>
                <h2>404 - Page Not Found</h2>
                <p
                  style={{ color: 'var(--color-text-muted)', marginTop: '8px' }}
                >
                  The requested page does not exist.
                </p>
              </div>
            }
          />
        </Routes>
      </MainLayout>
    </BrowserRouter>
  )
}


