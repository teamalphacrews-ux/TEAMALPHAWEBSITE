import { useContext, useEffect, useRef, useState } from 'react';
import { useFocusActive } from '../../focus/focusSession';
import { ChatAlertContext } from './chatAlertContext';
import { Phone, Video } from 'lucide-react';
import { OperationsModal } from '../operations/OperationsUI';
import StudioButton from '../common/StudioButton';
import { chatRequest } from './chatData';
import { directCall } from './directCall';
import { CallActions, CallSetup, CallStatus, Participant } from './CallMedia';
import { GroupButton, GroupDialog } from './GroupCallPanel';
import { prepareAudioMeter } from './audioLevels';
import './calls.css';

function CallDialog({ details, me, onStart, onClose }) {
  const alerts = useContext(ChatAlertContext);
  const { kind, room, invitation, name, id } = details;
  const video = kind === 'video';
  const allowed = Boolean(navigator.mediaDevices?.getUserMedia && window.RTCPeerConnection);
  const [call, setCall] = useState({ muted: false, cameraOff: false });
  const { local, remote, status, ended, connectedBefore, remoteMuted, remoteCameraOff, muted, cameraOff } = call;
  const [swapped, setSwapped] = useState(false);
  const update = values => setCall(old => ({ ...old, ...values }));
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
    if (invitation) alerts?.dismiss(invitation.id);
    if (session.current) session.current.end();
    else if (invitation) chatRequest('post', '/calls', { data: { action: 'end', id: invitation.id } }).catch(() => {});
    onClose();
  };
  const start = () => {
    if (session.current) return;
    if (invitation) alerts?.dismiss(invitation.id);
    prepareAudioMeter();
    onStart();
    session.current = directCall({
      invitation, room, kind, request: chatRequest, startMuted: muted, audioOnly: video && cameraOff, update,
    });
    session.current.start();
  };
  const swap = () => setSwapped(value => !value);
  const type = video ? 'Video call' : 'Voice call';
  const message = ended || (!allowed && 'Use a browser that supports calls on a secure connection.');
  const footer = message ? <StudioButton onClick={close}>Close</StudioButton> : status ?
    <CallActions call={call} session={session} video={video} update={update} leave={close} /> : <>
      <StudioButton variant="ghost" onClick={close}>{invitation ? 'Decline' : 'Cancel'}</StudioButton>
      <StudioButton icon={video ? Video : Phone} variant="primary" onClick={start}>{invitation ? 'Answer call' : 'Start call'}</StudioButton>
    </>;

  return <OperationsModal title={type + (invitation && !status ? ' from ' : ' with ') + name} onClose={close}
    className={'tc-call' + (local ? ' tc-call-active' + (video ? ' tc-direct-video' : '') : '')} footer={footer}>
    {message ? <p role="status">{message}</p> : status ? <>
      {local && <ul className="tc-call-stage tc-call-levels" aria-label="Call participants">
        <Participant person={{ ...me, stream: local, muted, cameraOff: !video || cameraOff }} local rear={call.rear}
          preview={video && !swapped} expand={video && !swapped ? swap : undefined} />
        <Participant person={{ name, id, stream: remote, muted: remoteMuted, cameraOff: !video || remoteCameraOff }}
          quiet={call.quiet} preview={video && swapped} expand={video && swapped ? swap : undefined} />
      </ul>}
      <CallStatus cameraError={call.cameraError} status={status} connectedBefore={connectedBefore} />
    </> : <>
      <CallSetup video={video} muted={muted} cameraOff={cameraOff}
        toggleAudio={() => update({ muted: !muted })} toggleVideo={() => update({ cameraOff: !cameraOff })} />
      <p>Allow {video && !cameraOff ? 'camera and microphone' : 'microphone'} access and keep this chat open.</p>
      <p>A direct connection may share your IP address with {name}.</p>
    </>}
  </OperationsModal>;
}

export function CallControls({ view, writable, refresh, phone }) {
  const [active, setActive] = useState(null);
  const [dismissed, setDismissed] = useState(null);
  const focusActive = useFocusActive();
  const { call, room } = view;
  if (!writable) return null;
  const incoming = !focusActive && call?.incoming && call.phase === 'ringing' && call.id !== dismissed ?
    { invitation: call, name: call.peer.name, id: call.peer.id, kind: call.kind } : null;
  const details = active || incoming;
  const me = details && (view.members.find(person => person.id === view.me) || { name: 'You', id: view.me });
  const direct = room?.kind === 'dm';
  const begin = kind => setActive(direct ? { kind, name: room.title, id: room.key.slice(3), room: room.key } : { group: true, kind });
  const videoLabel = direct ? 'Video call' : 'Group video call';
  const voiceLabel = direct ? 'Voice call' : 'Group voice call';
  return <>
    {room && (direct || !room.groupCall) && <span id="tc-call-buttons">
      {(phone ? ['video', 'voice'] : ['voice', 'video']).map(kind => {
        const label = kind === 'video' ? videoLabel : voiceLabel;
        return <button key={kind} type="button" title={label} aria-label={label} aria-haspopup="dialog"
          className="tc-icon" onClick={() => begin(kind)}>
          {kind === 'video' ? <Video size={19} /> : <Phone size={18} />}
        </button>;
      })}
    </span>}
    {!direct && room?.groupCall && <GroupButton call={room.groupCall} onClick={begin} />}
    {active?.group ? <GroupDialog initialKind={active.kind} room={room} limit={view.groupCallLimit} me={me} refresh={refresh}
      close={() => { setActive(null); refresh(); }} /> : details && <CallDialog key={details.invitation?.id || 'dial'} details={details} me={me} onStart={() => setActive(details)}
      onClose={() => { setDismissed(details.invitation?.id); setActive(null); refresh(); }} />}
  </>;
}
