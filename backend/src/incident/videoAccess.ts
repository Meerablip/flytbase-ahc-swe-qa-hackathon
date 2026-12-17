import { cameraPath } from '@cockpit/protocol';
import { operatorKeyMatches } from '../auth.js';
import { bug } from '../bugs.js';
import type { VideoController } from '../control/video.js';
import type { IncidentStore } from './store.js';

export interface VideoAuthRequest {
  action?: string;
  path?: string;
  ip?: string;
  id?: string;
  token?: string;
  password?: string;
  query?: string;
}

const isLoopback = (ip: string) => ip === '::1' || ip.startsWith('127.') || ip.startsWith('::ffff:127.');

/**
 * Who may publish or watch a stream. The video server only asks when a session
 * starts, so sessions are remembered and closed when the right to them goes away.
 */
export class VideoAccess {
  private sessions = new Map<string, { secret: string; path: string; action: 'read' | 'publish' }>();

  constructor(
    private store: IncidentStore,
    private video: VideoController,
    private operatorKey?: string,
  ) {}

  private allowed(secret: string, path: string, action: 'read' | 'publish'): boolean {
    if (action === 'read' && operatorKeyMatches(this.operatorKey, secret)) return true;
    const found = this.store.live(secret);
    if (!found) return false;
    // A phone camera may be published only by its owner.
    if (action === 'publish') return path === cameraPath(found.participant.id);
    if (this.store.droneIds(found.incident.id).includes(path)) return true;
    const members = this.store.snapshot(found.incident.id)?.participants ?? [];
    return members.some((p) => p.status !== 'left' && cameraPath(p.id) === path);
  }

  authorize(req: VideoAuthRequest): boolean {
    const { action } = req;
    if (action !== 'read' && action !== 'publish') return false;
    // Drone streams are published only by the ffmpeg processes inside the video server.
    if (action === 'publish' && isLoopback(req.ip ?? '')) return true;
    const secret = req.token || req.password || new URLSearchParams(req.query ?? '').get('token') || '';
    const path = req.path ?? '';
    if (!this.allowed(secret, path, action)) return false;
    if (req.id) this.sessions.set(req.id, { secret, path, action });
    return true;
  }

  /**
   * Close every session that is not currently allowed. A session we have
   * no note of (backend restarted) is closed too; a rightful viewer reconnects.
   */
  async revoke(): Promise<void> {
    try {
      const open = await this.video.sessions();
      for (const s of open) {
        const known = this.sessions.get(s.id);
        if (known && this.allowed(known.secret, known.path, known.action)) continue;
        if (known && bug('ended-video') && known.action === 'read' && this.store.resolve(known.secret)?.incident.status === 'ended') continue;
        this.sessions.delete(s.id);
        await this.video.kick(s.kind, s.id);
      }
      const ids = new Set(open.map((s) => s.id));
      for (const id of this.sessions.keys()) if (!ids.has(id)) this.sessions.delete(id);
    } catch (e) {
      console.warn(`[backend] could not close video sessions: ${(e as Error).message}`);
    }
  }
}
