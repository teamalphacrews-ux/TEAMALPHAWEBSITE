import useWorkspacePageName from '../components/common/useWorkspacePageName';
import { useAuth } from '../../context/AuthContext';
import { hasModuleAccess, hasFullModuleAccess } from '../../utils/moduleAccess';
import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  ArrowLeft,
  ArrowUpRight,
  MessageSquare,
  Search,
  Send,
  RefreshCw,
} from "lucide-react";
import { WorkspaceHeader, WorkspaceError } from "../components/operations/WorkspaceUI";
import { useWorkspaceModuleSearch, WorkspaceSearchSummary } from "../components/common/WorkspaceModuleSearch";
import {
  workspaceRequest,
  recordError,
} from "../components/operations/workspaceData";
import { messageRequestId } from "../../utils/clientProjectData";
import { IS_COMMERCIAL_DEPLOYMENT } from "../../saas/release";
import "./projectSupport.css";

export default function ProjectSupport() {
  const pageName = useWorkspacePageName('chats');
  const { user } = useAuth();
  const [search, setSearch] = useSearchParams();
  const [threads, setThreads] = useState([]),
    [query, setQuery] = useState("");
  const [unreadOnly, setUnreadOnly] = useState(false);
  const selected = search.get("quote") || "";
  const [refresh, setRefresh] = useState(0);
  const [detail, setDetail] = useState(null),
    [loading, setLoading] = useState(true),
    [error, setError] = useState(""),
    [threadError, setThreadError] = useState("");
  const [draft, setDraft] = useState({ id: "", text: "" }),
    [sending, setSending] = useState(false),
    [sendError, setSendError] = useState(""),
    [olderBusy, setOlderBusy] = useState(false);
  const requestId = useRef(""),
    firstList = useRef(true);
  const conversationHeading = useRef(null);
  const inboxList = useRef(null);
  const focusRequest = useRef(null);
  const text = draft.id === selected ? draft.text : "";
  const current = detail?.id === selected ? detail.data : null;
  useEffect(() => {
    const request = focusRequest.current;
    if (!request || request.to !== selected) return;
    focusRequest.current = null;
    const target = selected ? conversationHeading.current : Array.from(inboxList.current?.querySelectorAll('button') || []).find(row => row.dataset.threadId === request.from);
    target?.focus();
  }, [selected]);
  useEffect(() => {
    let active = true,
      fetching = false;
    const load = async () => {
      if (fetching) return;
      fetching = true;
      try {
        const data = await workspaceRequest("get", "/api/project-support");
        if (active) {
          setThreads(data);
          if (firstList.current) {
            // Opening a thread marks its messages as read. The guided inbox
            // waits for an explicit choice and still honors direct links.
            if (!IS_COMMERCIAL_DEPLOYMENT && window.innerWidth > 700 && data[0]?._id)
              setSearch(current => current.get("quote") ? current : { quote: data[0]._id }, { replace: true });
            firstList.current = false;
          }
          setError("");
        }
      } catch (e) {
        if (active) setError(recordError(e));
      } finally {
        fetching = false;
        if (active) setLoading(false);
      }
    };
    load();
    const poll = () => {
      if (document.visibilityState === "visible") load();
    };
    const timer = setInterval(poll, 10000);
    document.addEventListener("visibilitychange", poll);
    return () => {
      active = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", poll);
    };
  }, [refresh, setSearch]);
  useEffect(() => {
    if (!selected) return;
    let active = true,
      fetching = false;
    const load = async () => {
      if (fetching) return;
      fetching = true;
      try {
        const data = await workspaceRequest(
          "get",
          "/api/project-support/" + selected + "/messages",
        );
        if (active) {
          setDetail((old) => {
            const previous = old?.id === selected ? old.data.messages : [];
            const ids = new Set(data.messages.map((message) => message._id));
            return {
              id: selected,
              data: {
                ...data,
                nextCursor:
                  previous.length > data.messages.length
                    ? old.data.nextCursor
                    : data.nextCursor,
                messages: [
                  ...previous.filter(
                    (message) =>
                      !ids.has(message._id) &&
                      data.messages[0] &&
                      message.createdAt < data.messages[0].createdAt,
                  ),
                  ...data.messages,
                ],
              },
            };
          });
          setThreadError("");
          window.dispatchEvent(new Event("studio-support-read"));
          setThreads((old) =>
            old.map((thread) =>
              thread._id === selected
                ? {
                    ...thread,
                    clientUnread: data.clientUnread ?? thread.clientUnread,
                  }
                : thread,
            ),
          );
        }
      } catch (e) {
        if (active) setThreadError(recordError(e));
      } finally {
        fetching = false;
      }
    };
    load();
    const poll = () => {
      if (document.visibilityState === "visible") load();
    };
    const timer = setInterval(poll, 10000);
    document.addEventListener("visibilitychange", poll);
    return () => {
      active = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", poll);
    };
  }, [selected, refresh]);
  const choose = (id) => {
    if (IS_COMMERCIAL_DEPLOYMENT) {
      if (id === selected) {
        conversationHeading.current?.focus();
        return;
      }
      focusRequest.current = { from: selected, to: id };
    }
    setSearch(id ? { quote: id } : {}, { replace: true });
    if (draft.id !== id) {
      setDraft({ id, text: "" });
      setSendError("");
      requestId.current = "";
    }
    setThreadError("");
  };
  const applySearch = (value) => {
    setQuery(value);
    if (selected) {
      setSearch((previous) => {
        const next = new URLSearchParams(previous);
        next.delete("quote");
        return next;
      }, { replace: true });
    }
  };
  const usesTopbarSearch = useWorkspaceModuleSearch({
    label: "Search client conversations",
    query,
    onChange: applySearch,
  });
  const send = async (event) => {
    event.preventDefault();
    if (sending || !text.trim() || !selected) return;
    const id = selected;
    if (requestId.current?.thread !== id || requestId.current?.text !== text.trim())
      requestId.current = { thread: id, text: text.trim(), value: messageRequestId() };
    setSending(true);
    setSendError("");
    try {
      const message = await workspaceRequest(
        "post",
        "/api/project-support/" + id + "/messages",
        { text: text.trim(), requestId: requestId.current.value },
      );
      setDetail((old) =>
        old?.id !== id
          ? old
          : {
              ...old,
              data: {
                ...old.data,
                messages: old.data.messages.some((m) => m._id === message._id)
                  ? old.data.messages
                  : [...old.data.messages, message],
              },
            },
      );
      setDraft(previous => previous.id === id ? { id, text: "" } : previous);
      requestId.current = "";
      setThreads((old) =>
        old.map((thread) =>
          thread._id === id ? { ...thread, latestMessage: message } : thread,
        ),
      );
    } catch (e) {
      setSendError(recordError(e));
    } finally {
      setSending(false);
    }
  };
  const older = async () => {
    if (!current?.nextCursor || olderBusy) return;
    const id = selected;
    setOlderBusy(true);
    try {
      const data = await workspaceRequest(
        "get",
        "/api/project-support/" + id + "/messages?before=" + current.nextCursor,
      );
      setDetail((old) =>
        old?.id !== id
          ? old
          : {
              ...old,
              data: {
                ...old.data,
                messages: [
                  ...data.messages.filter(
                    (message) =>
                      !old.data.messages.some((m) => m._id === message._id),
                  ),
                  ...old.data.messages,
                ],
                nextCursor: data.nextCursor,
              },
            },
      );
      setThreads((old) =>
        old.map((thread) =>
          thread._id === id
            ? {
                ...thread,
                clientUnread: data.clientUnread ?? thread.clientUnread,
              }
            : thread,
        ),
      );
      window.dispatchEvent(new Event("studio-support-read"));
    } catch (e) {
      setSendError(recordError(e));
    } finally {
      setOlderBusy(false);
    }
  };
  const unreadThreads = threads.filter(thread => thread.clientUnread > 0);
  const filtered = (unreadOnly ? unreadThreads : threads).filter(thread =>
    [thread.clientName, thread.title, thread.documentNumber]
      .filter(Boolean).join(" ").toLowerCase().includes(query.trim().toLowerCase()),
  );
  const canSuggestThread = IS_COMMERCIAL_DEPLOYMENT && !loading && !error && !sending &&
    (!selected || (!text && !threadError && current?.messages.at(-1)?.author === "studio"));
  const nextUnread = canSuggestThread && filtered.find(thread => thread._id && thread._id !== selected && thread.clientUnread > 0);
  const clientMessage = canSuggestThread && !selected && !nextUnread && filtered.find(thread => thread._id && thread.latestMessage?.author === "client");
  const nextThread = nextUnread || clientMessage;
  let description = "Project questions and replies, connected to each client’s shared project link.";
  if (nextUnread) {
    const count = Number(nextUnread.clientUnread);
    description = `${count} unread ${count === 1 ? "message" : "messages"} from ${nextUnread.clientName || "a client"} about ${nextUnread.title || "their project"}.`;
  } else if (clientMessage) {
    description = `${clientMessage.clientName || "The client"} wrote the last message in ${clientMessage.title || "this project conversation"}.`;
  }
  return (
    <div className="project-support">
      <WorkspaceHeader title={pageName} description={description}>
        {nextThread && <button type="button" className="studio-button primary" onClick={() => choose(nextThread._id)}><MessageSquare size={15} />{nextUnread ? "Read unread messages" : "Review message"}</button>}
        <button type="button" className="studio-button" onClick={() => setRefresh(value => value + 1)} disabled={loading || sending}><RefreshCw size={15} />Refresh</button>
      </WorkspaceHeader>
      <WorkspaceError error={error} retry={() => setRefresh(value => value + 1)} />
      {IS_COMMERCIAL_DEPLOYMENT && (
        <div className="support-mail-filters" role="group" aria-label="Filter conversations">
          <button type="button" aria-pressed={!unreadOnly} onClick={() => setUnreadOnly(false)}>All</button>
          <button type="button" aria-pressed={unreadOnly} onClick={() => setUnreadOnly(true)}>
            Unread <span>{unreadThreads.length}</span>
          </button>
        </div>
      )}
      {usesTopbarSearch && <WorkspaceSearchSummary query={query} onClear={() => applySearch("")} />}
      <div className={"support-workspace" + (selected ? " has-thread" : "") + (!loading && !filtered.length && !selected ? " is-empty" : "")}>
        <aside className="support-inbox" aria-label="Inbox">
          {!usesTopbarSearch && <label className="studio-search">
            <Search size={15} />
            <input
              aria-label="Search client conversations"
              placeholder="Search conversations"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>}
          <div className="support-thread-list" ref={inboxList}>
            {loading ? (
              <p className="support-empty" role="status">
                Loading conversations…
              </p>
            ) : filtered.length ? (
              filtered.map((thread) => (
                <button
                  key={thread._id}
                  data-thread-id={thread._id}
                  className={thread._id === selected ? "selected" : ""}
                  disabled={sending}
                  onClick={() => choose(thread._id)}
                  aria-pressed={thread._id === selected}
                >
                  <span className="support-avatar">
                    {thread.clientName
                      ?.split(" ")
                      .map((word) => word[0])
                      .slice(0, 2)
                      .join("")}
                  </span>
                  <span>
                    <strong>{thread.clientName}</strong>
                    {IS_COMMERCIAL_DEPLOYMENT && thread.title && (
                      <span className="support-thread-subject">{thread.title}</span>
                    )}
                    <small>
                      {thread.latestMessage?.text ||
                        (!IS_COMMERCIAL_DEPLOYMENT && thread.title) ||
                        "No messages yet"}
                    </small>
                  </span>
                  {thread.clientUnread > 0 && <b>{thread.clientUnread}</b>}
                </button>
              ))
            ) : (
              <div className="support-empty">
                <MessageSquare size={28} />
                <h2>{query.trim() ? "No matching conversations" : unreadOnly ? "You’re all caught up" : "No conversations yet"}</h2>
                <p>
                  {query.trim() ? "Try another client name or clear your search." : unreadOnly ? "New client replies will appear here." : "Accepted quotes appear here. Clients can message you from the same project link."}
                </p>
              </div>
            )}
          </div>
        </aside>
        <section
          className="support-conversation"
          aria-label="Client conversation"
        >
          {selected ? (
            <>
              <header>
                <button
                  className="support-back studio-icon-button"
                  aria-label="Back to conversations"
                  disabled={sending}
                  onClick={() => choose("")}
                >
                  <ArrowLeft size={18} />
                </button>
                <div>
                  <h2 ref={conversationHeading} tabIndex={-1}>
                    {current?.quote.clientName || threads.find(thread => thread._id === selected)?.clientName || "Client conversation"}
                  </h2>
                  <p>{current?.quote.title}</p>
                </div>
                <div className="support-context-links">
                  {hasModuleAccess(user, 'invoices') && current?.quote.invoiceId && (
                    <Link to={"/admin/invoices/" + current.quote.invoiceId}>
                      Invoice <ArrowUpRight size={13} />
                    </Link>
                  )}
                  {hasFullModuleAccess(user) && current?.clientUrl && (
                    <a
                      href={current.clientUrl}
                      target="_blank"
                      rel="noreferrer"
                    >
                      Client page <ArrowUpRight size={13} />
                    </a>
                  )}
                </div>
              </header>
              {threadError && (
                <p className="studio-error" role="alert">
                  {threadError}
                </p>
              )}
              <div className="support-message-list" aria-live="polite">
                {current?.nextCursor && (
                  <button
                    className="support-earlier"
                    disabled={olderBusy}
                    onClick={older}
                  >
                    {olderBusy ? "Loading…" : "Load earlier messages"}
                  </button>
                )}
                {current ? (
                  current.messages.length ? (
                    current.messages.map((message) => (
                      <article key={message._id} className={message.author}>
                        <strong>
                          {message.author === "studio"
                            ? "Studio team"
                            : current.quote.clientName}
                        </strong>
                        <p>{message.text}</p>
                        <time>
                          {new Date(message.createdAt).toLocaleString("en-IN", {
                            day: "numeric",
                            month: "short",
                            hour: "numeric",
                            minute: "2-digit",
                            timeZone: "Asia/Kolkata",
                          })}
                        </time>
                      </article>
                    ))
                  ) : (
                    <div className="support-empty">
                      <MessageSquare size={28} />
                      <h3>Start the conversation</h3>
                      <p>
                        Your reply will be visible on the client’s project page.
                      </p>
                    </div>
                  )
                ) : (
                  !threadError && (
                    <p className="support-empty" role="status">
                      Loading messages…
                    </p>
                  )
                )}
              </div>
              <form className="support-composer" onSubmit={send} aria-busy={sending}>
                <label htmlFor="studio-support-reply">{IS_COMMERCIAL_DEPLOYMENT && current?.quote.clientName ? "Reply to " + current.quote.clientName : "Reply to client"}</label>
                <textarea
                  id="studio-support-reply"
                  disabled={sending || !current}
                  rows={3}
                  maxLength={2000}
                  value={text}
                  onChange={(event) => {
                    setDraft({ id: selected, text: event.target.value });
                    requestId.current = "";
                  }}
                  placeholder="Write a helpful reply…"
                />
                {sendError && (
                  <p className="studio-error" role="alert">
                    {sendError}
                  </p>
                )}
                <div>
                  <small>
                    Visible to the client on their project link · {text.length}
                    /2,000
                  </small>
                  <button
                    className="studio-button primary"
                    disabled={sending || !current || !text.trim()}
                  >
                    {sending ? "Sending…" : "Send reply"}
                    <Send size={15} />
                  </button>
                </div>
              </form>
            </>
          ) : (
            <div className="support-empty">
              <MessageSquare size={34} />
              <h2>{IS_COMMERCIAL_DEPLOYMENT ? "Pick a conversation" : "One conversation per project"}</h2>
              <p>Select a client to read their messages and reply.</p>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
