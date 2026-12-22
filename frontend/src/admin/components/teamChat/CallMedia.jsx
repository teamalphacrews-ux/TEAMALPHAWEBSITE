import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Mic, MicOff, PhoneOff, RotateCw, UsersRound, Video, VideoOff, Volume2 } from 'lucide-react';
import StudioButton from '../common/StudioButton';
import { Avatar } from './ChatDialogs';
import { VoiceMeter } from './VoiceMeter';

function Duration() {
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    const start = Date.now();
    const timer = setInterval(() => setElapsed(Math.floor((Date.now() - start) / 1000)), 1000);
    return () => clearInterval(timer);
  }, []);
  return <span className="tc-call-duration" role="timer">
    {String(Math.floor(elapsed / 60)).padStart(2, '0')}:{String(elapsed % 60).padStart(2, '0')}
  </span>;
}

export function CallStatus({ status, connectedBefore, count, capacity, rejoin }) {
  return <div className="tc-call-tools">
    <span className="tc-call-state" role="status" data-connected={status === 'Connected'}>{status}</span>
    {connectedBefore && <Duration />}
    {count && <span className="tc-call-count" title="Call participants">
      <UsersRound size={16} aria-label="Participants" role="img" />
      {capacity ? `${count} / ${capacity}` : count}
    </span>}
    {rejoin && <StudioButton icon={RotateCw} onClick={rejoin}>Reconnect call</StudioButton>}
  </div>;
}

export function CallActions({ local, muted, cameraOff, toggleAudio, toggleVideo, leave, group }) {
  return <div className="tc-call-actions" role="group" aria-label="Call controls">
    {local && <StudioButton iconOnly label={muted ? 'Unmute' : 'Mute'} icon={muted ? MicOff : Mic}
      aria-pressed={muted} onClick={toggleAudio} />}
    {local?.getVideoTracks().length > 0 && <StudioButton iconOnly label={cameraOff ? 'Camera on' : 'Camera off'}
      icon={cameraOff ? VideoOff : Video} aria-pressed={cameraOff} onClick={toggleVideo} />}
    <StudioButton icon={PhoneOff} variant="destructive" onClick={leave}>{group ? 'Leave call' : 'End call'}</StudioButton>
  </div>;
}

// Audio and video may arrive in either order on the same MediaStream.
function useVideoTrack(stream) {
  const subscribe = useCallback(notify => {
    if (!stream) return () => {};
    const controller = new AbortController();
    const options = { signal: controller.signal };
    const watch = ({ track }) => {
      if (track.kind === 'video') track.addEventListener('ended', notify, options);
      notify();
    };
    stream.getVideoTracks().forEach(track => track.addEventListener('ended', notify, options));
    stream.addEventListener('addtrack', watch, options);
    stream.addEventListener('removetrack', notify, options);
    return () => controller.abort();
  }, [stream]);
  return useSyncExternalStore(subscribe, () => stream?.getVideoTracks().some(track => track.readyState !== 'ended'));
}

function Feed({ stream, local, showVideo }) {
  const ref = useRef(null);
  const [blocked, setBlocked] = useState(null);
  useEffect(() => {
    const node = ref.current;
    let disposed = false;
    const play = () => {
      if (node.paused) node.play().catch(() => {
        if (!disposed && node.paused) setBlocked(stream);
      });
    };
    const resume = () => { if (!document.hidden) play(); };
    node.srcObject = stream;
    play();
    stream.addEventListener('addtrack', play);
    document.addEventListener('visibilitychange', resume);
    return () => {
      disposed = true;
      stream.removeEventListener('addtrack', play);
      document.removeEventListener('visibilitychange', resume);
      node.srcObject = null;
    };
  }, [stream]);
  return <>
    <video ref={ref} playsInline autoPlay muted={local} hidden={!showVideo} aria-hidden="true"
      onPlaying={() => setBlocked(null)} className={local ? 'tc-self-video' : 'tc-remote-video'} />
    {blocked === stream && <StudioButton iconOnly className="tc-call-play" icon={local ? Video : Volume2}
      label={local ? 'Play camera preview' : 'Play call audio'} onClick={() => ref.current.play().catch(() => {})} />}
  </>;
}

export function Participant({ person, local = false }) {
  const { name, id, muted, cameraOff, stream, status } = person;
  const video = useVideoTrack(stream);
  const showVideo = !!video && !cameraOff;
  const connecting = status && status !== 'Connected';
  return <li className="tc-participant" data-video={showVideo} data-local={local}>
    <div className="tc-participant-media">
      {/* Keep remote playback attached when the other person turns off video. */}
      {stream && (!local || showVideo) && <Feed stream={stream} local={local} showVideo={showVideo} />}
      {!showVideo && <Avatar name={name} id={id} />}
    </div>
    <div className="tc-participant-label">
      <strong className="tc-crop" title={name}>{local ? 'You' : name}</strong>
    </div>
    {muted ? <MicOff size={16} className="tc-call-muted" aria-label="Muted" role="img" /> :
      stream && !connecting && <VoiceMeter stream={stream} label={local ? 'Your voice level' : name + ' voice level'} />}
    {connecting && <span className="tc-participant-state" title={status}>{status}</span>}
  </li>;
}
