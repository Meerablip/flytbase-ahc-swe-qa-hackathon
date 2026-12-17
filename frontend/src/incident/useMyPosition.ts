import { useCallback, useEffect, useState } from 'react';
import { INCIDENT_EVENTS } from '@cockpit/protocol';
import type { PositionReport } from '@cockpit/protocol';

const STORAGE = 'share-location';
const EVERY_MS = 2000;

/** Shares this device's location while switched on. A failed fix sends nothing, so it ages visibly. */
export function useMyPosition(send: (event: string, body: unknown) => void, serverNow: () => number) {
  const [sharing, setSharing] = useState(() => localStorage.getItem(STORAGE) === '1');
  const [problem, setProblem] = useState('');

  const toggle = useCallback((on: boolean) => {
    localStorage.setItem(STORAGE, on ? '1' : '0');
    setSharing(on);
    setProblem('');
  }, []);

  useEffect(() => {
    if (!sharing) return;
    if (!navigator.geolocation || !window.isSecureContext) {
      setProblem('This address cannot read your location (needs https or localhost). Use "Place me".');
      return;
    }
    const fix = () =>
      navigator.geolocation.getCurrentPosition(
        ({ coords }) => {
          setProblem('');
          const report: PositionReport = {
            latitude: coords.latitude,
            longitude: coords.longitude,
            accuracy: coords.accuracy,
            source: 'gps',
            sentAt: serverNow(),
          };
          send(INCIDENT_EVENTS.SHARE_POSITION, report);
        },
        (e) => setProblem(`No location fix: ${e.message}`),
        { enableHighAccuracy: true, maximumAge: 1000, timeout: 4000 },
      );
    fix();
    const t = setInterval(fix, EVERY_MS);
    return () => clearInterval(t);
  }, [sharing, send, serverNow]);

  const placeAt = useCallback(
    (latitude: number, longitude: number) => {
      toggle(false);
      const report: PositionReport = { latitude, longitude, source: 'manual', sentAt: serverNow() };
      send(INCIDENT_EVENTS.SHARE_POSITION, report);
    },
    [send, serverNow, toggle],
  );

  return { sharing, problem, toggle, placeAt };
}
