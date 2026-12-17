import { STUDIO_PLANS } from './signupIntent.js';

// Used only by the explicitly requested development preview, never as account state.
export function createWorkspacePreview() {
  const futureDate = days => new Date(Date.now() + days * 86400000).toISOString();
  return {
    role: 'owner',
    workspace: {
      id: 'saas-preview-workspace',
      name: 'Team Alpha · Sample workspace',
      slug: 'team-alpha-demo',
      planId: 'studio',
      subscriptionStatus: 'trialing',
      trialEndsAt: futureDate(14),
    },
    seats: { used: 2, reserved: 1, limit: 3 },
    members: [
      { id: 'saas-preview-owner', firstName: 'Studio', lastName: 'Owner', email: 'owner@example.com', role: 'owner' },
      { id: 'saas-preview-admin', firstName: 'Studio', lastName: 'Manager', email: 'manager@example.com', role: 'admin' },
    ],
    invitations: [
      { id: 'saas-preview-invitation', email: 'editor@example.com', role: 'staff', expiresAt: futureDate(7) },
    ],
    billing: { configured: false },
    plans: STUDIO_PLANS.map(plan => ({
      ...plan, configured: false,
      features: ['Enquiries and projects', 'Quotes, invoices and smart links', 'Calendar and production tracking'],
    })),
  };
}
