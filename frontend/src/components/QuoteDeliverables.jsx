import './quoteDocumentSpecifications.css';

export default function QuoteDeliverables({ value }) {
  if (!value?.length) return null;

  return (
    <section className="quote-document-specifications quote-deliverables-document">
      <h3>Client deliverables</h3>
      <p>Soft copies</p>
      <ul>
        {value.map(label => <li key={label}>{label}</li>)}
      </ul>
    </section>
  );
}
