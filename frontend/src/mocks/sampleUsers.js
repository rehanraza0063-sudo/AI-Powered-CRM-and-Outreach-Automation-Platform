import { ROLES } from '../utils/roles'

/** Sample team members used by Users & Roles in mock / offline mode (FE-30). */
export const MOCK_USERS = [
  { id: 'u-1', name: 'Admin User', email: 'admin@example.com', role: ROLES.ADMIN, is_active: true },
  { id: 'u-2', name: 'Riya Researcher', email: 'researcher@example.com', role: ROLES.RESEARCHER, is_active: true },
  { id: 'u-3', name: 'Carl Campaign', email: 'campaign@example.com', role: ROLES.CAMPAIGN_MANAGER, is_active: true },
  { id: 'u-4', name: 'Dev Developer', email: 'developer@example.com', role: ROLES.DEVELOPER, is_active: false },
]
