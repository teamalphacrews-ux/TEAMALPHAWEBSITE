// Keep one source for availability text across the desktop diagram and phone directory.
export function mountPhoneConnections(section) {
  if (!section) return;
  const detailRows = [...section.querySelectorAll('.sos-connection-details [data-connection]')];
  const nodes = new Map([...section.querySelectorAll('.sos-connection-node')].map(node => [
    [...node.classList].find(item => item.startsWith('connection-'))?.slice('connection-'.length),
    node,
  ]));
  if (!detailRows.length || !nodes.size) return;

  const directory = document.createElement('ul');
  directory.className = 'sos-phone-connections';
  directory.setAttribute('aria-label', 'Connections and availability');

  function addRow(title, status, art, description) {
    const row = document.createElement('li');
    const header = document.createElement(description ? 'summary' : 'div');
    const copy = document.createElement('span');
    const name = document.createElement('strong');
    const state = document.createElement('small');
    header.className = 'sos-phone-connection-row';
    name.textContent = title;
    state.textContent = status;
    copy.append(name, state);
    if (art) {
      const mark = art.cloneNode(true);
      mark.setAttribute('aria-hidden', 'true');
      header.append(mark);
    }
    header.append(copy);
    if (description) {
      const details = document.createElement('details');
      const body = document.createElement('p');
      body.textContent = description;
      details.append(header, body);
      row.append(details);
    } else {
      row.append(header);
    }
    directory.append(row);
  }

  for (const item of detailRows) {
    const term = item.querySelector('dt');
    const keys = item.dataset.connection.split(' ');
    const art = (nodes.get(keys[0]) || nodes.get(keys[0] === 'bank' ? 'payments' : 'smart-link'))
      ?.querySelector('.sos-connection-art');
    addRow(term.firstChild.textContent, term.querySelector('span')?.textContent, art, item.querySelector('dd')?.textContent);
    for (const key of keys) nodes.delete(key);
  }
  for (const node of nodes.values()) {
    addRow(node.querySelector('strong').textContent, node.querySelector('small').textContent, node.querySelector('.sos-connection-art'));
  }
  section.querySelector('.sos-connections').before(directory);
  section.classList.add('has-phone-directory');
  return () => {
    directory.remove();
    section.classList.remove('has-phone-directory');
  };
}
