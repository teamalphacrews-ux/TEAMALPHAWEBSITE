import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUp,
  ArrowUpRight,
  BookOpen,
  ChevronDown,
  ChevronRight,
  CircleCheck,
  History,
  Library,
  MessageCircleQuestion,
  RotateCw,
  Plus,
  Search,
  ThumbsDown,
  ThumbsUp,
} from 'lucide-react';
import { saasRequest } from '../../../saas/api';
import StudioButton from './StudioButton';
import './supportChat.css';

const status = {
  verified: 'Verified',
  checked: 'Checked',
  question: 'One more detail',
  waiting: 'Waiting for result',
  unresolved: 'Still unresolved',
};
const getError = (error) =>
  error.status ? error.message : 'Connection interrupted. Try again with the same details.';
const send = (token, path, body, signal) =>
  saasRequest('/help/' + path, {
    expectedToken: token,
    body: body ?? undefined,
    method: body ? 'POST' : 'GET',
    signal,
  });

const MIN_REPLY_MS = 1200;
async function sendForReply(token, path, payload, signal, onQuestion) {
  const started = performance.now();
  const data = await send(token, path, payload, signal);
  const remaining = MIN_REPLY_MS - (performance.now() - started);
  if (remaining <= 0 || signal.aborted || data.priority === 'urgent' || data.busy || data.submitted) return data;

  // A repeated question can reopen an existing thread. Echo its redacted opening message.
  onQuestion(data.turns.at(path === 'issues' ? 0 : -1)?.message);
  await new Promise((resolve) => {
    function finish() {
      clearTimeout(timer);
      signal.removeEventListener('abort', finish);
      resolve();
    }
    const timer = setTimeout(finish, remaining);
    signal.addEventListener('abort', finish, { once: true });
  });
  return data;
}

function Article({ item, open = false, topic }) {
  return (
    <details className="sx-guide" open={open || undefined}>
      <summary>
        <BookOpen size={17} aria-hidden="true" />
        <span>{topic && <small>{topic}</small>}{item.title}</span>
        <ChevronRight aria-hidden="true" size={16} />
      </summary>
      {!open && <p>{item.answer}</p>}
      {!!item.checks?.length && (
        <ol>
          {item.checks.map((step, i) => (
            <li key={i}>{step}</li>
          ))}
        </ol>
      )}
      {item.verification && <p className="sx-guide-check"><CircleCheck size={16} aria-hidden="true" />{item.verification}</p>}
      <div className="sx-guide-links">
        {item.path && (
          <a href={item.path} target="_blank" rel="noopener noreferrer">
            Open in workspace <ArrowUpRight size={16} aria-hidden="true" />
          </a>
        )}
        {/^\/docs\/[a-z0-9-]+#[a-z0-9-]+$/.test(item.source) && (
          <a href={'/studio-os' + item.source} target="_blank" rel="noopener noreferrer">
            Full guide <ArrowUpRight size={16} aria-hidden="true" />
          </a>
        )}
      </div>
    </details>
  );
}

