import { create } from 'zustand';
import type { Board, CommandAck, Marker, Post } from '@cockpit/protocol';
import { bug } from './bugs';
import { Rejected, type LocalMedia } from './media';
import { newId } from './session';

/** Something the user did that the server has not confirmed yet. */
export interface Pending {
  id: string;
  event: string;
  body: unknown;
  /** Shown while it waits. */
  summary: string;
  media?: LocalMedia;
  createdAt: number;
  /** Written while there was no signal. */
  offline?: boolean;
  /** Set when the server refused it; it will not be retried. */
  failed?: string;
}

export type ActResult = CommandAck & { retry?: boolean };

interface BoardStore {
  markers: Record<string, Marker>;
  posts: Record<string, Post>;
  cameras: string[];
  outbox: Pending[];
  /** True once the server has sent what is already there. */
  loaded: boolean;
  storageKey: string;
  open: (storageKey: string) => void;
  load: (board: Board) => void;
  applyMarker: (marker: Marker) => void;
  applyPost: (post: Post) => void;
  setCameras: (cameras: string[]) => void;
  queue: (pending: Pending) => void;
  remove: (id: string) => void;
  fail: (id: string, error: string) => void;
}

const byId = <T extends { id: string }>(items: T[]) => Object.fromEntries(items.map((i) => [i.id, i]));

function restore(key: string): Pending[] {
  try {
    return JSON.parse(localStorage.getItem(key) ?? '[]') as Pending[];
  } catch {
    return [];
  }
}

function persist(key: string, outbox: Pending[]): void {
  try {
    localStorage.setItem(key, JSON.stringify(outbox));
  } catch {
    // Storage full: it is still sent from memory, but would not survive a reload.
  }
}

export const useBoard = create<BoardStore>((set, get) => {
  const setOutbox = (outbox: Pending[]) => {
    persist(get().storageKey, outbox);
    set({ outbox });
  };
  return {
    markers: {},
    posts: {},
    cameras: [],
    outbox: [],
    loaded: false,
    storageKey: 'outbox',
    open: (storageKey) => set({ storageKey, outbox: restore(storageKey), markers: {}, posts: {}, cameras: [], loaded: false }),
    load: (board) => set({ markers: byId(board.markers), posts: byId(board.posts), cameras: board.cameras, loaded: true }),
    applyMarker: (marker) =>
      set((s) => (s.markers[marker.id]?.version > marker.version ? s : { markers: { ...s.markers, [marker.id]: marker } })),
    applyPost: (post) => set((s) => ({ posts: { ...s.posts, [post.id]: post } })),
    setCameras: (cameras) => set({ cameras }),
    queue: (pending) => setOutbox([...get().outbox.filter((p) => p.id !== pending.id), pending]),
    remove: (id) => setOutbox(get().outbox.filter((p) => p.id !== id)),
    fail: (id, error) => setOutbox(get().outbox.map((p) => (p.id === id ? { ...p, failed: error } : p))),
  };
});

let flushing = false;

/** Send what is waiting, oldest first. Stops at the first sign of no connection. */
export async function flushOutbox(
  act: (event: string, body: unknown) => Promise<ActResult>,
  upload: (media: LocalMedia) => Promise<void>,
): Promise<void> {
  if (flushing) return;
  flushing = true;
  try {
    for (;;) {
      const item = useBoard.getState().outbox.find((p) => !p.failed);
      if (!item) return;
      const { remove, fail } = useBoard.getState();
      try {
        if (item.media) await upload(item.media);
      } catch (e) {
        if (!(e instanceof Rejected)) return;
        fail(item.id, e.message);
        continue;
      }
      const result = await act(item.event, item.body);
      if (result.ok && item.offline && item.media === undefined && bug('duplicate-resend')) {
        const body = item.body as { id?: string };
        if (body.id) await act(item.event, { ...body, id: newId() });
      }
      if (result.ok) remove(item.id);
      else if (result.retry) return;
      else fail(item.id, result.error ?? 'refused');
    }
  } finally {
    flushing = false;
  }
}
