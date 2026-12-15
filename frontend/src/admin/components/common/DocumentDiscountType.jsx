export default function DocumentDiscountType({ name, percent, onChange }) {
  return (
    <fieldset className="document-discount-type">
      <legend>Discount type</legend>
      <label>
        <input type="radio" name={name} checked={!percent} onChange={() => onChange(false)} />
        Amount off
      </label>
      <label>
        <input type="radio" name={name} checked={percent} onChange={() => onChange(true)} />
        Percent off
      </label>
    </fieldset>
  );
}
