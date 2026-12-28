const glyphs = {
  overview: <>
    <path className="dock-home" d="M3 10.9c0-1.2.5-2.2 1.5-3l5-4.1a3.95 3.95 0 0 1 5 0l5 4.1c1 .8 1.5 1.8 1.5 3v6.35A3.75 3.75 0 0 1 17.25 21H6.75A3.75 3.75 0 0 1 3 17.25Z" />
    <path className="dock-home-detail" d="M9.3 17.1h5.4" />
  </>,
  tasks: <>
    <path d="m2.5 5.25 1.75 1.8 3.25-3.6m-5 8.4 1.75 1.8 3.25-3.6m-5 8.4 1.75 1.8 3.25-3.6" />
    <path d="M11.5 5.25h9.75m-9.75 6.6h7.25m-7.25 6.6h9.75" />
  </>,
  projects: <>
    <path d="M2.25 7.75A3.75 3.75 0 0 1 6 4h2.7c.9 0 1.55.28 2.2.96l1.06 1.1c.62.66 1.3.94 2.2.94H18a3.75 3.75 0 0 1 3.75 3.75v5.5A3.75 3.75 0 0 1 18 20H6a3.75 3.75 0 0 1-3.75-3.75Z" />
    <path d="M6.25 10.75h7" />
  </>,
  finance: <>
    <path d="M9.25 3.2A9.25 9.25 0 1 0 20.8 14.75H13a3.75 3.75 0 0 1-3.75-3.75Z" />
    <path d="M13 2.5a8.5 8.5 0 0 1 8.5 8.5H15a2 2 0 0 1-2-2Z" />
  </>,
  teamChat: <>
    <path d="M21.25 11.5c0 5.25-4.13 9.25-9.25 9.25-1.55 0-2.97-.31-4.21-.93l-3.96.94a.5.5 0 0 1-.6-.61l.96-3.98a9.2 9.2 0 0 1-1.44-4.67c0-5.08 4.1-9 9.25-9s9.25 3.92 9.25 9Z" />
    <path strokeWidth="2" d="M8.2 11.75h.01m3.79 0h.01m3.79 0h.01" />
  </>,
  more: <path d="M4.5 12h15M12 4.5v15" />,
};

export default function PhoneDockIcon({ kind, className }) {
  return <svg className={className} width="24" height="24" viewBox="0 0 24 24"
    fill="none" stroke="currentColor" strokeWidth="1.55" strokeLinecap="round" strokeLinejoin="round"
    aria-hidden="true" focusable="false">
    {glyphs[kind] ?? glyphs.more}
  </svg>;
}
