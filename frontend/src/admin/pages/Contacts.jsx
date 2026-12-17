import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { LayoutGrid, List, Plus, X } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useRecordCreation } from '../../saas/RecordAllowance';
import { IS_COMMERCIAL_DEPLOYMENT } from '../../saas/release';
import { canDeleteWorkspaceModule, canWriteWorkspaceModule } from '../../utils/workspaceActions';
import StudioButton from '../components/common/StudioButton';
import StudioSelect from '../components/common/StudioSelect';
import WorkspaceMotionTitle from '../components/common/WorkspaceMotionTitle';
import { useWorkspaceModuleSearch } from '../components/common/WorkspaceModuleSearch';
import { ContactForm } from '../components/contacts/ContactWorkflowUI';
import { ContactDeleteDialog } from '../components/contacts/ContactRecordActions';
import { buildContactDirectory } from '../components/contacts/contactDirectoryData';
import { useWorkspaceData } from '../components/operations/workspaceData';
import { WorkspaceEmpty, WorkspaceError, WorkspaceSearch } from '../components/operations/WorkspaceUI';
import ContactDirectory, { ContactList } from './ContactDirectory';
import RecordViewSwitch from './RecordViewSwitch';
import './referenceContacts.css';
import './projectContactRefinement.css';
import './studioRecordDesk.css';
import './directoryRegister.css';

const typeLabels = { All: 'All contacts', Client: 'Clients', Lead: 'Leads', Other: 'Other' };
const sortLabels = { name: 'Name A–Z', recent: 'Newest first', oldest: 'Oldest first' };
const views = [
  { id: 'people', label: 'People', icon: LayoutGrid },
  { id: 'list', label: 'List', icon: List },
];

export default function Contacts() {
  const { user } = useAuth();
  const canEdit = !IS_COMMERCIAL_DEPLOYMENT || canWriteWorkspaceModule(user, 'contacts');
  const { meter, guard } = useRecordCreation('clients', canEdit);
  const canDelete = IS_COMMERCIAL_DEPLOYMENT && canDeleteWorkspaceModule(user, 'contacts');
  const { data, loading, error, reload } = useWorkspaceData(['/api/contacts']);
  const [contacts = []] = data;
  const [editing, setEditing] = useState(undefined);
  const [deleting, setDeleting] = useState(null);
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const type = Object.hasOwn(typeLabels, params.get('type')) ? params.get('type') : 'All';
  const sort = Object.hasOwn(sortLabels, params.get('sort')) ? params.get('sort') : 'name';
  const query = params.get('search') || '';
  const view = IS_COMMERCIAL_DEPLOYMENT && params.get('view') !== 'list' ? 'people' : 'list';

  const changeParams = changes => {
    setParams(current => {
      const next = new URLSearchParams(current);
      for (const [key, value] of Object.entries(changes)) {
        if (value) next.set(key, value);
        else next.delete(key);
      }
      return next;
    }, { replace: true });
  };
  const setQuery = value => changeParams({ search: value });
  const useTopbarSearch = useWorkspaceModuleSearch({ label: 'Search contacts', query, onChange: setQuery });
  const { visible, counts } = buildContactDirectory(contacts, { query, type, sort });
  const filtered = Boolean(query.trim()) || type !== 'All';
  const clearFilters = () => changeParams({ search: '', type: '' });
  const creatingFromLink = IS_COMMERCIAL_DEPLOYMENT && canEdit && params.get('new') === '1';
  const formContact = creatingFromLink ? null : editing;
  const closeForm = () => {
    setEditing(undefined);
    if (creatingFromLink) changeParams({ new: '' });
  };
  const saved = contact => {
    setEditing(undefined);
    if (formContact) {
      reload();
      return;
    }
    const directoryParams = new URLSearchParams(params);
    directoryParams.delete('new');
    const search = directoryParams.toString();
    navigate('/admin/contacts/' + encodeURIComponent(contact._id), {
      replace: creatingFromLink,
      state: { contactDirectorySearch: search ? '?' + search : '' },
    });
  };
  const Records = view === 'people' ? ContactDirectory : ContactList;
  const resultCount = (filtered ? visible.length + ' of ' : '') + counts.All + (counts.All === 1 ? ' contact' : ' contacts');

  return <div className={'directory-register contact-register reference-workspace project-contact-workspace project-contact-register' + (IS_COMMERCIAL_DEPLOYMENT ? ' record-desk record-contact-directory' : '')}>
    <div className="studio-page-heading directory-register-heading workspace-register-heading">
      <div>
        <WorkspaceMotionTitle>Contacts</WorkspaceMotionTitle>
        <p className="directory-register-count" role="status">{!loading && !error && resultCount}</p>
      </div>
      {canEdit && <StudioButton type="button" variant="primary" icon={Plus} onClick={guard(() => setEditing(null))}>New contact</StudioButton>}
    </div>
    {meter}
    {!useTopbarSearch && <WorkspaceSearch value={query} onChange={setQuery} placeholder="Search contacts" maxLength={512} />}
    <div className="directory-register-toolbar" role="group" aria-label="Contact views and filters">
      {IS_COMMERCIAL_DEPLOYMENT && <RecordViewSwitch value={view} onChange={value => changeParams({ view: value === 'people' ? '' : value })}
        label="Contact view" views={views} surfaceSelector=".record-people,.contact-list-surface" />}
      <div className="directory-register-filters">
        <StudioSelect aria-label="Filter contacts by type" value={type} onChange={event => changeParams({ type: event.target.value === 'All' ? '' : event.target.value })}>
          {Object.entries(typeLabels).map(([key, label]) => <option key={key} value={key}>{label}{!loading && !error ? ' · ' + counts[key] : ''}</option>)}
        </StudioSelect>
        <StudioSelect aria-label="Sort contacts" value={sort} onChange={event => changeParams({ sort: event.target.value === 'name' ? '' : event.target.value })}>
          {Object.entries(sortLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </StudioSelect>
      </div>
    </div>
    {query.trim() && !loading && !error && visible.length > 0 && (
      <button type="button" className="directory-search-filter" aria-label={'Clear search for ' + query.trim()} onClick={() => setQuery('')}>
        <span>“{query.trim()}”</span><X size={14} aria-hidden="true" />
      </button>
    )}
    <section className="directory-register-results" aria-label="Contact directory" aria-busy={loading}>
      {loading ? <WorkspaceEmpty loading /> : error ? <WorkspaceError error={error} retry={reload} /> : visible.length > 0 ? (
        <Records contacts={visible} onEdit={canEdit ? setEditing : undefined} onDelete={canDelete ? setDeleting : undefined} />
      ) : filtered ? (
        <WorkspaceEmpty title="No matching contacts" description="Try another name, email, phone number, or contact type.">
          <StudioButton type="button" onClick={clearFilters}>Clear filters</StudioButton>
        </WorkspaceEmpty>
      ) : (
        <WorkspaceEmpty title="No contacts yet" description={canEdit ? 'Add a contact to start a project or prepare a quote.' : 'Contacts shared with you will appear here.'} />
      )}
    </section>
    {canDelete && deleting && <ContactDeleteDialog contact={deleting} onClose={() => setDeleting(null)} onDeleted={() => { setDeleting(null); reload(); }} />}
    {canEdit && formContact !== undefined && <ContactForm key={formContact?._id || 'new-contact'} record={formContact} onClose={closeForm} onSaved={saved} />}
  </div>;
}
