import { useState } from 'react';
import type { Participant, Post, RequestStatus } from '@cockpit/protocol';
import type { Pending } from '../boardStore';
import { ago } from '../format';
import { directions, type LatLon } from '../geo';
import { mediaUrl } from '../media';

export interface FeedProps {
  posts: Post[];
  pending: Pending[];
  participants: Participant[];
  me: Participant;
  token: string;
  now: number;
  myPosition: LatLon | null;
  drones: Array<{ id: string; name: string }>;
  /** Names of drones whose camera is facing a point right now. */
  seenBy: (latitude: number, longitude: number) => string[];
  onShow: (place: LatLon) => void;
  onAck: (postId: string) => void;
  onRequest: (postId: string, status: RequestStatus, droneId?: string) => void;
  onDiscard: (id: string) => void;
}

const clock = (at: number) => new Date(at).toLocaleTimeString();
const STATUS: Record<RequestStatus, string> = { open: 'Waiting for the drone team', accepted: 'Accepted', declined: 'Declined', done: 'Done' };

export const nameOf = (participants: Participant[], id: string) =>
  id === 'system' ? 'Warning' : (participants.find((p) => p.id === id)?.name ?? 'Someone');

function Receipts({ post, participants }: { post: Post; participants: Participant[] }) {
  const ids = [...new Set([...post.recipients, ...Object.keys(post.receipts)])];
  if (ids.length === 0) return <p className="muted">Nobody else was in the incident to receive this.</p>;
  const received = ids.filter((id) => post.receipts[id]).length;
  const acked = ids.filter((id) => post.receipts[id]?.ackAt).length;
  return (
    <details className="receipts" data-testid="receipts">
      <summary>
        Received {received}/{ids.length}
        {post.urgent ? ` · Acknowledged ${acked}/${ids.length}` : ''}
      </summary>
      <ul>
        {ids.map((id) => {
          const r = post.receipts[id];
          return (
            <li key={id} data-testid="receipt" data-participant={id}>
              {nameOf(participants, id)}:{' '}
              {r?.ackAt ? `acknowledged ${clock(r.ackAt)}` : r?.deliveredAt ? `received ${clock(r.deliveredAt)}` : <strong>not received yet</strong>}
            </li>
          );
        })}
      </ul>
    </details>
  );
}

