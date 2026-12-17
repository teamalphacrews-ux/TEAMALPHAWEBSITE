import { CreditCard, Landmark, Link2 } from 'lucide-react';
import calendarLogo from '../assets/integrations/google-calendar.svg';
import gmailLogo from '../assets/integrations/gmail.svg';
import whatsappLogo from '../assets/integrations/whatsapp-business.jpg';
import chatgptLogo from '../assets/integrations/chatgpt.svg';
import claudeLogo from '../assets/integrations/claude.svg';

export const productConnectionDetails = [
  {
    id: 'calendar', name: 'Google Calendar', status: 'Studio owner connects', image: calendarLogo, position: [18, 74],
    copy: 'The studio owner can connect a Google account to sync its primary calendar with the team’s schedule.',
  },
  {
    id: 'email', name: 'Gmail', status: 'Per-studio setup planned', image: gmailLogo, position: [12.5, 0],
    copy: 'A read-only Gmail inbox is being prepared for studio workspaces.',
  },
  {
    id: 'whatsapp', name: 'WhatsApp', status: 'Manual sharing', image: whatsappLogo, position: [37.5, 0],
    copy: 'Send quotes and client Smart Links from your WhatsApp app. The automated inbox is unavailable.',
  },
  {
    id: 'chatgpt', name: 'ChatGPT', status: 'Studio owner connects', image: chatgptLogo, position: [62.5, 0],
    copy: 'Draft with ChatGPT after the studio owner connects a studio API account.',
  },
  {
    id: 'claude', name: 'Claude', status: 'Studio owner connects', image: claudeLogo, position: [87.5, 0],
    copy: 'Draft with Claude after the studio owner connects a studio API account.',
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
