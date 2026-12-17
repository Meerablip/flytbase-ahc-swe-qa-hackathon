import { useEffect, useRef, useState } from 'react';
import type { Participant, PostDraft, RequestType, ViewSnapshot } from '@cockpit/protocol';
import { bug } from '../bugs';
import { blobToDataUrl, shrinkPhoto, type LocalMedia } from '../media';
import { newId } from '../session';

/** Lets the rest of the page start a message: a drone view to share, a request to make. */
export interface ComposerSeed {
  seq: number;
  requestType?: RequestType;
  view?: ViewSnapshot;
  photo?: string;
}

export interface NearbyGroup {
  label: string;
  ids: string[];
}

interface Props {
  participants: Participant[];
  meId: string;
  /** Ready-made selections, such as everyone inside the area. */
  groups: NearbyGroup[];
  pinned: { latitude: number; longitude: number } | null;
  onPin: () => void;
  onClearPin: () => void;
  seed: ComposerSeed | null;
  now: () => number;
  onSend: (draft: PostDraft, media: LocalMedia | undefined) => void;
}

const QUICK = [
  { text: 'Pull back now', urgent: true },
  { text: 'Hold position', urgent: true },
  { text: 'All clear', urgent: false },
  { text: 'Copy', urgent: false },
  { text: 'Need help', urgent: true },
];

