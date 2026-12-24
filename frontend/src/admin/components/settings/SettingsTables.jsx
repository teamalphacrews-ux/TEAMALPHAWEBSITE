import { useId, useState } from 'react';
import { ArrowUpRight, ChevronDown, ChevronRight, ListTree } from 'lucide-react';
import { Link } from 'react-router-dom';
import { settingsTopicNames } from '../../../utils/settingsTopics';
import './settingsTables.css';

function DirectoryRow({ section, sectionLink, summaries, sectionLocation, changed, onSelect }) {
  const [expanded, setExpanded] = useState(false);
  const id = useId();
  const titles = settingsTopicNames(section.id);
  const shortcuts = titles.length > 1;
  const value = summaries.sections[section.id];
  return <>
    <tr className="sx-directory-row">
      <th scope="row">{sectionLink(section, false, true)}</th>
      <td>
        <span className="sx-setting-value">{value || section.hint}</span>
        {changed && <small className="sx-draft-label">Unsaved changes</small>}
      </td>
      <td>
        {shortcuts ? <button type="button" aria-label={'Options for ' + section.title}
          aria-expanded={expanded} aria-controls={id} onClick={() => setExpanded(!expanded)}>
          <span>{titles.length} options</span><ListTree size={16} /><ChevronDown size={16} />
        </button> : <ChevronRight size={17} aria-hidden="true" />}
      </td>
    </tr>
    {shortcuts && <tr id={id} hidden={!expanded}>
      <td colSpan={3}>
        {expanded && <div className="sx-shortcut-links">
          {titles.map(title => <Link key={title} to={sectionLocation(section.id)}
            state={{ settingsTopic: title }} onClick={() => onSelect(section.group)}>
            <span>{title}</span>
            <small>{summaries.topics[title]}</small>
            <ArrowUpRight size={15} aria-hidden="true" />
          </Link>)}
        </div>}
      </td>
    </tr>}
  </>;
}

export function SettingsTable({ title, sections, changed, ...props }) {
  return <table className="sx-directory-table" aria-label={title + ' settings'}>
    <thead><tr><th scope="col">Setting</th><th scope="col">At a glance</th><th scope="col">Options</th></tr></thead>
    <tbody>{sections.map(section =>
      <DirectoryRow key={section.id} section={section} changed={changed.includes(section.id)} {...props} />
    )}</tbody>
  </table>;
}

// The list is built from the headings actually mounted by this editor. A
// permission check or an unavailable service can remove an entire group.
export function TopicTable({ entries, summaries, busy }) {
  const openTopic = ({ button, show }) => {
    // Read-only studio forms disable the entire fieldset, including the
    // original headings. Navigation can reveal a panel without enabling it.
    if (!button.isConnected || busy) return;
    show();
    requestAnimationFrame(() => {
      if (!button.matches(':disabled')) button.focus({ preventScroll: true });
      button.scrollIntoView({ block: 'start', behavior: 'instant' });
    });
  };
  const [collapsed, setCollapsed] = useState(() => window.matchMedia('(max-width: 680px)').matches);
  const id = useId();
  if (entries.length < 2) return null;
  return <section className="sx-topic-index">
    <button type="button" aria-controls={id} aria-expanded={!collapsed} onClick={() => setCollapsed(!collapsed)}>
      <ListTree size={17} />On this page <span>{entries.length}</span><ChevronDown size={16} />
    </button>
    <table id={id} hidden={collapsed} aria-label="Options on this page">
      <tbody>
        {entries.map(entry => <tr key={entry.id}>
          <th scope="row">
            <button type="button" disabled={busy} aria-label={'Go to ' + entry.title} aria-controls={entry.id + '-content'}
              onClick={() => openTopic(entry)}>
              <span>{entry.title}</span>
              {summaries[entry.title] && <small>{summaries[entry.title]}</small>}
              <ChevronRight size={15} />
            </button>
          </th>
        </tr>)}
      </tbody>
    </table>
  </section>;
}
