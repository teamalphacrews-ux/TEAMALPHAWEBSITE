import { CreditCard, Landmark, Link2 } from 'lucide-react';
import calendarLogo from '../assets/integrations/google-calendar.svg';
import gmailLogo from '../assets/integrations/gmail.svg';
import whatsappLogo from '../assets/integrations/whatsapp-business.jpg';
import chatgptLogo from '../assets/integrations/chatgpt.svg';
import claudeLogo from '../assets/integrations/claude.svg';

export const productConnectionDetails = [
  {
    id: 'calendar', name: 'Google Calendar', status: 'Plus and Pro', image: calendarLogo, position: [18, 74],
    copy: 'When Google Calendar sync is enabled, the studio owner can connect a Google account to sync its primary calendar with the team’s schedule.',
  },
  {
    id: 'email', name: 'Gmail', status: 'Per-studio setup planned', image: gmailLogo, position: [12.5, 0],
    copy: 'A read-only Gmail inbox is being prepared for studio workspaces.',
  },
  {
    id: 'whatsapp', name: 'WhatsApp', status: import.meta.env.VITE_STUDIO_DEPLOYMENT === 'commercial' ? 'Client automation' : 'Manual sharing', image: whatsappLogo, position: [37.5, 0],
    copy: import.meta.env.VITE_STUDIO_DEPLOYMENT === 'commercial'
      ? 'Send a quote, remind couples about instalments and let them know when their album is ready. Automatic messages need WhatsApp Business setup and client opt-in. Quote and payment reminders require Plus or Pro. Provider fees may apply.'
      : 'Open WhatsApp to share a quote or Smart Link manually.',
  },
  {
    id: 'chatgpt', name: 'ChatGPT', status: 'Pro · API access', image: chatgptLogo, position: [62.5, 0],
    copy: 'Draft replies when your studio has configured OpenAI API access. A ChatGPT subscription alone does not enable drafting.',
  },
  {
    id: 'claude', name: 'Claude', status: 'Pro · API access', image: claudeLogo, position: [87.5, 0],
    copy: 'Draft replies when your studio has configured Anthropic API access. Your provider may charge for usage.',
  },
  {
    id: 'smart-link', name: 'Client Smart Link', status: 'Project sharing', icon: Link2, position: [50, 74],
    copy: 'Share quotes, invoices and approved project updates with clients through their Smart Link.',
  },
  {
    id: 'delivery', name: 'Delivery links', status: 'Project-based sharing', icon: Link2,
    copy: 'Keep approved photo, film and album delivery links with the project, ready to share with clients.',
  },
  {
    id: 'bank', name: 'UPI & bank details', status: 'Studio confirms receipts', icon: Landmark,
    copy: 'Clients see your configured payment instructions. Your studio verifies transfers manually.',
  },
  {
    id: 'payments', name: 'Razorpay', status: 'Studio subscriptions', icon: CreditCard, position: [82, 74],
    copy: 'When checkout is enabled, the studio owner can pay monthly in INR. Client payments are handled separately.',
  },
];