export function Composer(props: Props) {
  const [text, setText] = useState('');
  const [urgent, setUrgent] = useState(false);
  const [requestType, setRequestType] = useState<RequestType | ''>('');
  const [toAll, setToAll] = useState(true);
  const [chosen, setChosen] = useState<string[]>([]);
  const [media, setMedia] = useState<LocalMedia | null>(null);
  const [view, setView] = useState<ViewSnapshot | null>(null);
  const [recording, setRecording] = useState(false);
  const [problem, setProblem] = useState('');
  const recorder = useRef<MediaRecorder | null>(null);
  const others = props.participants.filter((p) => p.id !== props.meId && p.status !== 'left');
  const roles = [...new Set(others.map((p) => p.role))];

  useEffect(() => {
    const seed = props.seed;
    if (!seed) return;
    setRequestType(seed.requestType ?? '');
    setView(seed.view ?? null);
    if (seed.photo) setMedia({ id: newId(), type: 'image/jpeg', dataUrl: seed.photo });
  }, [props.seed?.seq]);

  // Stop the microphone if the composer goes away mid-recording.
  useEffect(() => () => recorder.current?.stream.getTracks().forEach((t) => t.stop()), []);

  const addPhoto = async (file: File | undefined) => {
    if (!file) return;
    try {
      setMedia({ id: newId(), type: 'image/jpeg', dataUrl: await shrinkPhoto(file) });
      setView(null);
      setProblem('');
    } catch {
      setProblem('That picture could not be read');
    }
  };

  const toggleVoice = async () => {
    if (recording) return recorder.current?.stop();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const rec = new MediaRecorder(stream, { audioBitsPerSecond: 24_000 });
      const chunks: Blob[] = [];
      rec.ondataavailable = (e) => chunks.push(e.data);
      rec.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        clearTimeout(limit);
        setRecording(false);
        const type = (rec.mimeType || 'audio/webm').split(';')[0];
        const parts = bug('silent-voice') ? [chunks[0]?.slice(0, 100) ?? new Blob()] : chunks;
        void blobToDataUrl(new Blob(parts, { type })).then((dataUrl) => setMedia({ id: newId(), type, dataUrl }));
      };
      const limit = setTimeout(() => rec.state === 'recording' && rec.stop(), 60_000);
      recorder.current = rec;
      rec.start();
      setRecording(true);
      setProblem('');
    } catch {
      setProblem('The microphone is not available (it needs permission, and HTTPS or localhost)');
    }
  };

  const ready = Boolean(requestType || text.trim() || media) && (toAll || chosen.length > 0);

  const submit = (body = text, isUrgent = urgent) => {
    const draft: PostDraft = {
      id: newId(),
      kind: requestType ? 'request' : media || view || props.pinned ? 'report' : 'message',
      to: requestType || toAll ? 'all' : chosen,
      text: body.trim(),
      urgent: isUrgent,
      place: props.pinned ?? undefined,
      mediaId: media?.id,
      view: view ?? undefined,
      requestType: requestType || undefined,
      sentAt: props.now(),
    };
    props.onSend(draft, media ?? undefined);
    setText('');
    setUrgent(false);
    setRequestType('');
    setMedia(null);
    setView(null);
    props.onClearPin();
  };

  return (
    <form
      className="panel composer"
      data-testid="composer"
      onSubmit={(e) => {
        e.preventDefault();
        if (ready) submit();
      }}
    >
      <div className="row">
        <select value={requestType} onChange={(e) => setRequestType(e.target.value as RequestType | '')} aria-label="Kind of message" data-testid="compose-type">
          <option value="">Message or report</option>
          <option value="look">Ask drone team: look here</option>
          <option value="stay">Ask drone team: stay on me</option>
        </select>
        {!requestType && (
          <select value={toAll ? 'all' : 'some'} onChange={(e) => setToAll(e.target.value === 'all')} aria-label="Send to" data-testid="compose-to">
            <option value="all">To everyone</option>
            <option value="some">To chosen people</option>
          </select>
        )}
      </div>

      {!requestType && !toAll && (
        <fieldset className="recipients">
          <legend>Send to</legend>
          <div className="chips">
            {props.groups.map((g) => (
              <button type="button" key={g.label} onClick={() => setChosen(g.ids)}>
                {g.label} ({g.ids.length})
              </button>
            ))}
            {roles.map((role) => (
              <button type="button" key={role} onClick={() => setChosen(others.filter((p) => p.role === role).map((p) => p.id))}>
                All {role}
              </button>
            ))}
          </div>
          {others.map((p) => (
            <label key={p.id} className="check">
              <input
                type="checkbox"
                checked={chosen.includes(p.id)}
                onChange={(e) => setChosen(e.target.checked ? [...chosen, p.id] : chosen.filter((id) => id !== p.id))}
                data-testid={`to-${p.id}`}
              />
              {p.name} <span className="muted">{p.role}</span>
            </label>
          ))}
          {others.length === 0 && <p className="muted">Nobody else has joined yet.</p>}
        </fieldset>
      )}

      <textarea
        rows={2}
        value={text}
        maxLength={urgent ? 200 : 500}
        onChange={(e) => setText(e.target.value)}
        placeholder={requestType ? 'What should the drone team look for?' : 'What is happening?'}
        aria-label="Message"
        data-testid="compose-text"
      />

      {!requestType && (
        <div className="chips">
          {QUICK.map((q) => (
            <button type="button" key={q.text} onClick={() => (setText(q.text), setUrgent(q.urgent))}>
              {q.text}
            </button>
          ))}
        </div>
      )}

      <div className="row">
        <label className="btn-secondary file">
          Photo
          <input type="file" accept="image/*" capture="environment" onChange={(e) => (void addPhoto(e.target.files?.[0]), (e.target.value = ''))} data-testid="compose-photo" />
        </label>
        <button type="button" className={recording ? 'btn-danger' : 'btn-secondary'} onClick={() => void toggleVoice()} data-testid="compose-voice">
          {recording ? 'Stop recording' : 'Voice note'}
        </button>
        <button type="button" className="btn-secondary" onClick={props.onPin} data-testid="compose-pin">
          {props.pinned ? 'Move pin' : 'Pin a place'}
        </button>
        <label className="check">
          <input type="checkbox" checked={urgent} onChange={(e) => setUrgent(e.target.checked)} data-testid="compose-urgent" />
          Urgent
        </label>
      </div>

      {(media || view || props.pinned) && (
        <div className="attachments" data-testid="compose-attachments">
          {media?.type.startsWith('image/') && <img src={media.dataUrl} alt="Attached picture" />}
          {media?.type.startsWith('audio/') && <audio src={media.dataUrl} controls />}
          {view && <span className="tag">view from {view.droneName}</span>}
          {(media || view) && (
            <button type="button" onClick={() => (setMedia(null), setView(null))}>
              Remove attachment
            </button>
          )}
          {props.pinned && (
            <button type="button" onClick={props.onClearPin}>
              Remove pin
            </button>
          )}
        </div>
      )}
      {problem && <p className="error">{problem}</p>}

      <button type="submit" className={urgent ? 'btn-danger' : 'btn-primary'} disabled={!ready} data-testid="compose-send">
        {requestType ? 'Send request' : urgent ? 'Send urgent' : 'Send'}
      </button>
    </form>
  );
}