function ArticleList({ token, topics, search, setSearch, onAsk, onResume }) {
  const { query, topic } = search;
  const [result, setResult] = useState({});
  useEffect(() => {
    const controller = new AbortController();
    const timeout = setTimeout(
      () => {
        send(token, 'articles', { query: query.trim(), module: topic || undefined }, controller.signal)
          .then(({ articles }) => {
            if (!controller.signal.aborted) setResult({ search, articles });
          })
          .catch((error) => {
            if (!controller.signal.aborted) setResult({ search, error: getError(error) });
          });
      },
      query ? 220 : 0,
    );
    return () => {
      clearTimeout(timeout);
      controller.abort();
    };
  }, [search, token, query, topic]);
  const loading = result.search !== search;
  return (
    <div className="sx-assist-scroll">
      <label className="sx-article-search">
        <Search size={18} aria-hidden="true" />
        <input
          type="search"
          aria-label="Search help articles"
          placeholder="Search guides or enter an error code"
          maxLength={200}
          value={query}
          onChange={(e) => setSearch({ query: e.target.value, topic })}
        />
      </label>
      {!!topics.length && (
        <label className="sx-help-topic">
          <Library size={17} aria-hidden="true" />
          <select
            aria-label="Filter guides by topic"
            value={topic}
            onChange={(e) => setSearch({ query, topic: e.target.value })}
          >
            <option value="">All topics</option>
            {topics.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
          </select>
          <ChevronDown size={16} aria-hidden="true" />
        </label>
      )}
      {loading ? (
        <p role="status">Finding guides…</p>
      ) : result.error ? (
        <div role="alert">
          <p>{result.error}</p>
          <StudioButton variant="ghost" icon={RotateCw} type="button" onClick={() => setSearch({ ...search })}>
            Try again
          </StudioButton>
        </div>
      ) : result.articles?.length ? (
        <div className="sx-guide-stack">
          <p role="status" className="sx-aside">
            {result.articles.length === 1 ? '1 guide' : result.articles.length + ' guides'}
            {result.articles.length === 20 && ' shown · Narrow your search for more specific results.'}
          </p>
          {result.articles.map((item) => (
            <Article key={item.id} item={item} topic={!topic && topics.find((t) => t.id === item.module)?.label} />
          ))}
        </div>
      ) : (
        <>
          <p role="status">{topic ? 'No match in this topic.' : 'No matching guides. Try a shorter phrase or ask for help.'}</p>
          {topic && (
            <StudioButton type="button" variant="ghost" onClick={() => setSearch({ query, topic: '' })}>
              Search all topics
            </StudioButton>
          )}
        </>
      )}
      <StudioButton variant="ghost" icon={MessageCircleQuestion} onClick={onResume || (() => onAsk(query))} type="button">
        {onResume ? 'Back to your question' : 'Ask about this issue'}
      </StudioButton>
    </div>
  );
}

export default function SupportChat({ token, context, tab, onTab, onPreview, onTicket, submittedTicket }) {
  const [index, setIndex] = useState({});
  const [search, setSearch] = useState({ query: context.code || '', topic: '' });
  const topics = index.topics || [];
  const pageTopic = topics.find((item) => item.id === context.module);
  const [revision, refresh] = useState(0);
  const [rawIssue, setIssue] = useState(null);
  const issue = useMemo(
    () =>
      rawIssue?.id && rawIssue.id === submittedTicket?.issueId && !rawIssue.submitted
        ? { ...rawIssue, submitted: true, ticketId: submittedTicket.id }
        : rawIssue,
    [rawIssue, submittedTicket],
  );
  const [input, setInput] = useState('');
  const [pending, setPending] = useState(null);
  const typing = pending?.label === 'reply';
  const [failure, setFailure] = useState(null);
  const [fromError, setFromError] = useState(Boolean(context.fromError));
  const active = useRef(null),
    retry = useRef(null),
    editor = useRef(null),
    body = useRef(null);
  const last = issue?.turns.at(-1);
  useEffect(() => {
    const controller = new AbortController();
    send(token, 'issues?module=' + encodeURIComponent(context.module), null, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setIndex(data);
      })
      .catch((error) => {
        if (!controller.signal.aborted) setIndex({ error: getError(error) });
      });
    return () => controller.abort();
  }, [token, context.module, revision]);
  useEffect(() => () => active.current?.abort(), []);
  useEffect(() => {
    const scroll = body.current;
    if (!scroll) return;
    const latest = scroll.querySelectorAll('.sx-ask-turn');
    const anchor = latest[latest.length - 1];
    if (!issue || !anchor || pending || failure) scroll.scrollTop = pending || failure ? scroll.scrollHeight : 0;
    else scroll.scrollTop += anchor.getBoundingClientRect().top - scroll.getBoundingClientRect().top - 12;
  }, [issue, tab, pending, failure]);

  function start(value = '') {
    if (active.current) return;
    setIssue(null);
    setInput(value);
    setFromError(false);
    setFailure(null);
    retry.current = null;
    onTab('ask');
    refresh((n) => n + 1);
    requestAnimationFrame(() => editor.current?.focus());
  }
  async function perform(path, payload, label, success) {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setFailure(null);
    setPending({ label });
    const timer = setTimeout(() => controller.abort(), 20000);
    try {
      const data =
        label === 'reply'
          ? await sendForReply(token, path, payload, controller.signal, (question) =>
              setPending({ label, question }),
            )
          : await send(token, path, payload, controller.signal);
      if (!controller.signal.aborted) success(data);
    } catch (error) {
      if (active.current !== controller) return;
      setFailure({
        message: getError(error),
        expired: error.status === 401,
        retry: () => perform(path, payload, label, success),
      });
    } finally {
      clearTimeout(timer);
      if (active.current === controller) {
        active.current = null;
        setPending(null);
      }
    }
  }
  function ask(text) {
    const message = text.trim();
    if (!message || pending) return;
    if (retry.current?.message !== message) retry.current = { requestId: crypto.randomUUID(), message };
    const payload = issue
      ? retry.current
      : {
          ...retry.current,
          context: fromError
            ? context
            : {
                module: context.module,
                recordId: context.recordId,
                version: context.version,
                language: context.language,
              },
        };
    setInput(text);
    perform(issue ? 'issues/' + issue.id + '/message' : 'issues', payload, 'reply', (data) => {
      setIssue(data);
      setInput('');
      retry.current = null;
    });
  }
  function resume(id) {
    perform('issues/' + id, null, 'Opening conversation', (data) => {
      setIssue(data);
      setInput('');
      retry.current = null;
    });
  }
  const feedback = (value) =>
    perform('issues/' + issue.id + '/feedback', { value, turn: issue.turns.length }, 'Saving feedback', setIssue);
  const preview = () =>
    perform('issues/' + issue.id + '/preview', {}, 'Preparing preview', (data) =>
      data.ticketId ? onTicket(data.ticketId) : onPreview(data),
    );
  function guides(topic = '', query = '') {
    setSearch({ topic, query: query.slice(0, 200) });
    onTab('articles');
  }
  if (tab === 'articles') {
    return (
      <ArticleList
        token={token} topics={topics} search={search} setSearch={setSearch} onAsk={start}
        onResume={pending || input.trim() ? () => onTab('ask') : undefined}
      />
    );
  }
  const askFeedback =
    !issue?.showTickets &&
    !issue?.submitted &&
    !issue?.resolution &&
    last?.state === 'checked' &&
    last.source !== 'uncertain';
  const prompt = fromError ? 'What went wrong?' : 'How can we help?';
  return (
    <>
      {(issue || typing) && (
        <div className="sx-ask-toolbar">
          <span>Conversation</span>
          <StudioButton
            icon={Plus}
            size="sm"
            type="button"
            disabled={!!pending}
            onClick={() => start()}
            variant="ghost"
          >
            New issue
          </StudioButton>
        </div>
      )}
      <div ref={body} className="sx-assist-scroll" aria-live="polite" aria-relevant="additions text">
        {!issue && !typing && (
          <>
            <h3>{prompt}</h3>
            {!fromError && (
              <p className="sx-ask-context">
                {pageTopic ? 'Common questions about ' + pageTopic.label : 'Common questions'}
              </p>
            )}
            {fromError && (
              <p className="sx-aside">
                {context.code ? 'Error ' + context.code + '. ' : ''}Describe what you expected, or check this error.
              </p>
            )}
            <div className="sx-ask-choices">
              {fromError && (
                <button
                  disabled={!!pending}
                  type="button"
                  onClick={() => ask('Check this error in ' + context.module)}
                >
                  Check this error
                  <ChevronRight size={16} />
                </button>
              )}
              {index.shortcuts?.map((item) => (
                <button type="button" disabled={!!pending} key={item} onClick={() => ask(item)}>
                  {item}
                  <ChevronRight size={16} aria-hidden="true" />
                </button>
              ))}
            </div>
            {index.error && (
              <div role="alert">
                <p>{index.error}</p>
                <StudioButton variant="ghost" icon={RotateCw} type="button" onClick={() => refresh((n) => n + 1)}>
                  Try again
                </StudioButton>
              </div>
            )}
            <button className="sx-help-browse" type="button" onClick={() => guides(pageTopic?.id)}>
              <BookOpen size={18} aria-hidden="true" />
              {pageTopic ? 'Browse guides for this page' : 'Browse all guides'}
              <ChevronRight size={16} aria-hidden="true" />
            </button>
            {!!index.issues?.length && (
              <details className="sx-past">
                <summary>
                  <History size={17} aria-hidden="true" />
                  Recent conversations
                  <ChevronRight size={16} aria-hidden="true" />
                </summary>
                {index.issues.map((row) => (
                  <button key={row.id} type="button" disabled={!!pending} onClick={() => resume(row.id)}>
                    <span dir="auto">{row.title}</span>
                    <small>
                      {row.submitted
                        ? 'Ticket'
                        : row.resolution
                          ? 'Resolved'
                          : new Date(row.at).toLocaleDateString()}
                    </small>
                  </button>
                ))}
              </details>
            )}
          </>
        )}
        {issue?.turns.map((turn, i) => (
          <div key={i} className="sx-ask-turn">
            <p className="sx-ask-user" dir="auto">
              {turn.message}
            </p>
            {turn.action && (
              <p className="sx-aside">
                {turn.state === 'verified' ? 'Action taken' : 'Attempted'} · {turn.action}
              </p>
            )}
            {turn.source === 'fallback' && (
              <p className="sx-aside">AI is unavailable. Here’s the closest reviewed guide.</p>
            )}
            <div className="sx-ask-status">
              {turn.state === 'verified' && <CircleCheck size={16} aria-hidden="true" />}
              {turn.articleId || turn.source === 'guide' || turn.source === 'ai'
                ? 'Help article'
                : status[turn.state] || 'Studio X OS'}
            </div>
            {turn.translation && <p dir="auto">{turn.translation}</p>}
            <p dir="auto" className={turn.translation ? 'sx-aside' : undefined}>
              {turn.answer}
            </p>
          </div>
        ))}
        {issue?.article && <Article key={issue.article.id} item={issue.article} open />}
        {issue?.showTickets && (
          <StudioButton type="button" onClick={() => onTab('tickets')}>
            Open My tickets
          </StudioButton>
        )}
        {issue?.recovery && (
          <a href="/studio-os/forgot-password" target="_blank" rel="noopener noreferrer">
            Forgot password?
          </a>
        )}
        {issue && !typing && !issue.submitted && !issue.busy && (
          <>
            {issue.resolution === 'confirmed' && <p role="status">Thanks for confirming that worked.</p>}
            {askFeedback && <p className="sx-ask-check">Did that fix it?</p>}
            <div className="sx-ask-actions">
              {askFeedback && (
                <StudioButton type="button" disabled={!!pending} onClick={() => feedback('fixed')}>
                  Yes, fixed
                </StudioButton>
              )}
              {(askFeedback || issue.resolution || issue.needsRecord || last?.source === 'uncertain') && (
                <StudioButton
                  variant="ghost"
                  type="button"
                  disabled={!!pending}
                  onClick={() => feedback('unresolved')}
                >
                  Still not working
                </StudioButton>
              )}
            </div>
            {last?.source === 'uncertain' && (
              <button className="sx-help-browse" type="button" onClick={() => guides('', last.message)}>
                <Search size={18} aria-hidden="true" />
                Search guides for this question
                <ChevronRight size={16} aria-hidden="true" />
              </button>
            )}
            {issue.eligible && (
              <div className="sx-ask-preview">
                <p>
                  {issue.priority === 'urgent' ? 'Urgent review · ' : ''}You can edit the details before you submit.
                </p>
                <StudioButton type="button" variant="primary" fullWidth disabled={!!pending} onClick={preview}>
                  Create support ticket
                </StudioButton>
              </div>
            )}
          </>
        )}
        {issue?.busy && (
          <StudioButton onClick={() => resume(issue.id)} type="button" disabled={!!pending}>
            Check progress
          </StudioButton>
        )}
        {issue?.ticketId && (
          <StudioButton onClick={() => onTicket(issue.ticketId)} type="button">
            View ticket and reply
          </StudioButton>
        )}
        {issue && !typing && !issue.busy && last?.state !== 'question' && (
          <div className="sx-ask-rating">
            <span>Was this helpful?</span>
            <StudioButton
              type="button"
              variant="icon"
              label="Helpful"
              aria-pressed={issue.satisfaction === true}
              icon={ThumbsUp}
              disabled={!!pending}
              onClick={() => feedback('helpful')}
            />
            <StudioButton
              type="button"
              variant="icon"
              label="Not helpful"
              aria-pressed={issue.satisfaction === false}
              icon={ThumbsDown}
              disabled={!!pending}
              onClick={() => feedback('unhelpful')}
            />
          </div>
        )}
        {pending?.question && (
          <p className="sx-ask-user" dir="auto">
            {pending.question}
          </p>
        )}
        <div role="status" className="sx-ask-progress">
          {typing ? (
            <span className="sx-ask-typing">
              StudioXOS is typing
              <span aria-hidden="true">
                <i />
                <i />
                <i />
              </span>
            </span>
          ) : (
            pending && pending.label + '…'
          )}
        </div>
        {failure && (
          <div role="alert">
            <p>{failure.message}</p>
            {failure.expired ? (
              <a href="/studio-os/login" target="_blank" rel="noopener noreferrer">
                Sign in again
              </a>
            ) : (
              <StudioButton variant="ghost" type="button" onClick={failure.retry}>
                Try again
              </StudioButton>
            )}
          </div>
        )}
      </div>
      {!issue?.submitted && (
        <form
          className="sx-ask-composer"
          onSubmit={(event) => {
            event.preventDefault();
            ask(input);
          }}
        >
          <div>
            <textarea
              ref={editor}
              aria-label="Message StudioXOS"
              placeholder={issue?.needsRecord ? 'Enter the document number' : issue ? 'Ask a follow-up…' : 'Ask a question…'}
              maxLength={1200}
              readOnly={!!pending}
              value={pending?.question ? '' : input}
              rows={2}
              onChange={(event) => {
                setInput(event.target.value);
                setFailure(null);
              }}
            />
            <StudioButton
              variant="primary"
              type="submit"
              iconOnly
              icon={ArrowUp}
              label="Send message"
              disabled={!input.trim() || !!pending || issue?.busy}
            />
          </div>
          <small>
            {index.aiEnabled && 'AI matches redacted questions to guides. '}Leave out passwords, codes, payment
            details and private links.
          </small>
        </form>
      )}
    </>
  );
}
