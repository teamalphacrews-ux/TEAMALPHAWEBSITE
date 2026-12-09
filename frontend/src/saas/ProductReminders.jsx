import { useState } from 'react';
import { Bell, CalendarDays, FileText, Mail, UserRound, UsersRound } from 'lucide-react';
import './productReminders.css';

const audiences = [
  {
    id: 'you',
    name: 'You',
    icon: UserRound,
    heading: 'Follow up on your enquiries',
    description: 'See upcoming follow-ups and choose which in-app alerts appear. Set quiet hours for banners and sounds.',
    exampleIcon: Bell,
    exampleTitle: 'Follow up with Anika & Rohan',
    exampleDetail: 'Wedding enquiry · Tomorrow',
    channel: 'In-app alert',
  },
  {
    id: 'team',
    name: 'Your team',
    icon: UsersRound,
    heading: 'Give your crew the shoot details',
    description: 'A crew reminder can include the shoot time and venue so everyone has the same details before the event.',
    exampleIcon: CalendarDays,
    exampleTitle: 'Wedding shoot tomorrow',
    exampleDetail: '9:30 AM · Sample Garden, Bengaluru',
    channel: 'Planned email',
  },
  {
    id: 'client',
    name: 'Your client',
    icon: Mail,
    heading: 'Remind clients what’s due next',
    description: 'A quote or payment reminder can bring clients back to their smart link to review the details.',
    exampleIcon: FileText,
    exampleTitle: 'Your wedding quote expires soon',
    exampleDetail: 'Review the quote in your client smart link.',
    channel: 'Planned email',
  },
];

export default function ProductReminders() {
  const [active, setActive] = useState(0);

  const handleTabKey = (event, index) => {
    const last = audiences.length - 1;
    const nextByKey = {
      ArrowLeft: index === 0 ? last : index - 1,
      ArrowRight: index === last ? 0 : index + 1,
      Home: 0,
      End: last,
    };
    const next = nextByKey[event.key];
    if (!Number.isInteger(next)) return;
    event.preventDefault();
    setActive(next);
    event.currentTarget.parentElement.querySelectorAll('[role="tab"]')[next]?.focus();
  };

  return (
    <section className="sos-reminder-demo sos-container" id="reminders" aria-labelledby="sos-reminders-heading">
      <header className="sos-reminder-demo-heading">
        <h2 id="sos-reminders-heading">Keep track of what’s due</h2>
        <p>Explore reminders for enquiries, shoots and client payments.</p>
      </header>
      <div className="sos-reminder-demo-card">
        <div className="sos-reminder-demo-tabs" role="tablist" aria-label="Reminder recipients">
          {audiences.map((audience, index) => (
            <button
              key={audience.id}
              id={`reminder-tab-${audience.id}`}
              type="button"
              role="tab"
              aria-selected={active === index}
              aria-controls={`reminder-panel-${audience.id}`}
              tabIndex={active === index ? 0 : -1}
              onClick={() => setActive(index)}
              onKeyDown={event => handleTabKey(event, index)}
            >
              <audience.icon size={16} aria-hidden="true" />
              {audience.name}
            </button>
          ))}
        </div>
        {audiences.map((audience, index) => (
          <div
            key={audience.id}
            id={`reminder-panel-${audience.id}`}
            role="tabpanel"
            className="sos-reminder-demo-panel"
            aria-labelledby={`reminder-tab-${audience.id}`}
            tabIndex={0}
            hidden={active !== index}
          >
            <div className="sos-reminder-demo-copy">
              <h3>{audience.heading}</h3>
              <p>{audience.description}</p>
            </div>
            <figure className="sos-reminder-demo-example">
              <figcaption>Sample reminder</figcaption>
              <div className="sos-reminder-demo-message">
                <span className="sos-reminder-demo-icon"><audience.exampleIcon size={20} aria-hidden="true" /></span>
                <div>
                  <p className="sos-reminder-demo-channel">{audience.channel}</p>
                  <p className="sos-reminder-demo-title">{audience.exampleTitle}</p>
                  <p>{audience.exampleDetail}</p>
                </div>
              </div>
            </figure>
          </div>
        ))}
        <p className="sos-reminder-demo-note">Email reminders are planned and will require a configured sender.</p>
      </div>
    </section>
  );
}
