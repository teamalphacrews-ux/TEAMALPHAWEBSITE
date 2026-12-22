import { useEffect, useRef, useState } from 'react';
import { Camera, Download, FileText, ImagePlus, Mic, Music2, Pause, Play, Square, Video } from 'lucide-react';
import { OperationsModal } from '../operations/OperationsUI';
import StudioButton from '../common/StudioButton';
import { chatRequest, failureText } from './chatData';
import { accepted, baseMime, elapsed, fileProblem, formatSize, recordVoice } from './mediaSupport';
import { VoiceMeter } from './VoiceMeter';
import { prepareAudioMeter } from './audioLevels';
import './media.css';

const options = {
  photo: ['Photo or video', 'Choose photo or video', 'JPG, PNG, WebP, GIF or MP4', ImagePlus],
  camera: ['Camera', 'Take a photo', 'JPG, PNG, WebP or GIF', Camera],
  file: ['Attach a file', 'Choose file', 'PDF, MP3, M4A, WebM or Ogg audio', FileText],
  voice: ['Voice note'],
};

function Preview({ file }) {
  const ref = useRef(null);
  const type = baseMime(file.type);
  useEffect(() => {
    if (!ref.current) return;
    const url = URL.createObjectURL(file);
    ref.current.src = url;
    return () => URL.revokeObjectURL(url);
  }, [file]);
  if (type.startsWith('image/')) return <img ref={ref} alt="Selected attachment" />;
  if (type.startsWith('video/')) return <video ref={ref} controls playsInline preload="metadata" />;
  if (type.startsWith('audio/')) return <audio ref={ref} aria-label="Review recording" controls preload="metadata" />;
  return <FileText size={32} aria-hidden="true" />;
}

export function MediaDialog({ mode, onClose, onSend }) {
  const [file, setFile] = useState(null);
  const [caption, setCaption] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [capture, setCapture] = useState(null);
  const [phase, setPhase] = useState('idle');
  const [seconds, setSeconds] = useState(0);
  const session = useRef(null);
  const input = useRef(null);
  const choose = useRef(null);
  const voice = mode === 'voice';
  const [title, pickLabel, hint, Icon] = options[mode];

  useEffect(() => {
    // The modal's first field is a hidden file input. Focus the visible picker instead.
    if (window.matchMedia('(min-width: 769px)').matches) choose.current?.focus({ preventScroll: true });
    const stop = () => { if (document.hidden) session.current?.finish(); };
    document.addEventListener('visibilitychange', stop);
    return () => {
      document.removeEventListener('visibilitychange', stop);
      session.current?.discard();
    };
  }, []);

  function select(value) {
    const problem = fileProblem(value, mode);
    setError(problem);
    setFile(problem ? null : value);
    setPhase('idle');
  }

  function record() {
    setError('');
    setSeconds(0);
    prepareAudioMeter();
    session.current = recordVoice({
      onStream: setCapture,
      onState: setPhase, onTime: setSeconds, onFile: select,
      onError: message => { setPhase('idle'); setError(message); },
    });
  }

  function close() {
    session.current?.discard();
    onClose();
  }

  async function send() {
    if (busy || !file) return;
    setBusy(true);
    setError('');
    try {
      await onSend({ file, text: caption.trim(), voice });
      onClose();
    } catch (err) {
      setError(failureText(err));
      setBusy(false);
    }
  }

  return <OperationsModal title={title} onClose={close} busy={busy} className="tc-media-dialog" footer={<>
    <StudioButton variant="ghost" type="button" onClick={close} disabled={busy}>Cancel</StudioButton>
    <StudioButton variant="primary" type="button" onClick={send} loading={busy} loadingLabel="Sending" disabled={!file}>Send</StudioButton>
  </>}>
    <div className="tc-media-form">
      {file ? <>
        <div className="tc-media-review"><Preview file={file} />
          <span>{file.name} · {formatSize(file.size)}</span>
          <StudioButton type="button" variant="ghost" disabled={busy}
            onClick={() => { setFile(null); setError(''); setSeconds(0); }}>
            {voice ? 'Discard recording' : 'Remove file'}
          </StudioButton>
        </div>
        <label className="studio-field"><span>Caption (optional)</span>
          <textarea className="studio-input" rows={2} maxLength={4000} disabled={busy}
            value={caption} onChange={e => setCaption(e.target.value)} />
        </label>
      </> : voice ? <div className="tc-media-review">
        <span className="tc-timer" data-state={phase}>{elapsed(seconds)}</span>
        {capture && <VoiceMeter stream={capture} label="Recording level" recording paused={phase === 'paused'} />}
        <span role="status">{{ idle: 'Up to 5 minutes · Review before sending', requesting: 'Waiting for microphone access…',
          recording: 'Recording', paused: 'Paused', finishing: 'Preparing your recording…' }[phase]}</span>
        {phase === 'idle' && <StudioButton type="button" icon={Mic} onClick={record}>Record</StudioButton>}
        {['recording', 'paused'].includes(phase) && <div className="tc-record-actions">
          <StudioButton type="button" icon={phase === 'paused' ? Play : Pause} onClick={() => {
            if (phase === 'paused') prepareAudioMeter();
            session.current.toggle();
          }}>
            {phase === 'paused' ? 'Resume' : 'Pause'}
          </StudioButton>
          <StudioButton type="button" icon={Square} onClick={() => session.current.finish()}>Stop</StudioButton>
        </div>}
      </div> : <div className="tc-media-review">
        <input type="file" hidden ref={input} aria-label={pickLabel} accept={accepted[mode].join(',')}
          capture={mode === 'camera' ? 'environment' : undefined} onChange={e => {
            const chosen = e.target.files?.[0];
            e.target.value = '';
            if (chosen) select(chosen);
          }} />
        <StudioButton ref={choose} type="button" icon={Icon} onClick={() => input.current.click()}>{pickLabel}</StudioButton>
        <span>{hint} · Up to 8 MB</span>
      </div>}
      {error && <div role="alert">{error}</div>}
    </div>
  </OperationsModal>;
}

