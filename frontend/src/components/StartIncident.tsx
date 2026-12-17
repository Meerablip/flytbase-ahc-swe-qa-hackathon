import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { IncidentSession } from '@cockpit/protocol';
import { apiFetch } from '../api/client';
import { sessions } from '../incident/session';
import { useTelemetryStore } from '../store/telemetry.store';

export function StartIncident() {
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);

  const start = async () => {
    const title = window.prompt('Incident title', 'Warehouse fire')?.trim();
    if (!title) return;
    const ownerName = window.prompt('Your name', 'Ops lead')?.trim();
    if (!ownerName) return;
    const { selectedDeviceId, data, devices } = useTelemetryStore.getState();
    const home = selectedDeviceId ? data[selectedDeviceId]?.global_position?.home_position : undefined;
    setBusy(true);
    try {
      const session = await apiFetch<IncidentSession>('/api/incidents', {
        method: 'POST',
        body: {
          title,
          ownerName,
          // The drone being looked at; more can be added from the incident.
          droneIds: devices.filter((d) => d.id === selectedDeviceId && d.type === 'drone').map((d) => d.id),
          location: { latitude: home?.latitude ?? 18.5613, longitude: home?.longitude ?? 73.6944 },
        },
      });
      sessions.save(session);
      navigate(`/incident/${session.incidentId}`);
    } catch (e) {
      window.alert((e as Error).message);
      setBusy(false);
    }
  };

  return (
    <button className="btn-primary" disabled={busy} onClick={start} data-testid="start-incident">
      Start incident
    </button>
  );
}
