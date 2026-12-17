import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import type { HistoryCategory, HistoryEntry, Post, Review } from '@cockpit/protocol';
import { apiFetch } from '../api/client';
import { config } from '../config';
import { IncidentMap, type MapDrone, type MapMark, type MapPerson, type MapPin } from '../incident/components/IncidentMap';
import { centreOf, shapeOf } from '../incident/components/Marks';
import { duration, label } from '../incident/format';
import { reachedAt, replay } from '../incident/replay';
import { operatorKey } from '../operatorKey';

const CATEGORIES: Array<[HistoryCategory, string]> = [
  ['messages', 'Messages'],
  ['places', 'Places'],
  ['people', 'People'],
  ['drones', 'Drones'],
  ['warnings', 'Warnings'],
  ['receipts', 'Receipts'],
  ['positions', 'Positions'],
  ['incident', 'Incident'],
];
/** Positions and receipts are many; shown when asked for. */
const DEFAULT_ON: HistoryCategory[] = ['messages', 'places', 'people', 'drones', 'warnings', 'incident'];
const SPEEDS = [10, 60, 300];
const clock = (at: number) => new Date(at).toLocaleTimeString();
const times = (n: number) => (n === 0 ? 'never' : n === 1 ? 'once' : `${n} times`);
const droneName = (id: string) => id.replace(/^(\w)(\w*)-(\d+)$/, (_, a: string, b: string, n: string) => `${a.toUpperCase()}${b} ${n}`);

/** Attachments need the operator key, which an <img> cannot send, so fetch and show the bytes. */
function Attachment({ incidentId, post }: { incidentId: string; post: Post }) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    let made = '';
    void fetch(`${config.apiUrl}/api/review/${incidentId}/media/${post.media!.id}`, { headers: { 'x-operator-key': operatorKey.get() } })
      .then((r) => (r.ok ? r.blob() : Promise.reject(new Error('missing'))))
      .then(
        (blob) => setUrl((made = URL.createObjectURL(blob))),
        () => undefined,
      );
    return () => URL.revokeObjectURL(made);
  }, [incidentId, post.media!.id]);
  if (!url) return <span className="muted">Loading attachment…</span>;
  return post.media!.type.startsWith('audio/') ? <audio src={url} controls /> : <img src={url} alt="Shared picture" />;
}