const mediaKind = {
  image: [ImagePlus, 'View image'], video: [Video, 'Load video'], file: [FileText, 'Download file'],
  audio: [Music2, 'Load audio'], voice: [Mic, 'Load voice note'],
};

export function Attachment({ item, roomKey }) {
  // Scope object URLs and in-flight requests to one conversation and one post.
  return <MediaItem key={roomKey + '/' + item.id} item={item} roomKey={roomKey} />;
}

function MediaItem({ item, roomKey }) {
  const { name, size, kind, mime } = item.attachment;
  const [Icon, label] = mediaKind[kind] || mediaKind.file;
  const [url, setUrl] = useState('');
  const [error, setError] = useState('');
  const [opened, setOpened] = useState(false);
  const [load, setLoad] = useState(0);
  const holder = useRef(null);
  const audio = kind === 'voice' || kind === 'audio';
  const image = kind === 'image';
  const id = item.id;

  useEffect(() => {
    if (load || !image || !window.IntersectionObserver || window.matchMedia('(prefers-reduced-motion: reduce)').matches && mime === 'image/gif') return;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) setLoad(1);
    });
    observer.observe(holder.current);
    return () => observer.disconnect();
  }, [image, mime, load]);

  useEffect(() => {
    if (!load) return;
    const controller = new AbortController();
    const { signal } = controller;
    let objectUrl;
    chatRequest('get', '/messages/' + id + '/file', { params: { room: roomKey }, responseType: 'blob', signal })
      .then(blob => {
        if (signal.aborted) return;
        if (!(blob instanceof Blob) || blob.size !== size || baseMime(blob.type) !== baseMime(mime)) throw Error();
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
        if (kind === 'file') {
          const link = document.createElement('a');
          link.href = objectUrl;
          link.download = name;
          link.click();
        }
      }).catch(() => {
        if (!signal.aborted) setError('Couldn’t load this attachment.');
      });
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [id, roomKey, load, mime, size, kind, name]);

  function retry() {
    setError('');
    setLoad(attempt => attempt + 1);
  }

  return <div className="tc-media-item" ref={holder}>
    {url && image && <button className="tc-picture" type="button" onClick={() => setOpened(true)}
      aria-label={'Enlarge ' + name} aria-haspopup="dialog"><img src={url} alt={name} /></button>}
    {url && kind === 'video' && <video src={url} controls playsInline preload="metadata" aria-label={name} />}
    {url && audio && <audio src={url} aria-label={kind === 'voice' ? 'Voice note' : name} controls preload="metadata" />}
    {error ? <div className="tc-media-failure" role="alert">{error}
      <button type="button" onClick={retry}>Retry</button>
    </div> : url ? <a className="tc-file" href={url} download={name} title={name} aria-label={'Download ' + name}>
      <Download size={17} aria-hidden="true" /><span>{name}</span> <small>{formatSize(size)}</small>
    </a> : <button className="tc-file" type="button" disabled={!!load} onClick={() => setLoad(1)}>
      <Icon size={17} aria-hidden="true" />
      <span>{load ? 'Loading…' : label}<small>{name} · {formatSize(size)}</small></span>
    </button>}
    {opened && <OperationsModal className="tc-media-viewer" title={name} onClose={() => setOpened(false)}
      footer={<a className="studio-button" href={url} download={name}><Download size={17} aria-hidden="true" /> Download</a>}>
      <img src={url} alt={name} onTouchStart={event => event.stopPropagation()} />
    </OperationsModal>}
  </div>;
}
