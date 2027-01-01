export const productPolicies = {
  privacy: {
    title: 'Privacy Policy',
    updated: '1 January 2027',
    intro: 'This policy explains how Studio X OS handles information about studio owners, team members and clients who open shared links.',
    sections: [
      {
        id: 'account',
        title: 'Your account and activity',
        paragraphs: [
          'We use your name, email address, sign-in method and studio membership to identify you, manage access and help you recover your account. Google sign-in uses your Google account ID, name and verified email address.',
          'We use session and device identifiers to keep you signed in and apply plan limits. Your browser stores session information, preferences and any offline drafts you save. Sign out on shared devices.',
          'The Studio X OS platform administrator can review sign-in times and estimated daily activity for the last 30 days to monitor usage and troubleshoot access.',
        ],
      },
      {
        id: 'workspace',
        title: 'Studio and client records',
        paragraphs: [
          'Studios add contact details, enquiries, event dates and locations, project files, delivery links, tasks, quotes, invoices and payment records. We use these details to run the workspace, schedule work and deliver the documents and reminders the studio chooses to send.',
          'Studio owners manage team access. Anyone with a valid Client Smart Link can see the information shared through it, including any published payment instructions. Treat these links as private.',
        ],
      },
      {
        id: 'connections',
        title: 'Connected services',
        paragraphs: [
          'Signing in with Google does not connect Gmail, Calendar or Drive. Where available, these features require separate permission. We use the authorised access to display mail, synchronise calendar events or manage studio backups, depending on the connection. You can revoke access in your Google Account.',
          'Hosting and email providers process data needed to run the service and deliver messages. When you use subscription checkout, Razorpay handles payment and we use transaction references and status updates to manage your plan.',
          'When you use a connected writing assistant, the selected provider processes your prompt and the context included with it to produce a draft. If AI support is enabled, OpenAI may receive a redacted question and relevant guide excerpts to help select an answer.',
        ],
      },
      {
        id: 'whatsapp',
        title: 'WhatsApp Business',
        paragraphs: [
          'The WhatsApp Business pilot is limited to approved test studios and numbers. Where subscriber signup is available, the studio owner can authorise Studio X OS through Meta to manage the selected WhatsApp Business account and send and receive messages using Meta’s WhatsApp Cloud API.',
          'With Coexistence, the studio keeps using its WhatsApp Business phone app. The owner and authorised administrators can see new one-to-one messages, replies sent from the phone and delivery updates in that studio’s inbox. Subscriber signup does not import earlier chats, group conversations or the phone’s address book.',
          'We store the studio’s business and sender identifiers, encrypted connection credentials, contact identifiers, messages, media references, timestamps and delivery information. When staff send a template, they record the source, time and purpose of your permission. They may link the message where you gave that permission.',
          'Meta processes messages and attachments for delivery. The inbox stores file references and descriptions. In Studio X OS, attachment uploads and downloads are disabled for subscribers. Studio X OS checks uploaded and downloaded pilot files before releasing them. Files that someone saves on a device remain on that device.',
          'You can reply STOP to the connected studio or tell the studio directly that you no longer want updates. A record of an opt-out may remain so that the studio can respect your choice.',
        ],
      },
      {
        id: 'whatsapp-deletion',
        title: 'Request deletion of WhatsApp data',
        paragraphs: [
          'If you are a client, contact the studio you messaged. You can also email support@studioxos.com with the subject “WhatsApp data deletion”. Give the studio name and tell us which records you want removed. We may ask you to confirm your identity. Please keep passwords, verification codes, identity documents and chat screenshots out of the email.',
          'If you manage the studio, email us from your account email address and identify the workspace. To stop the connection, open WhatsApp Business in the workspace, choose Disconnect and confirm. This removes the saved connection credentials and closes the inbox. Stored chats remain in that workspace until they are removed separately. An expired subscription prevents inbox access. The owner can still disconnect.',
          'Disconnection leaves Meta permissions and phone registration unchanged. You can review access in Meta Business Settings. Deleting records in Studio X OS does not erase copies held by Meta, recipients or anyone who downloaded a file.',
        ],
      },
      {
        id: 'retention',
        title: 'Support and data retention',
        paragraphs: [
          'Support staff use the messages, attachments and diagnostic details you share to investigate your request. In-app support conversations and audit events are scheduled for deletion after 90 days. Tickets stay available while open and are scheduled for deletion 90 days after resolution or closure.',
          'Studio records remain in the workspace until removed through its data controls. Removing a record from Studio X OS does not erase independent copies downloaded by recipients or held by a bank or external storage provider.',
        ],
      },
      {
        id: 'choices',
        title: 'Your choices',
        paragraphs: [
          'In Settings, open Account details to update your name or review account deletion. Studio owners may first need to resolve billing, team access and remaining studio records. If you are a client, contact the studio that shared your link about its records.',
          'To request access, correction or deletion of personal information, withdraw a permission or raise a privacy concern, contact us with the account email and the request. We may need to verify your identity.',
        ],
      },
    ],
  },
  terms: {
    title: 'Terms of Service',
    updated: '17 December 2026',
    intro: 'These terms apply when you use Studio X OS to manage a photography studio or access a project shared with you.',
    sections: [
      {
        id: 'access',
        title: 'Accounts and team access',
        paragraphs: [
          'Use accurate account details and keep passwords, sign-in codes and invitation links private. Only act for a studio if you have its permission. Studio owners are responsible for inviting team members, assigning permissions and removing access when it is no longer needed.',
          'Use only the accounts, workspaces and client records you are authorised to access. Do not bypass access controls, disrupt the service or use it to send spam.',
        ],
      },
      {
        id: 'content',
        title: 'Your work and client data',
        paragraphs: [
          'You retain your rights to the content you provide. You give Studio X OS permission to store, process and display it as needed to provide the features you use. Obtain permission to upload and share client information, photographs and other material.',
          'Check each recipient, amount, date and delivery link before sharing. A client link can be opened by anyone who has it. If you receive a link intended for someone else, let the studio know and do not forward it.',
        ],
      },
      {
        id: 'plans',
        title: 'Plans and billing',
        paragraphs: [
          'Review the trial, monthly price, features and limits shown when you choose a plan. Monthly record allowances reset on the first day of the month. Existing records remain in your workspace when the allowance resets.',
          'When paid checkout is available, the studio owner authorises the subscription shown by Razorpay. Access may become read-only when a trial or subscription expires. Contact support for plan changes, cancellations or billing questions. Resetting studio data does not cancel a subscription.',
        ],
      },
      {
        id: 'projects',
        title: 'Client payments and services',
        paragraphs: [
          'The studio sets its own quotes, invoices, payment instructions, cancellation terms and delivery commitments. These agreements are between the studio and its client. Contact the studio directly about a booking, payment, refund or delivery.',
          'Payments for photography services are separate from Studio X OS subscription fees. Verify payment details with the studio before transferring funds. Studios should check receipts before recording a payment.',
        ],
      },
      {
        id: 'tools',
        title: 'Integrations and backups',
        paragraphs: [
          'External services have their own terms and may require separate accounts or fees. Review generated drafts for accuracy before using them and share only information you have permission to send.',
          'Keep independent copies of important records and original files. Before resetting a workspace or deleting an account, review what will be removed and save anything you need. Some actions cannot be undone.',
        ],
      },
    ],
  },
};