/** Who had this, and when. */
function Knew({ review, entry }: { review: Review; entry: HistoryEntry }) {
  const post = entry.postId ? (review.events.find((e) => e.type === 'post' && (e.data.post as Post).id === entry.postId)?.data.post as Post) : undefined;
  const name = (id: string) => review.participants.find((p) => p.id === id)?.name ?? 'someone';
  const rows = post
    ? post.recipients.map((id) => {
        const receipts = review.events.filter((e) => e.type === 'receipt' && e.actorId === id && e.data.postId === post.id);
        const got = receipts[0]?.at;
        const acked = receipts.find((r) => r.data.kind === 'ack')?.at;
        return { id, text: got ? `received ${clock(got)}${acked ? `, acknowledged ${clock(acked)}` : ''}` : 'never received it' };
      })
    : review.participants
        .filter((p) => p.id !== entry.actorId)
        .map((p) => {
          const at = reachedAt(review.events, p.id, entry.at);
          return { id: p.id, text: at === null ? 'never saw it' : at === entry.at ? 'had it straight away' : `got it on reconnecting, ${clock(at)}` };
        });
  return (
    <div className="knew" data-testid="knew">
      {post?.media && <Attachment incidentId={review.incident.id} post={post} />}
      <ul>
        {rows.map((r) => (
          <li key={r.id}>
            {name(r.id)}: {r.text}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function ReviewPage() {
  const { incidentId = '' } = useParams();
  const [review, setReview] = useState<Review | null>(null);
  const [error, setError] = useState('');
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(60);
  const [viewer, setViewer] = useState('');
  const [shown, setShown] = useState<HistoryCategory[]>(DEFAULT_ON);
  const [keyOnly, setKeyOnly] = useState(false);
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState<number | null>(null);
  const [focus, setFocus] = useState<{ points: Array<[number, number]>; seq: number } | null>(null);

  useEffect(() => {
    apiFetch<Review>(`/api/review/${incidentId}`).then(
      (r) => {
        setReview(r);
        setTime(r.incident.endedAt!);
      },
      (e: Error) => setError(e.message),
    );
  }, [incidentId]);

  const start = review?.incident.startedAt ?? 0;
  const end = review?.incident.endedAt ?? 0;

  useEffect(() => {
    if (!playing) return;
    const t = setInterval(() => setTime((now) => Math.min(end, now + speed * 200)), 200);
    return () => clearInterval(t);
  }, [playing, speed, end]);
  useEffect(() => {
    if (playing && time >= end) setPlaying(false);
  }, [playing, time, end]);

  const scene = useMemo(() => (review ? replay(review.events, time, viewer || null) : null), [review, time, viewer]);

  if (error) return <div className="centered">{error}</div>;
  if (!review || !scene) return <div className="centered">Loading the record…</div>;

  const person = (id: string) => review.participants.find((p) => p.id === id);
  const drones: MapDrone[] = scene.drones.map((d) => ({
    id: d.id,
    name: `${droneName(d.id)} · ${label(d.status)}`,
    latitude: d.latitude,
    longitude: d.longitude,
    heading: 0,
    cone: null,
    state: 'live',
    selected: false,
  }));
  const people: MapPerson[] = scene.people.map((p) => ({
    id: p.id,
    name: person(p.id)?.name ?? 'someone',
    role: person(p.id)?.role ?? 'site',
    latitude: p.latitude,
    longitude: p.longitude,
    state: 'live',
    note: '',
    me: p.id === viewer,
    trail: p.trail,
  }));
  const marks: MapMark[] = scene.markers.map((m) => ({ id: m.id, kind: m.kind, shape: shapeOf(m.kind), label: m.label, points: m.points, version: m.version, mine: false }));
  const pins: MapPin[] = scene.posts.flatMap((p) =>
    p.place && (p.kind === 'request' || p.media || p.view || p.place.source === 'pinned')
      ? [{ id: p.id, request: p.kind === 'request', urgent: p.urgent, latitude: p.place.latitude, longitude: p.place.longitude, label: person(p.from)?.name ?? '' }]
      : [],
  );

  const words = search.trim().toLowerCase();
  const entries = review.entries.filter((e) => shown.includes(e.category) && (!keyOnly || e.key) && (!words || e.text.toLowerCase().includes(words)));

  const jump = (entry: HistoryEntry) => {
    setPlaying(false);
    setTime(entry.at);
    setOpen(open === entry.seq ? null : entry.seq);
    const marker = entry.markerId ? scene.markers.find((m) => m.id === entry.markerId) : undefined;
    if (marker) setFocus({ points: [[centreOf(marker.points).latitude, centreOf(marker.points).longitude]], seq: Date.now() });
  };

  const download = () => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(review, null, 2)], { type: 'application/json' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: `incident-record-${review.incident.id}.json` });
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="review">
      <header className="incident-top">
        <div>
          <strong>{review.incident.title}</strong>
          <span className="tag">closed · read only</span>
          <span className={`tag ${review.integrity.ok ? '' : 'tag-danger'}`} data-testid="integrity" data-ok={review.integrity.ok}>
            {review.integrity.ok ? `Record intact · ${review.integrity.entries} entries` : `Record damaged: ${review.integrity.problem}`}
          </span>
        </div>
        <div className="no-print">
          <button className="btn-secondary" onClick={() => window.print()}>
            Print report
          </button>
          <button className="btn-secondary" onClick={download}>
            Download record
          </button>
          <Link to="/review">All incidents</Link>
        </div>
      </header>

      <section className="review-summary">
        <p data-testid="review-times">
          Started {new Date(start).toLocaleString()} · ended {new Date(end).toLocaleString()} · lasted {duration(end - start)}
        </p>
        <table>
          <thead>
            <tr>
              <th>Who</th>
              <th>Role</th>
              <th>Joined</th>
              <th>Left</th>
              <th>Dropped</th>
            </tr>
          </thead>
          <tbody>
            {review.participants.map((p) => (
              <tr key={p.id} data-testid="review-person">
                <td>{p.name}</td>
                <td>{p.role}</td>
                <td>{clock(p.joinedAt)}</td>
                <td>{p.leftAt ? clock(p.leftAt) : 'stayed to the end'}</td>
                <td>{times(review.events.filter((e) => e.type === 'disconnected' && e.actorId === p.id).length)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <main className="review-main">
        <div className="review-replay no-print">
          <div className="review-map">
            {scene.area && (
              <IncidentMap
                recorded
                area={scene.area}
                drones={drones}
                docks={[]}
                people={people}
                marks={marks}
                pins={pins}
                drawing={null}
                pinned={null}
                focus={focus}
                picking={false}
                onPick={() => undefined}
                onSelectDrone={() => undefined}
                onSelectMark={() => undefined}
                onSelectPin={() => undefined}
              />
            )}
            {!scene.area && <p className="centered">{viewer ? `${person(viewer)?.name} had not joined yet.` : 'Nothing yet.'}</p>}
          </div>
          <div className="replay-bar">
            <button className="btn-primary" onClick={() => (time >= end && !playing ? (setTime(start), setPlaying(true)) : setPlaying(!playing))} data-testid="play">
              {playing ? 'Pause' : 'Play'}
            </button>
            <input type="range" min={start} max={end} value={time} onChange={(e) => (setPlaying(false), setTime(Number(e.target.value)))} aria-label="Time in the incident" data-testid="scrub" />
            <strong data-testid="replay-time">
              {clock(time)} (+{duration(time - start)})
            </strong>
            <select value={speed} onChange={(e) => setSpeed(Number(e.target.value))} aria-label="Playback speed">
              {SPEEDS.map((s) => (
                <option key={s} value={s}>
                  {s}× speed
                </option>
              ))}
            </select>
            <select value={viewer} onChange={(e) => setViewer(e.target.value)} aria-label="Whose view" data-testid="view-as">
              <option value="">Everything that happened</option>
              {review.participants.map((p) => (
                <option key={p.id} value={p.id}>
                  What {p.name} had
                </option>
              ))}
            </select>
          </div>
          {viewer && scene.asOf !== null && scene.asOf < time && (
            <p className="warning" data-testid="cut-off">
              {person(viewer)?.name} was cut off then. Their screen still showed the picture from {clock(scene.asOf)}.
            </p>
          )}
          <ul className="feed" data-testid="known-messages" aria-label="Messages by this moment">
            {scene.posts.slice(-5).map((p) => (
              <li key={p.id} className={`post ${p.urgent ? 'urgent' : ''}`}>
                <header>
                  <strong>{p.from === 'system' ? 'Warning' : person(p.from)?.name}</strong>
                  <span className="muted">{clock(p.at)}</span>
                </header>
                <p>{p.text || (p.media ? 'Attachment' : 'Shared a view')}</p>
              </li>
            ))}
          </ul>
        </div>

        <div className="review-timeline">
          <div className="no-print stack">
            <div className="chips">
              {CATEGORIES.map(([c, name]) => (
                <button key={c} aria-pressed={shown.includes(c)} onClick={() => setShown(shown.includes(c) ? shown.filter((x) => x !== c) : [...shown, c])} data-testid={`filter-${c}`}>
                  {name}
                </button>
              ))}
              <button aria-pressed={keyOnly} onClick={() => setKeyOnly(!keyOnly)} data-testid="key-only">
                Key moments only
              </button>
            </div>
            <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search, e.g. roof, pull back, Asha" aria-label="Search the record" data-testid="search" />
          </div>
          <ol className="timeline">
            {entries.map((e) => (
              <li key={e.seq} className={`${e.at > time ? 'future' : ''} ${e.key ? 'key' : ''}`} data-testid="timeline-entry" data-category={e.category}>
                <button onClick={() => jump(e)}>
                  <time>
                    {clock(e.at)} <span className="muted">+{duration(e.at - start)}</span>
                  </time>
                  <span>{e.text}</span>
                </button>
                {open === e.seq && (e.category === 'messages' || e.category === 'places') && <Knew review={review} entry={e} />}
              </li>
            ))}
          </ol>
        </div>
      </main>
    </div>
  );
}
