import { quoteAlbumFields } from '../utils/quoteAlbumOptions';
import './quoteDocumentSpecifications.css';

export default function QuoteAlbumOptions({ value = {} }) {
  const fields = quoteAlbumFields.filter(({ key }) => value[key]);
  if (!fields.length) return null;

  return (
    <section className="quote-document-specifications quote-album-document">
      <h3>Album options</h3>
      <ul className="quote-album-details">
        {fields.map(({ key, label }) => (
          <li key={key}>
            <span>{label}</span>
            <strong>{value[key]}</strong>
          </li>
        ))}
      </ul>
    </section>
  );
}
