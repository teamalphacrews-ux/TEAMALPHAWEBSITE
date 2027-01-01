import { automationKeys, messageLabels, messageStates } from './whatsappSchedules';

function confirmedReceipt(receipt) {
  if (!['delivered', 'read'].includes(receipt?.state) || typeof receipt.at !== 'string' ||
      !Number.isFinite(Date.parse(receipt.at))) return null;
  return receipt;
}

export default function WhatsAppDeliverySummary({ delivery, recent }) {
  if (!delivery || typeof delivery !== 'object' || Array.isArray(delivery)) {
    return <p className="sx-wa-receipts">Delivery history unavailable. Refresh to check for receipts.</p>;
  }
  const rows = automationKeys.map(key => ({
    key, receipt: confirmedReceipt(delivery[key]), latest: recent.find(row => row.kind === key),
  }));
  const confirmed = rows.filter(row => row.receipt).length;
  return <details className="sx-wa-receipts">
    <summary>Delivery confirmed for {confirmed} of {rows.length} automations</summary>
    <p>Confirmations count Delivered or Read receipts on file for the current sender and template. The latest attempt may have used different settings. Times are local to this device.</p>
    <div className="sx-wa-receipt-list">
      {rows.map(({ key, receipt, latest }) => <div key={key} className="sx-wa-row">
        <span><strong>{messageLabels[key]}</strong>
          <small>{receipt ? <>Last receipt · {messageStates[receipt.state]} · <time dateTime={receipt.at}>
            {new Date(receipt.at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}</time></> : 'No delivery receipt on file'}</small>
          <small>{latest ? 'Latest attempt · ' + (messageStates[latest.state] || messageStates.unknown) : 'No recent attempt listed'}</small>
        </span>
      </div>)}
    </div>
  </details>;
}
