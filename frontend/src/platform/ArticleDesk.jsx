import { useState } from 'react';
import { ChevronRight, Plus } from 'lucide-react';
import { useSupportData, useSupportSubmit } from './useSupportData';
import { articleDraft } from './supportConsoleData';
import { DateStamp, HelpDialog, LoadState, Select } from './SupportControls';

const labels = { draft: 'Draft', reviewed: 'Reviewed', published: 'Published', withdrawn: 'Withdrawn' };
function moduleName(key) {
  return ({ 'client-link': 'Client Smart Link', quotes: 'Quotations', whatsapp: 'WhatsApp' })[key]
    || (key[0].toUpperCase() + key.slice(1)).replaceAll('-', ' ');
}

const decisions = {
  review: ['Review draft', 'Check the answer, instructions and source. Marking this version reviewed makes it eligible for publishing.', 'Mark reviewed', 'Article reviewed.'],
  publish: ['Publish this version?', 'People with access to this module will be able to read this guidance.', 'Publish article', 'Article published.'],
  rollback: ['Roll back publication?', 'This restores the previous published version. If there was no prior version, the article will be withdrawn.', 'Confirm rollback', 'Publication rolled back.'],
};

function ArticlePreview({ article }) {
  return <div className="psArticle">
    <small>{moduleName(article.module)} · Revision {article.revision} · {labels[article.status]}</small>
    <h3>{article.title}</h3><p>{article.answer}</p>
    <h3>Checks</h3>
    <ol>{article.checks.map((check, index) => <li key={index}>{check}</li>)}</ol>
    <h3>Source</h3><p>{article.source}</p>
    <small>{article.publishedRevision ? 'Published revision ' + article.publishedRevision : 'No published revision'}</small>
  </div>;
}

function Editor({ article, modules, request, close, saved }) {
  const [editing, setEditing] = useState(!article.id);
  const [values, setValues] = useState({
    ...article, title: article.title || '', module: article.module || modules[0], source: article.source || '',
    answer: article.answer || '', checks: (article.checks || []).join('\n'),
  });
  const [action, setAction] = useState('');
  const { busy, error, setError, submit } = useSupportSubmit(request, saved);
  function field(key) {
    return { name: key, value: values[key], onChange: e => setValues({ ...values, [key]: e.target.value }) };
  }
  function draft(event) {
    event.preventDefault();
    try { submit('/help/articles', articleDraft(values), 'Draft saved.'); }
    catch (reason) { setError(reason.message); }
  }
  function choose(next) { setError(''); setAction(next); }
  const decision = decisions[action];
  const title = editing ? (article.id ? 'Edit draft' : 'New help article') : decision?.[0] || 'Help article';
  const next = { draft: 'review', reviewed: 'publish' }[article.status];

  return <HelpDialog title={title} close={close} busy={busy}>
    {editing ? <form onSubmit={draft}>
      <p>Write original guidance from a verified source. Leave out customer details, conversations, links and credentials.</p>
      <fieldset disabled={busy}>
        <Select name="module" label="Module" disabled={Boolean(article.id)}
          choices={Object.fromEntries(modules.map(module => [module, moduleName(module)]))}
          value={values.module} change={module => setValues({ ...values, module })}/>
        <label>Article title<input required minLength={5} maxLength={120} {...field('title')}/></label>
        <label>Answer<textarea required minLength={10} maxLength={1200} rows={5} {...field('answer')}/></label>
        <label>Checks<textarea required rows={4} maxLength={1204} {...field('checks')}/>
          <small>One check per line, up to five. Use 3–240 characters each.</small>
        </label>
        <label>Source reference<input required minLength={3} maxLength={180} {...field('source')}/></label>
        {article.publishedRevision && <p>The current published revision stays available until the next publication.</p>}
        {error && <p role="alert">{error}</p>}
        <div className="actions"><button type="button" onClick={close}>Cancel</button>
          <button className="primary" type="submit">{busy ? 'Saving…' : 'Save draft'}</button></div>
      </fieldset>
    </form> : <>
      {decision && <p className="psMessage">{decision[1]}</p>}
      <ArticlePreview article={article}/>
      {error && <p role="alert">{error}</p>}
      {decision ? <div className="actions">
        <button disabled={busy} onClick={() => choose('')}>Back</button>
        <button className="primary" disabled={busy} onClick={() => submit('/help/articles/' +
          encodeURIComponent(article.id) + '/' + action, { revision: article.revision }, decision[3])}>
          {busy ? 'Saving…' : decision[2]}
        </button>
      </div> : <div className="actions">
        {article.canRollback && <button className="psWithdraw" onClick={() => choose('rollback')}>Roll back</button>}
        <button onClick={() => setEditing(true)}>Edit draft</button>
        {next && <button className="primary" onClick={() => choose(next)}>{next === 'review' ? 'Review' : 'Publish'}</button>}
      </div>}
    </>}
  </HelpDialog>;
}

