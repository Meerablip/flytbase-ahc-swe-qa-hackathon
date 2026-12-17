import { useEffect, useRef, useState } from 'react';
import { BOARD_EVENTS, cameraPath } from '@cockpit/protocol';
import type { Participant } from '@cockpit/protocol';
import { config } from '../../config';
import { bug } from '../bugs';
import { publishCamera, type CameraPublisher } from '../whip';
import { nameOf } from './Feed';
import { VideoView } from './VideoView';

export interface MyCamera {
  state: 'off' | 'starting' | 'on';
  stream: MediaStream | null;
  problem: string;
  toggle: () => void;
}

/** This device's camera, shared live. It survives switching tabs; it stops with the page. */
export function useMyCamera(participantId: string, token: string, connected: boolean, emit: (event: string, body: unknown) => void): MyCamera {
  const [state, setState] = useState<MyCamera['state']>('off');
  const [problem, setProblem] = useState('');
  const publisher = useRef<CameraPublisher | null>(null);

  const stop = () => {
    publisher.current?.stop();
    publisher.current = null;
    setState('off');
  };

  const toggle = () => {
    if (state === 'starting') return;
    if (state === 'on') {
      // The camera-stays-on bug: the screen says stopped, the stream carries on.
      if (bug('camera-stays-on')) return setState('off');
      stop();
      emit(BOARD_EVENTS.CAMERA, false);
      return;
    }
    setState('starting');
    setProblem('');
    publishCamera(`${config.whepUrl}/${cameraPath(participantId)}/whip`, token, () => {
      stop();
      emit(BOARD_EVENTS.CAMERA, false);
      setProblem('Your live video dropped. Start it again.');
    }).then(
      (p) => {
        publisher.current = p;
        setState('on');
        emit(BOARD_EVENTS.CAMERA, true);
      },
      (e: Error) => {
        setState('off');
        setProblem(e.name === 'NotAllowedError' ? 'Camera permission was refused' : e.message);
      },
    );
  };

  // The server forgets a camera when the connection drops, so say it again.
  useEffect(() => {
    if (connected && publisher.current) emit(BOARD_EVENTS.CAMERA, true);
  }, [connected]);

  useEffect(() => () => publisher.current?.stop(), []);

  return { state, stream: publisher.current?.stream ?? null, problem, toggle };
}

function Preview({ stream }: { stream: MediaStream }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.srcObject = stream;
  }, [stream]);
  return <video ref={ref} autoPlay muted playsInline className="preview" aria-label="Your camera" />;
}

interface Props {
  camera: MyCamera;
  cameras: string[];
  participants: Participant[];
  meId: string;
  token: string;
  online: boolean;
}

export function Cameras({ camera, cameras, participants, meId, token, online }: Props) {
  const others = cameras.filter((id) => id !== meId);
  return (
    <section className="panel cameras">
      <button
        type="button"
        className={camera.state === 'on' ? 'btn-danger' : 'btn-secondary'}
        onClick={camera.toggle}
        disabled={camera.state === 'starting' || (!online && camera.state === 'off')}
        data-testid="go-live"
      >
        {camera.state === 'on' ? 'Stop my live video' : camera.state === 'starting' ? 'Starting camera…' : 'Share live video from my camera'}
      </button>
      {camera.problem && <p className="error">{camera.problem}</p>}
      {camera.state === 'on' && camera.stream && <Preview stream={camera.stream} />}
      {others.map((id) => (
        <div key={id} data-testid="camera-feed" data-participant={id}>
          <strong>Live from {nameOf(participants, id)}</strong>
          <VideoView url={`${config.whepUrl}/${cameraPath(id)}/whep`} token={token} online={online} />
        </div>
      ))}
    </section>
  );
}
