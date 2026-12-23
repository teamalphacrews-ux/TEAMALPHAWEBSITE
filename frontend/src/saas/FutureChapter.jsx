export function ChapterTitle({ number, label, title, description, headingId }) {
  return <>
    <div className="fx-kicker"><span>{number}</span>{label}</div>
    <h2 className="fx-title" id={headingId}>{title.map((line, index) =>
      <span key={line}>{index > 0 && ' '}{line}</span>)}</h2>
    <p className="fx-description">{description.join(' ')}</p>
  </>;
}

export default function FutureChapter({ id, number, label, title, description, footer, flipped, children, action }) {
  const headingId = 'fx-' + id;
  return <section id={id} className="fx-chapter" data-flipped={flipped} aria-labelledby={headingId}>
    <div className="fx-frame" data-scene="">
      <div className="fx-copy">
        <ChapterTitle {...{ number, label, title, description, headingId }} />
        {action}
      </div>
      <div className="fx-art" data-scene="">{children}</div>
    </div>
    <div className="fx-frame fx-footnote">{footer}</div>
  </section>;
}
