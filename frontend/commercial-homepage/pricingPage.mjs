import { pricingFields } from './pricingMath.mjs';
import { workflowFrame } from './workflows.mjs';

function control([field, label, amount]) {
  const id = 'price-' + field;
  const unit = field === 'margin' ? '%' : '₹';
  return `<div>
    <label for="${id}">${label} <span>(${unit})</span></label>
    <input id="${id}" inputmode="decimal" value="${amount}" autocomplete="off" spellcheck="false"
      aria-describedby="${id}-error" required>
    <span id="${id}-error" class="price-error"></span>
  </div>`;
}

export function pricingContent() {
  return workflowFrame(`<main class="price-page">
    <nav aria-label="Breadcrumb"><a href="/">Studio X OS</a> / Free tool</nav>
    <h1>Photography pricing calculator</h1>
    <p class="price-intro">See what you’ll keep from a wedding booking and what to charge for your target profit margin.</p>
    <p id="price-fallback">Enable JavaScript to edit the numbers, or use the worked example below.</p>
    <div id="pricing-calculator" hidden>
      <a class="price-jump" href="#price-heading"><span id="price-quick"></span> <span>Details ↓</span></a>
      <div class="price-layout">
        <div>
          <div class="price-head">
            <h2>Wedding package</h2>
            <div><button type="button" data-reset="clear">Clear</button><button type="button" data-reset="sample">Load example</button></div>
          </div>
          <p>Edit the example in rupees, excluding tax. Use 0 for costs that don’t apply.</p>
          <div class="price-fields">${pricingFields.slice(0, 2).map(control).join('')}</div>
          <h2>Costs for this booking</h2>
          <div class="price-fields">${pricingFields.slice(2).map(control).join('')}</div>
          <p class="price-privacy">No sign-in needed. Your numbers stay in this tab. Studio X OS doesn’t send or save them.</p>
        </div>
        <section class="price-review" aria-labelledby="price-heading">
          <h2 id="price-heading" tabindex="-1">Estimated profit before tax</h2>
          <div role="status" aria-atomic="true">
            <p id="pricing-notice" hidden>Check the highlighted fields to see your estimate.</p>
            <div id="price-results">
              <strong data-value="profit"></strong>
              <dl>
                <div><dt>Profit margin</dt><dd data-value="margin"></dd></div>
                <div><dt>Total costs</dt><dd data-value="cost"></dd></div>
                <div><dt>Target price</dt><dd data-value="target"></dd></div>
              </dl>
              <p data-value="outcome"></p>
            </div>
          </div>
        </section>
      </div>
    </div>
    <section class="price-math">
      <h2>How to price a wedding shoot</h2>
      <p>Include your own shooting and planning time, along with freelancer fees, editing, prints and travel. Add the booking’s share of overheads such as equipment and software to other costs. Count each expense once.</p>
      <p>For example, a ₹1,50,000 package with ₹1,05,000 in costs leaves ₹45,000 before tax. Divide ₹45,000 by the package price to get a <strong>30% profit margin</strong>.</p>
      <p>To work backwards, divide your costs by one minus the target margin. For a 30% margin, divide ₹1,05,000 by 0.70 to get ₹1,50,000. The calculator rounds the target price up to the nearest paisa.</p>
    </section>
    <aside><h2>Ready to share your price?</h2><a href="/photography-quotations-invoices">Get the free quotation template →</a></aside>
  </main>`);
}
