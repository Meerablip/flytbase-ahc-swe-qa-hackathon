import type { IncidentSession } from '@cockpit/protocol';

const key = (incidentId: string) => `incident:${incidentId}`;
const inviteKey = (inviteToken: string) => `invite:${inviteToken}`;

/** Kept in localStorage so a refresh or a reopened link resumes the same person. */
export const sessions = {
  save(s: IncidentSession): void {
    localStorage.setItem(key(s.incidentId), JSON.stringify(s));
    if (s.inviteToken) localStorage.setItem(inviteKey(s.inviteToken), s.incidentId);
  },
  load(incidentId: string): IncidentSession | null {
    try {
      return JSON.parse(localStorage.getItem(key(incidentId)) ?? 'null') as IncidentSession | null;
    } catch {
      return null;
    }
  },
  forInvite(inviteToken: string): IncidentSession | null {
    const id = localStorage.getItem(inviteKey(inviteToken));
    return id ? this.load(id) : null;
  },
  rememberInvite(inviteToken: string, incidentId: string): void {
    localStorage.setItem(inviteKey(inviteToken), incidentId);
  },
  forget(incidentId: string): void {
    localStorage.removeItem(key(incidentId));
  },
};

/** crypto.randomUUID is missing on plain-http LAN addresses, so build ids from getRandomValues. */
export const newId = (): string => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
