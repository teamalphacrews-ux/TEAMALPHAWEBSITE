const { currentWorkspace } = require('./tenantContext');
const { assertFeature, hasFeature } = require('./entitlements');

// Full document saves include the reminder fields even after a downgrade.
// Keep the stored schedule intact, but never let an edit enable a new one.
function protectReminderFields(values, previous, feature, enabled, days) {
  const workspace = currentWorkspace();
  if (hasFeature(workspace, feature)) return;
  if (values[enabled] && !previous?.[enabled]) assertFeature(workspace, feature);
  delete values[enabled];
  delete values[days];
}

function protectQuoteReminders(values, previous) {
  protectReminderFields(values, previous, 'quoteReminders', 'remindersEnabled', 'reminderDays');
}

function protectPaymentReminders(values, previous) {
  protectReminderFields(values, previous, 'paymentReminders', 'paymentReminders', 'reminderOffsets');
}

function protectReminderDefaults(values, previous) {
  const { automation } = values;
  protectReminderFields(automation, previous, 'quoteReminders', 'quoteRemindersEnabled', 'quoteReminderDays');
  protectReminderFields(automation, previous, 'paymentReminders', 'invoiceRemindersEnabled', 'invoiceReminderDays');
  if (!hasFeature(currentWorkspace(), 'crew')) delete automation.notifyAssignments;
  // Update individual fields so a saved reminder schedule survives other changes.
  delete values.automation;
  for (const [key, value] of Object.entries(automation)) values['automation.' + key] = value;
}

module.exports = { protectQuoteReminders, protectPaymentReminders, protectReminderDefaults };
