import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Maximize2, Minimize2, SwitchCamera, VolumeX, Mic, MicOff, PhoneOff, RotateCw, UsersRound, Video, VideoOff, Volume2 } from 'lucide-react';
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

export function CallStatus({ status, connectedBefore, count, capacity, rejoin, cameraError }) {
  return <div className="tc-call-tools">
    <span className="tc-call-state" role="status" data-connected={status === 'Connected'}>{status}</span>
    {connectedBefore && <Duration />}
    {count && <span className="tc-call-count" title="Call participants">
      <UsersRound size={16} aria-label="Participants" role="img" />
      {capacity ? `${count} / ${capacity}` : count}
    </span>}
    {cameraError && <span className="tc-camera-error" role="alert">{cameraError}</span>}
    {rejoin && <StudioButton icon={RotateCw} onClick={rejoin}>Reconnect call</StudioButton>}
  </div>;
}

function DeviceSwitch({ name, on, toggle, icon }) {
  const Icon = icon;
  return <button type="button" role="switch" aria-label={name} aria-checked={on} onClick={toggle}>
    <Icon size={19} aria-hidden="true" />{name}
    <span>{on ? 'On' : 'Off'}</span>
  </button>;
}

export function CallSetup({ video, muted, cameraOff, toggleAudio, toggleVideo }) {
  return <div className="tc-call-setup" role="group" aria-label="Join settings">
    <DeviceSwitch name="Microphone" on={!muted} toggle={toggleAudio} icon={muted ? MicOff : Mic} />
    {video && window.RTCPeerConnection?.prototype?.addTransceiver && <DeviceSwitch name="Camera" on={!cameraOff} toggle={toggleVideo} icon={cameraOff ? VideoOff : Video} />}
  </div>;
}

function Action({ icon, label, children, active, ...props }) {
  const Icon = icon;
  return <button type="button" aria-label={label} title={label} data-off={active} {...props}>
    <span><Icon aria-hidden="true" size={21} /></span>{children}
  </button>;
}

export function CallActions({ call, session, video, update, leave, group }) {
  const { local, muted, cameraOff, canFlip, cameraBusy, quiet } = call;
  return <div className="tc-call-actions" role="group" aria-label="Call controls">
    {local && <>
      <Action label={muted ? 'Unmute' : 'Mute'} icon={muted ? MicOff : Mic} active={muted}
        onClick={() => { session.current.setMuted(!muted); update({ muted: !muted }); }}>
        {muted ? 'Unmute' : 'Mute'}
      </Action>
      {video && call.canEnable && <Action label={cameraOff ? 'Camera on' : 'Camera off'} active={cameraOff}
        icon={cameraOff ? VideoOff : Video} disabled={cameraBusy && cameraOff}
        onClick={() => session.current.setCameraOff(!cameraOff)}>Camera</Action>}
      {video && canFlip && <Action label="Flip camera" icon={SwitchCamera} disabled={cameraBusy || cameraOff}
        onClick={() => session.current.flipCamera()}>Flip</Action>}
      <Action label={quiet ? 'Restore incoming sound' : 'Mute incoming sound'} icon={quiet ? VolumeX : Volume2}
        active={quiet} onClick={() => update({ quiet: !quiet })}>Sound</Action>
    </>}
    <Action className="tc-hang-up" label={group ? 'Leave call' : 'End call'} icon={PhoneOff}
      onClick={leave}>{group ? 'Leave' : 'End'}</Action>
  </div>;
}

// Audio and video may arrive in either order on the same MediaStream.
function useTrack(stream, kind) {
  const subscribe = useCallback(notify => {
    if (!stream) return () => {};
    const controller = new AbortController();
    const options = { signal: controller.signal };
    const watch = ({ track }) => {
      if (track.kind === kind) track.addEventListener('ended', notify, options);
      notify();
    };
    stream.getTracks().filter(t => t.kind === kind).forEach(track => track.addEventListener('ended', notify, options));
    stream.addEventListener('addtrack', watch, options);
    stream.addEventListener('removetrack', notify, options);
    return () => controller.abort();
  }, [stream, kind]);
  return useSyncExternalStore(subscribe, () => stream?.getTracks().find(track => track.kind === kind && track.readyState !== 'ended'));
}

// A negotiated video track can be silent for the whole call. A combined
// player may wait for the first frame before playing *any* incoming audio.
function Feed({ track, local, quiet, rear }) {
  const audio = track.kind === 'audio';
  const ref = useRef(null);
  const [blocked, setBlocked] = useState(null);
  const [wide, setWide] = useState(false);
  useEffect(() => {
    const node = ref.current;
    let disposed = false;
    const play = () => {
      if (node.paused) node.play().catch(() => {
        if (!disposed && node.paused) setBlocked(track);
      });
    };
    const resume = () => { if (!document.hidden) play(); };
    node.srcObject = new MediaStream([track]);
    play();
    node.addEventListener('volumechange', play);
    document.addEventListener('visibilitychange', resume);
    return () => {
      disposed = true;
      node.removeEventListener('volumechange', play);
      document.removeEventListener('visibilitychange', resume);
      node.srcObject = null;
    };
  }, [track]);
  return <>
    {audio ? <audio ref={ref} autoPlay muted={!!quiet} aria-hidden="true" className="tc-remote-audio"
      onPlaying={() => setBlocked(null)} /> :
      <video ref={ref} playsInline autoPlay muted aria-hidden="true" data-rear={rear} data-wide={wide}
        onResize={({ currentTarget }) => setWide(currentTarget.videoWidth > currentTarget.videoHeight)}
        onPlaying={() => setBlocked(null)} className={local ? 'tc-self-video' : 'tc-remote-video'} />}
    {blocked === track && <StudioButton iconOnly className="tc-call-play" icon={audio ? Volume2 : Video}
      label={audio ? 'Play call audio' : 'Play video'} onClick={() => ref.current.play().catch(() => {})} />}
  </>;
}

export function Participant({ person, local = false, quiet, rear, expand, expanded, preview }) {
  const { name, id, muted, cameraOff, stream, status } = person;
  const video = useTrack(stream, 'video');
  const audio = useTrack(local ? null : stream, 'audio');
  const showVideo = !!video && !cameraOff;
  const connecting = status && status !== 'Connected';
  return <li className="tc-participant" data-video={showVideo} data-local={local} data-expanded={expanded} data-preview={preview}>
    <div className="tc-participant-media">
      {/* Keep remote playback attached when the other person turns off video. */}
      {audio && <Feed track={audio} quiet={quiet} />}
      {showVideo && <Feed track={video} local={local} rear={rear} />}
      {!showVideo && <Avatar name={name} id={id} />}
    </div>
    {expand && (expanded || showVideo || preview) && <button type="button" className="tc-expand-video"
      aria-label={preview ? 'Swap views' : expanded ? 'Show all participants' : 'Expand ' + (local ? 'your video' : name)}
      onClick={expand}>
      {expanded ? <Minimize2 aria-hidden="true" size={17} /> : <Maximize2 aria-hidden="true" size={17} />}
    </button>}
    <div className="tc-participant-label">
      <strong className="tc-crop" title={name}>{local ? 'You' : name}</strong>
    </div>
    {muted ? <MicOff size={16} className="tc-call-muted" aria-label="Muted" role="img" /> :
      stream && !connecting && <VoiceMeter stream={stream} label={local ? 'Your voice level' : name + ' voice level'} />}
    {connecting && <span className="tc-participant-state" title={status}>{status}</span>}
  </li>;
}
