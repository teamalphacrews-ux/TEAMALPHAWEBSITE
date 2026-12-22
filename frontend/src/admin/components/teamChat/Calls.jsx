import { useEffect, useRef, useState } from 'react';
import { Mic, Phone, Video } from 'lucide-react';
import { OperationsModal } from '../operations/OperationsUI';
import StudioButton from '../common/StudioButton';
import { chatRequest } from './chatData';
import { directCall } from './directCall';
import { CallActions, CallStatus, Participant } from './CallMedia';
import { GroupButton, GroupDialog } from './GroupCallPanel';
import { prepareAudioMeter } from './audioLevels';
import './calls.css';

function CallDialog({ details, me, onStart, onClose }) {
  const { kind, room, invitation, name, id } = details;
  const video = kind === 'video';
  const allowed = Boolean(navigator.mediaDevices?.getUserMedia && window.RTCPeerConnection);
  const [{ local, remote, status, ended, connectedBefore, remoteMuted, remoteCameraOff }, setCall] = useState({});
  const [muted, setMuted] = useState(false);
  const [cameraOff, setCameraOff] = useState(false);
  const session = useRef(null);
  useEffect(() => {
    const leave = () => session.current?.end('Call ended');
    window.addEventListener('pagehide', leave);
    return () => {
      window.removeEventListener('pagehide', leave);
      session.current?.end();
    };
  }, []);

  const close = () => {
    if (session.current) session.current.end();
    else if (invitation) chatRequest('post', '/calls', { data: { action: 'end', id: invitation.id } }).catch(() => {});
    onClose();
  };
  const start = () => {
    if (session.current) return;
    prepareAudioMeter();
    onStart();
    session.current = directCall({
      invitation, room, kind, request: chatRequest, update: values => setCall(old => ({ ...old, ...values })),
    });
    session.current.start();
  };
  const toggleAudio = () => {
    session.current.setMuted(!muted);
    setMuted(!muted);
  };
  const toggleVideo = () => {
    session.current.setCameraOff(!cameraOff);
    setCameraOff(!cameraOff);
  };
  const type = video ? 'Video call' : 'Voice call';
  const message = ended || (!allowed && 'Use a browser that supports calls on a secure connection.');
  const footer = message ? <StudioButton onClick={close}>Close</StudioButton> : status ?
    <CallActions local={local} muted={muted} cameraOff={cameraOff} toggleAudio={toggleAudio} toggleVideo={toggleVideo} leave={close} /> : <>
      <StudioButton variant="ghost" onClick={close}>{invitation ? 'Decline' : 'Cancel'}</StudioButton>
      <StudioButton icon={video ? Video : Phone} variant="primary" onClick={start}>{invitation ? 'Answer call' : 'Start call'}</StudioButton>
    </>;

  return <OperationsModal title={type + (invitation && !status ? ' from ' : ' with ') + name} onClose={close}
    className={'tc-call' + (local && video ? ' tc-direct-video' : '')} footer={footer}>
    {message ? <p role="status">{message}</p> : status ? <>
      {local && <ul className="tc-call-stage tc-call-levels" aria-label="Call participants">
        <Participant person={{ ...me, stream: local, muted, cameraOff: !video || cameraOff }} local />
        <Participant person={{ name, id, stream: remote, muted: remoteMuted, cameraOff: !video || remoteCameraOff }} />
      </ul>}
      <CallStatus status={status} connectedBefore={connectedBefore} />
    </> : <>
      <div className="tc-call-audience">
        {video ? <Video size={18} aria-hidden="true" /> : <Mic size={18} aria-hidden="true" />}
        {video ? 'Camera and microphone' : 'Microphone only'}
      </div>
      <p>Keep this chat open during the call. If you can’t connect, share a meeting link.</p>
      <p>A direct connection may share your IP address with {name}.</p>
    </>}
  </OperationsModal>;
}

export function CallControls({ view, writable, refresh }) {
  const [active, setActive] = useState(null);
  const [dismissed, setDismissed] = useState(null);
  const { call, room } = view;
  if (!writable) return null;
  const incoming = call?.incoming && call.phase === 'ringing' && call.id !== dismissed ?
    { invitation: call, name: call.peer.name, id: call.peer.id, kind: call.kind } : null;
  const details = active || incoming;
  const me = details && (view.members.find(person => person.id === view.me) || { name: 'You', id: view.me });
  const begin = kind => setActive({ kind, name: room.title, id: room.key.slice(3), room: room.key });
  return <>
    {room?.kind === 'dm' && <span id="tc-call-buttons">
      <button type="button" title="Voice call" aria-label="Voice call" aria-haspopup="dialog" className="tc-icon" onClick={() => begin('voice')}><Phone size={18} /></button>
      <button type="button" title="Video call" aria-label="Video call" aria-haspopup="dialog" className="tc-icon" onClick={() => begin('video')}><Video size={19} /></button>
    </span>}
    {room && room.kind !== 'dm' && <GroupButton call={room.groupCall}
      onClick={() => setActive({ group: true })} />}
    {active?.group ? <GroupDialog room={room} limit={view.groupCallLimit} me={me} refresh={refresh}
      close={() => { setActive(null); refresh(); }} /> : details && <CallDialog key={details.invitation?.id || 'dial'} details={details} me={me} onStart={() => setActive(details)}
      onClose={() => { setDismissed(details.invitation?.id); setActive(null); refresh(); }} />}
  </>;
}
