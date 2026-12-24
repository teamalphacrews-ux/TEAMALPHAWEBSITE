const glyphs = {
  overview: <>
    <g fill="currentColor" fillOpacity=".2">
      <rect x="3" y="3" width="7.25" height="10" rx="2.25" />
      <rect x="13.75" y="11" width="7.25" height="10" rx="2.25" />
    </g>
    <rect x="3" y="16.5" width="7.25" height="4.5" rx="2" />
    <rect x="13.75" y="3" width="7.25" height="4.5" rx="2" />
  </>,
  tasks: <>
    <rect x="3" y="13.75" width="6.5" height="6.5" rx="2" fill="currentColor" fillOpacity=".2" />
    <path d="m2.75 6.5 2.5 2.6 4.8-5.35M13.5 6.5H21M13.5 17H21" />
  </>,
  projects: <>
    <path d="M2.5 9V7a3 3 0 0 1 3-3h3a3 3 0 0 1 2.12.88L12.75 7h5.75a3 3 0 0 1 3 3" />
    <path d="M2.5 9.75h19v7A3.25 3.25 0 0 1 18.25 20H5.75a3.25 3.25 0 0 1-3.25-3.25Z" fill="currentColor" fillOpacity=".2" />
  </>,
  finance: <>
    <path d="M18.75 7V5a1.75 1.75 0 0 0-2-1.73L5.1 4.88A2.7 2.7 0 0 0 2.75 7.6V17A3.5 3.5 0 0 0 6.25 20.5h12a3 3 0 0 0 3-3V10a3 3 0 0 0-3-3H3" />
    <path d="M21.25 11.25h-4a2.5 2.5 0 0 0 0 5h4Z" fill="currentColor" fillOpacity=".2" />
  </>,
  calendar: <>
    <path d="M3 10V8a3.5 3.5 0 0 1 3.5-3.5h11A3.5 3.5 0 0 1 21 8v2Z" fill="currentColor" fillOpacity=".2" />
    <path d="M3 10v7.5A3.5 3.5 0 0 0 6.5 21h11a3.5 3.5 0 0 0 3.5-3.5V10M7.75 2.5v4m8.5-4v4" />
    <path d="M7.5 14H8m3.75 0h.5M16 14h.5m-9 3.5H8m3.75 0h.5" />
  </>,
  more: <>
    <circle cx="12" cy="12" r="9.5" fill="currentColor" fillOpacity=".14" />
    <g stroke="none" fill="currentColor">
      <circle cx="7.5" cy="12" r="1.25" />
      <circle cx="12" cy="12" r="1.25" />
      <circle cx="16.5" cy="12" r="1.25" />
    </g>
  </>,
  close: <>
    <circle cx="12" cy="12" r="9.5" fill="currentColor" fillOpacity=".14" />
    <path d="m8.75 8.75 6.5 6.5m0-6.5-6.5 6.5" />
  </>,
};

export default function PhoneDockIcon({ kind, className }) {
  return <svg className={className} width="24" height="24" viewBox="0 0 24 24"
    fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"
    aria-hidden="true" focusable="false">
    {glyphs[kind] ?? glyphs.more}
  </svg>;
}
