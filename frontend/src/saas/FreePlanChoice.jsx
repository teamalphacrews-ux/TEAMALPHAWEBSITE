export default function FreePlanChoice({ checked, onChange, required = false }) {
  return <label className="saas-trial-note">
    <span><input type="checkbox" required={required} checked={checked} onChange={event => onChange(event.target.checked)} /> {required ? 'Confirm Studio X Free' : 'Start on Studio X Free'}</span>
    <small>One user, 60 new enquiries and 20 new projects per month. Includes Smart Links. Automated messages are off. No expiry or payment details.</small>
  </label>;
}
