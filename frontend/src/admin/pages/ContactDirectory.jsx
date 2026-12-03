import { ArrowUpRight, Ellipsis, Mail, Pencil, Phone, Trash2 } from 'lucide-react';
import { Link, useLocation } from 'react-router-dom';
import { contactDirectoryType, contactDisplayName } from '../components/contacts/contactDirectoryData';
import { WorkspaceActionMenu } from '../components/operations/WorkspaceActionMenu';
import { recordDate } from '../components/operations/workspaceData';
import { initials } from '../components/studio/leadUtils';
import { emailHref, phoneHref } from '../../utils/projectWorkspace';
import './contactDirectoryRecords.css';

function useDirectoryReturnState() {
  const { search } = useLocation();
  const params = new URLSearchParams(search);
  params.delete('new');
  const query = params.toString();
  return { contactDirectorySearch: query ? '?' + query : '' };
}

function ContactIdentity({ contact, returnState }) {
  const name = contactDisplayName(contact);
  return <Link className="contact-person-link" to={'/admin/contacts/' + encodeURIComponent(contact._id)} state={returnState}>
    <span className="contact-person-initials" aria-hidden="true">{initials(name)}</span>
    <span className="contact-person-identity">
      <span className="contact-person-name">{name}<ArrowUpRight size={14} aria-hidden="true" /></span>
      {contact.company && contact.company !== name && <small>{contact.company}</small>}
    </span>
  </Link>;
}

function ContactMethods({ contact }) {
  const email = String(contact.email || '').trim();
  const phone = String(contact.phone || '').trim();
  const methods = [
    { value: email, href: emailHref(email), Icon: Mail, label: 'Email' },
    { value: phone, href: phoneHref(phone), Icon: Phone, label: 'Call' },
  ].filter(method => method.value);
  if (!methods.length) return <span className="contact-method-missing">No email or phone</span>;
  return <div className="contact-person-methods">{methods.map(method => {
    const { value, href, Icon, label } = method;
    const content = <><Icon size={15} aria-hidden="true" /><span>{value}</span></>;
    return href ? <a key={label} href={href} aria-label={`${label} ${value}`}>{content}</a>
      : <span key={label}>{content}</span>;
  })}</div>;
}

function ContactType({ contact }) {
  const type = contactDirectoryType(contact);
  return <span className="contact-kind" data-kind={type}>{type}</span>;
}

function ContactAdded({ value, withLabel = false }) {
  if (!value || !Number.isFinite(new Date(value).getTime())) return <span className="contact-added">—</span>;
  return <time dateTime={new Date(value).toISOString()} className="contact-added">{withLabel && 'Added '}{recordDate(value)}</time>;
}

function ContactActions({ contact, onEdit, onDelete }) {
  if (!onEdit && !onDelete) return null;
  return <WorkspaceActionMenu className="contact-person-more" ariaLabel={'Actions for ' + contactDisplayName(contact)}
    label={<Ellipsis size={18} aria-hidden="true" />} hideChevron>
    {onEdit && <button type="button" aria-haspopup="dialog" onClick={() => onEdit(contact)}><Pencil size={16} aria-hidden="true" />Edit contact</button>}
    {onDelete && <button type="button" aria-haspopup="dialog" className="danger" onClick={() => onDelete(contact)}><Trash2 size={16} aria-hidden="true" />Delete contact</button>}
  </WorkspaceActionMenu>;
}

export default function ContactDirectory({ contacts, onEdit, onDelete }) {
  const returnState = useDirectoryReturnState();
  return <ul className="contact-records contact-people-surface record-people" role="list" aria-label="Contact cards">{contacts.map(contact =>
    <li className="contact-person-card" key={contact._id}>
      <header>
        <h2><ContactIdentity contact={contact} returnState={returnState} /></h2>
        <ContactActions contact={contact} onEdit={onEdit} onDelete={onDelete} />
      </header>
      <ContactMethods contact={contact} />
      <footer><ContactType contact={contact} /><ContactAdded value={contact.createdAt} withLabel /></footer>
    </li>)}</ul>;
}

export function ContactList({ contacts, onEdit, onDelete }) {
  const returnState = useDirectoryReturnState();
  const showActions = Boolean(onEdit || onDelete);
  return <div className="contact-records contact-list-surface"><table className="contact-directory-table" aria-label="Contacts" role="table">
    <thead role="rowgroup"><tr role="row">
      <th role="columnheader" scope="col">Contact</th><th role="columnheader" scope="col">Email & phone</th>
      <th role="columnheader" scope="col">Type</th><th role="columnheader" scope="col">Added</th>
      {showActions && <th role="columnheader" scope="col" className="contact-action-column"><span className="sr-only">Actions</span></th>}
    </tr></thead>
    <tbody role="rowgroup">{contacts.map(contact => <tr role="row" key={contact._id}>
      <td role="cell" className="contact-identity-column"><ContactIdentity contact={contact} returnState={returnState} /></td>
      <td role="cell" className="contact-method-column"><ContactMethods contact={contact} /></td>
      <td role="cell" className="contact-kind-column"><ContactType contact={contact} /></td>
      <td role="cell" className="contact-added-column"><span className="contact-added-label" aria-hidden="true">Added </span><ContactAdded value={contact.createdAt} /></td>
      {showActions && <td role="cell" className="contact-action-column"><ContactActions contact={contact} onEdit={onEdit} onDelete={onDelete} /></td>}
    </tr>)}</tbody>
  </table></div>;
}
