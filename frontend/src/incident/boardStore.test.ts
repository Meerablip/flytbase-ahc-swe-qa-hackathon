import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushOutbox, useBoard, type Pending } from './boardStore';
import { Rejected } from './media';

const items = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => items.get(k) ?? null,
  setItem: (k: string, v: string) => void items.set(k, v),
  removeItem: (k: string) => void items.delete(k),
});

const pending = (id: string, extra: Partial<Pending> = {}): Pending => ({ id, event: 'send', body: { id }, summary: id, createdAt: 0, ...extra });
const noUpload = async () => undefined;

beforeEach(() => {
  items.clear();
  useBoard.getState().open('outbox:test');
});

describe('outbox', () => {
  it('keeps unsent items, in order, across a reload', async () => {
    useBoard.getState().queue(pending('a'));
    useBoard.getState().queue(pending('b'));
    await flushOutbox(async () => ({ ok: false, retry: true }), noUpload);
    useBoard.getState().open('outbox:test');
    expect(useBoard.getState().outbox.map((p) => p.id)).toEqual(['a', 'b']);
    const sent: unknown[] = [];
    await flushOutbox(async (_, body) => (sent.push(body), { ok: true }), noUpload);
    expect(sent).toEqual([{ id: 'a' }, { id: 'b' }]);
    expect(useBoard.getState().outbox).toEqual([]);
  });

  it('sets aside what the server refuses and still sends the rest', async () => {
    useBoard.getState().queue(pending('a', { media: { id: 'm', type: 'image/jpeg', dataUrl: 'data:,' } }));
    useBoard.getState().queue(pending('b'));
    await flushOutbox(
      async () => ({ ok: true }),
      async () => {
        throw new Rejected('too large');
      },
    );
    expect(useBoard.getState().outbox).toMatchObject([{ id: 'a', failed: 'too large' }]);
  });
});