export default function ArticleDesk({ request, refresh, onChanged }) {
  const result = useSupportData(request, '/help/articles', refresh);
  const [editor, setEditor] = useState(null);
  const [notice, setNotice] = useState('');
  const [term, setTerm] = useState('');
  function saved(message) { setEditor(null); setNotice(message); setTerm(''); onChanged(); }
  // Keep a draft mounted if the automatic inbox refresh fails in the background.
  return <>
    {result.data ? <ArticleList data={result.data} term={term} setTerm={setTerm} notice={notice}
      open={article => setEditor({ article, modules: result.data.modules })}/> : <LoadState result={result}/>}
    {editor && <Editor {...editor} request={request} saved={saved} close={() => setEditor(null)}/>}
  </>;
}

function ArticleList({ data, term, setTerm, notice, open }) {
  const { articles, suggestions } = data;
  const visible = articles.filter(item => [item.title, item.module, moduleName(item.module), item.status].join(' ').toLowerCase().includes(term.trim().toLowerCase()));
  return <>
    <section className="panel">
      <div className="psToolbar between">
        <input type="search" aria-label="Search articles" placeholder="Search articles" value={term} onChange={e => setTerm(e.target.value)}/>
        <button className="primary" onClick={() => open({})}><Plus size={16}/>New article</button>
      </div>
      {notice && <div className="psNotice" role="status">{notice}</div>}
      {!visible.length && <div className="psEmpty"><h2>{term ? 'No matching articles' : 'No staff articles yet'}</h2>
        <p>{term ? 'Try a different title, status or module.' : 'Create a draft and review the guidance before publishing.'}</p></div>}
      {visible.map(item => <button key={item.id} className="psRecord" onClick={() => open(item)}>
        <span className="psText"><b>{item.title}</b>
          <small>{moduleName(item.module)} · Revision {item.revision}
            {item.publishedRevision && item.revision !== item.publishedRevision ? ' · Live revision ' + item.publishedRevision : ''}
          </small></span>
        <span className="psStatus" data-state={labels[item.status]}>{labels[item.status]}</span>
        <DateStamp value={item.updatedAt}/><ChevronRight className="psArrow" size={17}/>
      </button>)}
    </section>
    <section className="panel psSuggestions">
      <div className="psToolbar">
        <h2>Article suggestions</h2>
        <p>{suggestions.length ? 'Review recurring issues and write a draft using verified guidance.' : 'Recurring resolved issues will appear here without customer details.'}</p>
      </div>
      {suggestions.map((item, index) => <button className="psRecord" key={item.module + index}
        onClick={() => open({ module: item.module, title: item.title })}>
        <span className="psText"><b>{item.title}</b><small>{moduleName(item.module)} · {item.count} resolved cases</small></span>
        <span className="psSuggest">Start draft</span><ChevronRight className="psArrow" size={17}/>
      </button>)}
    </section>
  </>;
}