function RequestControls({ post, props }: { post: Post; props: FeedProps }) {
  const request = post.request!;
  const [drone, setDrone] = useState(request.droneId ?? '');
  const canAnswer = props.me.isOwner || props.me.role === 'operator';
  const droneName = props.drones.find((d) => d.id === request.droneId)?.name;
  return (
    <div className="request">
      <strong data-testid="request-status" data-status={request.status}>
        {STATUS[request.status]}
        {request.handledBy ? ` · ${nameOf(props.participants, request.handledBy)}` : ''}
        {droneName ? ` · ${droneName}` : ''}
      </strong>
      {canAnswer && request.status !== 'done' && request.status !== 'declined' && (
        <div className="row">
          <select value={drone} onChange={(e) => setDrone(e.target.value)} aria-label="Drone for this request" data-testid="request-drone">
            <option value="">Any drone</option>
            {props.drones.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
          {request.status === 'open' && (
            <>
              <button type="button" className="btn-primary" onClick={() => props.onRequest(post.id, 'accepted', drone)} data-testid="request-accept">
                Accept
              </button>
              <button type="button" className="btn-secondary" onClick={() => props.onRequest(post.id, 'declined', drone)}>
                Decline
              </button>
            </>
          )}
          <button type="button" className="btn-secondary" onClick={() => props.onRequest(post.id, 'done', drone)} data-testid="request-done">
            Done
          </button>
        </div>
      )}
    </div>
  );
}

function PostCard({ post, props }: { post: Post; props: FeedProps }) {
  const mine = post.from === props.me.id;
  const sender = props.participants.find((p) => p.id === post.from);
  const held = post.at - post.sentAt;
  const seen = post.place ? props.seenBy(post.place.latitude, post.place.longitude) : [];
  const needsAck = post.urgent && !mine && !post.receipts[props.me.id]?.ackAt;
  const to = post.to === 'people' && post.kind !== 'alert' ? post.recipients.map((id) => nameOf(props.participants, id)).join(', ') : '';
  const title =
    post.kind === 'request' ? (post.request!.type === 'look' ? 'Look here' : 'Stay on me') : post.kind === 'alert' ? 'Warning' : post.kind === 'report' ? 'Report' : '';

  return (
    <li className={`post ${post.urgent ? 'urgent' : ''} ${mine ? 'mine' : ''}`} data-testid="post" data-post={post.id} data-kind={post.kind} data-from={post.from}>
      <header>
        <strong>{mine ? 'You' : nameOf(props.participants, post.from)}</strong>
        {sender && <span className="muted">{sender.role}</span>}
        <span className="muted" title={new Date(post.sentAt).toLocaleString()}>
          {clock(post.sentAt)} · {ago(props.now - post.sentAt)} ago
        </span>
        {post.urgent && <span className="tag tag-danger">urgent</span>}
        {title && <span className="tag">{title}</span>}
      </header>
      {to && <p className="muted">Only to: {to}</p>}
      {held > 10_000 && <p className="muted">Written {ago(held)} before it could be sent.</p>}
      {post.text && <p data-testid="post-text">{post.text}</p>}
      {post.media?.type.startsWith('image/') && <img src={mediaUrl(post.media.id, props.token)} alt={`Picture from ${nameOf(props.participants, post.from)}`} loading="lazy" />}
      {post.media?.type.startsWith('audio/') && <audio src={mediaUrl(post.media.id, props.token)} controls preload="none" />}
      {post.view && (
        <p className="muted" data-testid="post-view">
          {post.view.droneName} view · {Math.round(post.view.height)} m up · facing {Math.round(post.view.heading)}° · captured {clock(post.view.capturedAt)}
          {post.view.freshness === 'live' ? ' while live' : ` while the picture was ${post.view.freshness}`}
        </p>
      )}
      {post.place && (
        <p className="place">
          <span className="muted">
            {post.place.source === 'pinned' ? 'Pinned place' : 'Sent from'}
            {props.myPosition ? ` · ${directions(props.myPosition, post.place)} of you` : ''}
            {seen.length > 0 ? ` · in view of ${seen.join(', ')} now` : ''}
          </span>
          <button type="button" onClick={() => props.onShow(post.place!)}>
            Show on map
          </button>
        </p>
      )}
      {post.request && <RequestControls post={post} props={props} />}
      {needsAck && (
        <button type="button" className="btn-danger" onClick={() => props.onAck(post.id)} data-testid="ack">
          Acknowledge
        </button>
      )}
      {post.urgent && !mine && post.receipts[props.me.id]?.ackAt && <p className="muted">You acknowledged this.</p>}
      {mine && <Receipts post={post} participants={props.participants} />}
    </li>
  );
}

export function Feed(props: FeedProps) {
  const posts = [...props.posts].sort((a, b) => b.sentAt - a.sentAt);
  return (
    <ul className="feed" aria-label="Messages and reports">
      {props.pending.map((p) => (
        <li key={p.id} className="post pending" data-testid="pending">
          <strong>{p.failed ? `Not sent: ${p.failed}` : 'Waiting for signal. It will send by itself.'}</strong>
          <p>{p.summary}</p>
          <button type="button" onClick={() => props.onDiscard(p.id)}>
            Discard
          </button>
        </li>
      ))}
      {posts.map((post) => (
        <PostCard key={post.id} post={post} props={props} />
      ))}
      {posts.length === 0 && props.pending.length === 0 && <li className="muted">Nothing shared yet.</li>}
    </ul>
  );
}
