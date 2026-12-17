import { useEffect, useRef } from 'react';
import type { Participant, Post } from '@cockpit/protocol';
import { ago } from '../format';
import { directions, type LatLon } from '../geo';
import { nameOf } from './Feed';

interface Props {
  /** Unacknowledged urgent posts for this person, oldest first. */
  waiting: Post[];
  participants: Participant[];
  meId: string;
  now: number;
  myPosition: LatLon | null;
  onAck: (post: Post) => void;
  onShow: (post: Post) => void;
}

/** For someone with their hands full: short, large, one button. */
export function UrgentOverlay({ waiting, participants, meId, now, myPosition, onAck, onShow }: Props) {
  const post = waiting[0];
  const button = useRef<HTMLButtonElement>(null);
  const text = post ? (post.subject === meId ? post.text.replace(/^.+? (is inside|crossed)/, (_, v: string) => (v === 'crossed' ? 'You crossed' : 'You are inside')) : post.text) : '';

  useEffect(() => {
    if (!post) return;
    button.current?.focus();
    navigator.vibrate?.([300, 150, 300]);
    // Read aloud where the browser allows it.
    if ('speechSynthesis' in window) window.speechSynthesis.speak(new SpeechSynthesisUtterance(text || 'Urgent message'));
  }, [post?.id]);

  if (!post) return null;
  return (
    <div className="urgent-overlay" role="alertdialog" aria-modal="true" aria-label="Urgent message" data-testid="urgent" data-post={post.id}>
      <p className="urgent-from">
        {nameOf(participants, post.from)} · {ago(now - post.sentAt)} ago
      </p>
      <p className="urgent-text" data-testid="urgent-text">
        {text || 'Urgent message'}
      </p>
      {post.place && myPosition && <p>{directions(myPosition, post.place)} of you</p>}
      <button ref={button} className="urgent-ack" onClick={() => onAck(post)} data-testid="urgent-ack">
        Acknowledge
      </button>
      {post.place && (
        <button className="btn-secondary" onClick={() => onShow(post)}>
          Acknowledge and show on map
        </button>
      )}
      {waiting.length > 1 && <p>{waiting.length - 1} more waiting</p>}
    </div>
  );
}
