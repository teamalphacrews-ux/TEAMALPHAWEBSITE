// The guide catalog and workspace tour share the product screen names.
export const PRODUCT_POLISH_SCREEN_ROOT = '/assets/studio-x-os/screens/20261202-phone-polish/';
export const explorerScreens = [
  { id: 'overview', name: 'Overview', description: 'Projects, schedules and studio activity at a glance.' },
  { id: 'finance', name: 'Finance', description: 'Review receipts and upcoming payments in one place.' },
  { id: 'production', name: 'Production', description: 'Follow each edit from the task board through delivery.' },
];

export const phoneTourScreens = [
  explorerScreens[0],
  explorerScreens[1],
  { id: 'projects', name: 'Projects', view: 'project', description: 'Review a booking and its next step.' },
  explorerScreens[2],
  { id: 'client-link', name: 'Client', view: 'client-smart-link', description: 'See the project as your client sees it.' },
];
