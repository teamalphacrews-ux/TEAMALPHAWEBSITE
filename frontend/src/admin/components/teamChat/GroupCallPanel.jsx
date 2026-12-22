import { useEffect, useRef, useState } from 'react';
import { Phone, UsersRound, Video } from 'lucide-react';
import StudioButton from '../common/StudioButton';
import { OperationsModal } from '../operations/OperationsUI';
import { CallActions, CallSetup, CallStatus, Participant } from './CallMedia';
import { groupCall, isLargeCall } from './groupCall';
import { chatRequest } from './chatData';
import { prepareAudioMeter } from './audioLevels';

export function GroupButton({ call, onClick }) {
  const full = call.count >= call.limit;
  const label = full ? 'Group call full' : 'Join group call';
  const Icon = call?.kind === 'video' ? Video : Phone;
  return <button type="button" aria-label={label} aria-haspopup="dialog" title={label} onClick={() => onClick(call.kind)}
    className="tc-group-join">
    <Icon size={18} aria-hidden="true" />{full ? 'Full' : 'Join'}
  </button>;
}

export function GroupDialog({ initialKind = 'voice', room, me, limit, refresh, close }) {
  const [selected, setKind] = useState(initialKind);
  const [call, setState] = useState({ muted: false, cameraOff: false });
  const { local, peers = [], status, ended, connectedBefore, muted, cameraOff } = call;
  const [expanded, setExpanded] = useState(null);
  const focus = expanded === 'local' || peers.some(peer => peer.key === expanded) ? expanded : null;
  const update = changes => setState(old => ({ ...old, ...changes }));
  const session = useRef(null);
  // The room may become live while this dialog is open. Follow it until
  // confirmation, then keep the media choice fixed for this session.
  const invitation = room.groupCall;
  const capacity = invitation?.limit ?? limit;
  const count = peers.length + 1;
  const kind = status ? selected : invitation?.kind || selected;
  const video = kind === 'video';
  const supported = Boolean(navigator.mediaDevices?.getUserMedia && window.RTCPeerConnection);
  const full = invitation && invitation.count >= capacity;
  const unavailable = !supported ? 'Use a browser that supports calls on a secure connection.' :
    full ? `All ${capacity} places are taken. You can join when someone leaves.` : '';

  useEffect(() => {
    const leave = () => session.current?.end('You left the call.');
    window.addEventListener('pagehide', leave);
    return () => {
      window.removeEventListener('pagehide', leave);
      session.current?.end();
    };
  }, []);

  function start() {
    if (session.current) return;
    prepareAudioMeter();
    setKind(kind);
    session.current = groupCall({
      room: room.key, kind, invitation, audioOnly: video && cameraOff, startMuted: muted, request: chatRequest,
      update: changes => {
        update(changes);
        if (changes.ended) refresh();
      },
    });
    session.current.start();
  }

  function leave() {
    session.current?.end();
    close();
  }

  const title = status || invitation ? (video ? 'Group video call' : 'Group voice call') : 'Group call';
  const message = ended || (!status && unavailable);
  const footer = message ? <StudioButton onClick={leave}>Close</StudioButton> : status ?
    <CallActions group call={call} session={session} video={video} update={update} leave={leave} /> : <>
      <StudioButton variant="ghost" onClick={leave}>Cancel</StudioButton>
      <StudioButton key={invitation?.id || 'start'} variant="primary" icon={video && !cameraOff ? Video : Phone} onClick={start}>
        {invitation ? 'Join call' : 'Start call'}
      </StudioButton>
    </>;
  return <OperationsModal title={title} description={room.title} onClose={leave} footer={footer}
    className={'tc-call tc-group' + (local ? ' tc-call-active tc-group-active' : '') + (isLargeCall(count) ? ' tc-group-large' : '')}>
    {message ? <p role="status">{message}</p> : status ? <>
      {local && <ul className="tc-participants" aria-label="Call participants" data-count={count} data-focused={Boolean(focus)} tabIndex={isLargeCall(count) ? 0 : undefined}>
        <Participant person={{ ...me, stream: local, muted, cameraOff: !video || cameraOff }} local rear={call.rear}
          expanded={focus === 'local'} expand={video ? () => setExpanded(focus ? null : 'local') : undefined} />
        {peers.map(peer => <Participant key={peer.key} person={peer} quiet={call.quiet}
          expanded={focus === peer.key} expand={video ? () => setExpanded(focus ? null : peer.key) : undefined} />)}
      </ul>}
      <CallStatus cameraError={call.cameraError} status={status} connectedBefore={connectedBefore} count={local && count} capacity={capacity}
        rejoin={local && peers.some(p => p.status === 'Disconnected') ? () => session.current.rejoin() : undefined} />
    </> : <>
      {!invitation && <div role="group" aria-label="Call type" className="tc-call-type">
        <button type="button" aria-pressed={!video} onClick={() => setKind('voice')}><Phone size={18} aria-hidden="true" />Voice</button>
        <button type="button" aria-pressed={video} onClick={() => setKind('video')}><Video size={19} aria-hidden="true" />Video</button>
      </div>}
      {capacity && <div className="tc-call-audience">
        <UsersRound size={18} aria-hidden="true" />
        {invitation ? `${invitation.count} of ${capacity} people in the call` : `Up to ${capacity} people, including you`}
      </div>}
      <CallSetup video={video} muted={muted} cameraOff={cameraOff}
        toggleAudio={() => update({ muted: !muted })} toggleVideo={() => update({ cameraOff: !cameraOff })} />
      <p>Allow {video && !cameraOff ? 'camera and microphone' : 'microphone'} access and keep this chat open. Anyone in this chat can join.</p>
      <p>A direct connection may share your IP address with participants.</p>
    </>}
  </OperationsModal>;
}
