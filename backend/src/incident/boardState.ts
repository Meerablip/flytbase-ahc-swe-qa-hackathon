import type { Attachment, Marker, Post, Receipt, RequestStatus } from '@cockpit/protocol';

export interface StoredMedia extends Attachment {
  by: string;
  sha256: string;
}

/** Everything shared in one incident, rebuilt from its record. */
export interface BoardState {
  markers: Map<string, Marker>;
  posts: Map<string, Post>;
  media: Map<string, StoredMedia>;
  /** `participantId|markerId` for people currently inside a no-go area. */
  inside: Set<string>;
}

export const emptyBoard = (): BoardState => ({ markers: new Map(), posts: new Map(), media: new Map(), inside: new Set() });

export function applyBoard(board: BoardState, e: { type: string; at: number; actorId: string; data: Record<string, unknown> }): void {
  switch (e.type) {
    case 'marker': {
      const marker = e.data.marker as Marker;
      board.markers.set(marker.id, marker);
      break;
    }
    case 'post': {
      const post = e.data.post as Post;
      // Copied: receipts are added to this object later and must not alter the recorded event.
      board.posts.set(post.id, structuredClone(post));
      break;
    }
    case 'receipt': {
      const post = board.posts.get(e.data.postId as string);
      if (!post) break;
      const receipt: Receipt = (post.receipts[e.actorId] ??= {});
      receipt.deliveredAt ??= e.at;
      if (e.data.kind === 'ack') receipt.ackAt ??= e.at;
      break;
    }
    case 'request': {
      const request = board.posts.get(e.data.postId as string)?.request;
      if (!request) break;
      request.status = e.data.status as RequestStatus;
      request.handledBy = e.actorId;
      request.droneId = (e.data.droneId as string | undefined) ?? request.droneId;
      request.updatedAt = e.at;
      break;
    }
    case 'media': {
      const media = e.data.media as StoredMedia;
      board.media.set(media.id, media);
      break;
    }
    case 'breach': {
      const key = `${e.data.participantId as string}|${e.data.markerId as string}`;
      if (e.data.inside) board.inside.add(key);
      else board.inside.delete(key);
      break;
    }
    default:
      break;
  }
}
