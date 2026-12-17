import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { BOARD_EVENTS, freshness, HANDOVER_EVENTS, INCIDENT_EVENTS, MARKER_KINDS } from '@cockpit/protocol';
import type { CommandAck, Marker, Post, PostDraft, RequestStatus, ViewSnapshot } from '@cockpit/protocol';
import { flushOutbox, useBoard } from '../incident/boardStore';
import { bug } from '../incident/bugs';
import { Cameras, useMyCamera } from '../incident/components/Cameras';
import { CatchUp } from '../incident/components/CatchUp';
import { Composer, type ComposerSeed, type NearbyGroup } from '../incident/components/Composer';
import { Feed } from '../incident/components/Feed';
import { addPoint, centreOf, MarkList, MarkTool, shapeOf, type Draft } from '../incident/components/Marks';
import { UrgentOverlay } from '../incident/components/UrgentOverlay';
import { DronePanel, itemFreshness } from '../incident/components/DronePanel';
import { IncidentMap, type MapDock, type MapDrone, type MapMark, type MapPerson, type MapPin } from '../incident/components/IncidentMap';
import { PeoplePanel, type PersonView } from '../incident/components/PeoplePanel';
import { SetupPanel } from '../incident/components/SetupPanel';
import { ago, duration } from '../incident/format';
import { distanceM, inside, viewCone } from '../incident/geo';
import { uploadMedia, type LocalMedia } from '../incident/media';
import { newId, sessions } from '../incident/session';
import { useLiveStore } from '../incident/store';
import { useIncident } from '../incident/useIncident';
import { useMyPosition } from '../incident/useMyPosition';

type Tab = 'drones' | 'messages' | 'places' | 'people' | 'incident';
type Picking = 'me' | 'area' | 'pin' | null;
const TABS: Array<[Tab, string]> = [['drones', 'Drones'], ['messages', 'Messages'], ['places', 'Places'], ['people', 'People'], ['incident', 'Incident']];
/** Urgent messages older than this do not interrupt someone who joins late. */
const URGENT_FOR_MS = 15 * 60_000;

/** The memory-leak bug: things added on every tick and never taken away. */
const kept: number[][] = [];
function leak(): void {
  for (let i = 0; i < 8; i++) {
    const node = document.createElement('span');
    node.hidden = true;
    document.body.append(node);
  }
  kept.push(new Array(40_000).fill(Math.random()));
}

function Message({ title, detail }: { title: string; detail: string }) {
  return (
    <div className="centered">
      <div className="card">
        <h1>{title}</h1>
        <p>{detail}</p>
      </div>
    </div>
  );
}

export function IncidentPage() {
  const { incidentId = '' } = useParams();
  const [session] = useState(() => sessions.load(incidentId));
  const { snapshot, link, ended, inviteToken, act, send, emit, serverNow } = useIncident(session?.sessionToken);
  const board = useBoard();
  const camera = useMyCamera(session?.participantId ?? '', session?.sessionToken ?? '', link === 'connected', emit);
  const { drones, telemetry, alerts, positions, sourceConnected, stillAfterMs, fleet } = useLiveStore();
  const me = useMyPosition(send, serverNow);
  const [, setTick] = useState(0);
  const [tab, setTab] = useState<Tab>('drones');
  const [picking, setPicking] = useState<Picking>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const [focus, setFocus] = useState<{ points: Array<[number, number]>; seq: number } | null>(null);
  const [seenArea, setSeenArea] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [left, setLeft] = useState(false);

  const [draft, setDraft] = useState<Draft | null>(null);
  const [pinned, setPinned] = useState<{ latitude: number; longitude: number } | null>(null);
  const [seed, setSeed] = useState<ComposerSeed | null>(null);
  const [selectedMark, setSelectedMark] = useState<string | null>(null);
  const [readUpTo, setReadUpTo] = useState(0);
  const [dismissed, setDismissed] = useState<string[]>([]);
  const [openedAt] = useState(() => Date.now());
  const reported = useRef(new Set<string>());
  const sideRef = useRef<HTMLElement>(null);
  /** null until known; a newcomer to a running incident is briefed once. */
  const [catchingUp, setCatchingUp] = useState<boolean | null>(null);
  const briefedKey = `caughtup:${incidentId}:${session?.participantId}`;

  // Freshness changes with time even when nothing arrives.
  useEffect(() => {
    const t = setInterval(() => {
      setTick((n) => n + 1);
      if (bug('memory-leak')) leak();
    }, 500);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    if (session) useBoard.getState().open(`outbox:${incidentId}:${session.participantId}`);
  }, [incidentId, session]);

  // Send anything waiting, now and then every few seconds.
  const connected = link === 'connected';
  useEffect(() => {
    if (!connected || !session) return;
    const flush = () => void flushOutbox(act, (media) => uploadMedia(session.sessionToken, media));
    flush();
    const t = setInterval(flush, 3000);
    return () => clearInterval(t);
  }, [connected, session, act, board.outbox.length]);

  // Tell authors their message arrived here.
  useEffect(() => {
    if (!connected) return reported.current.clear();
    const me = session?.participantId ?? '';
    const ids = Object.values(board.posts)
      .filter((p) => p.from !== me && !p.receipts[me]?.deliveredAt && !reported.current.has(p.id))
      .map((p) => p.id);
    if (ids.length === 0) return;
    ids.forEach((id) => reported.current.add(id));
    emit(BOARD_EVENTS.RECEIPT, { ids, kind: 'delivered' });
  }, [board.posts, connected, session, emit]);

  useEffect(() => {
    if (!snapshot || catchingUp !== null) return;
    const mine = snapshot.participants.find((p) => p.id === session?.participantId);
    const late = mine !== undefined && !mine.isOwner && mine.joinedAt - snapshot.incident.startedAt > 60_000;
    setCatchingUp(late && !localStorage.getItem(briefedKey));
  }, [snapshot, catchingUp, session, briefedKey]);

  // Everything up to the moment of leaving the messages counts as read.
  useEffect(() => {
    if (tab !== 'messages') return;
    return () => setReadUpTo(serverNow());
  }, [tab, serverNow]);

  const version = snapshot?.incident.areaVersion;
  useEffect(() => {
    if (version !== undefined) setSeenArea((seen) => seen ?? version);
  }, [version]);

  if (!session) return <Message title="No access" detail="Open the invite link you were sent to join." />;
  if (left) return <Message title="You left the incident" detail="You no longer receive anything from it." />;
  if (ended || snapshot?.incident.status === 'ended') {
    const owned = session.inviteToken || snapshot?.participants.find((p) => p.id === session.participantId)?.isOwner;
    return (
      <div className="centered">
        <div className="card">
          <h1>Incident ended</h1>
          <p>Live access has stopped.</p>
          {owned && (
            <Link to={`/review/${incidentId}`} data-testid="review-link">
              Review the record (operator key needed)
            </Link>
          )}
        </div>
      </div>
    );
  }
  if (link === 'no_access') return <Message title="No access" detail="This incident has ended or your access was removed." />;
  if (!snapshot) return <Message title="Connecting…" detail="Getting the live picture." />;

  const { incident, participants } = snapshot;
  const myself = participants.find((p) => p.id === session.participantId)!;
  const offline = link !== 'connected';
  const now = serverNow();
  // Ownership can be handed over, so the link follows the current owner.
  const token = inviteToken ?? session.inviteToken;
  const invite = myself.isOwner && token ? `${location.origin}/join/${token}` : null;

  const people: PersonView[] = participants.map((participant) => {
    const position = participant.status === 'left' ? undefined : positions[participant.id];
    const state = freshness('position', {
      now,
      sentAt: position?.sentAt,
      receivedAt: position?.receivedAt,
      connected: !offline && participant.status === 'connected',
    });
    const distance = position ? distanceM(incident.location, position) : undefined;
    const still = position && now - position.movedAt > stillAfterMs ? now - position.movedAt : undefined;
    return { participant, position, state, distance, inArea: distance !== undefined && distance <= incident.radiusM, stillFor: still };
  });

  const selectedId = drones.some((d) => d.id === chosen) ? chosen : (drones[0]?.id ?? null);
  const selected = drones.find((d) => d.id === selectedId);

  const mapDrones: MapDrone[] = drones.flatMap((d) => {
    const gp = telemetry[`${d.id}/global_position`];
    const position = (gp?.payload as { position?: { latitude: number; longitude: number; height: number } } | undefined)?.position;
    if (typeof position?.latitude !== 'number' || typeof position.longitude !== 'number') return [];
    const yaw = (telemetry[`${d.id}/attitude`]?.payload as { yaw?: number } | undefined)?.yaw ?? 0;
    const camera = telemetry[`${d.id}/camera`]?.payload as { gimbal_yaw?: number; gimbal_pitch?: number } | undefined;
    const heading = yaw + (camera?.gimbal_yaw ?? 0);
    return [
      {
        id: d.id,
        name: d.name,
        latitude: position.latitude,
        longitude: position.longitude,
        heading,
        cone: viewCone(position, position.height, heading, camera?.gimbal_pitch ?? -45),
        state: itemFreshness(gp, now, !offline && sourceConnected, d.present),
        selected: d.id === selectedId,
      },
    ];
  });

  const docks: MapDock[] = drones.flatMap((d) => {
    const at = d.dockId
      ? (telemetry[`${d.dockId}/dock`]?.payload as { dock_location?: { latitude: number; longitude: number } } | undefined)?.dock_location
      : undefined;
    return d.dockId && at ? [{ id: d.dockId, latitude: at.latitude, longitude: at.longitude }] : [];
  });

  const mapPeople: MapPerson[] = people.flatMap(({ participant, position, state, stillFor }) => {
    if (!position) return [];
    const note = stillFor !== undefined ? `not moved ${ago(stillFor)}` : state === 'live' ? '' : `${state} ${ago(now - position.receivedAt)}`;
    return [
      {
        id: participant.id,
        name: participant.name,
        role: participant.role,
        latitude: position.latitude,
        longitude: position.longitude,
        state,
        note,
        me: participant.id === myself.id,
        trail: position.trail,
      },
    ];
  });

  const show = (result: Promise<CommandAck>) => void result.then((r) => setError(r.ok ? '' : (r.error ?? 'That did not work')));
  const goTo = (at: { latitude: number; longitude: number }) => setFocus({ points: [[at.latitude, at.longitude]], seq: Date.now() });
  const showAll = () => {
    const places = Object.values(useBoard.getState().markers).filter((m) => !m.removed).map((m) => centreOf(m.points));
    const points = [incident.location, ...mapDrones, ...mapPeople, ...places].map((p): [number, number] => [p.latitude, p.longitude]);
    setFocus({ points, seq: Date.now() });
  };

  const posts = Object.values(board.posts);
  const markers = Object.values(board.markers);
  const myPosition = positions[myself.id] ?? null;
  const seenBy = (latitude: number, longitude: number) =>
    mapDrones.filter((d) => d.cone && (d.state === 'live' || d.state === 'delayed') && inside([latitude, longitude], d.cone)).map((d) => d.name);
  const unread = tab === 'messages' ? 0 : posts.filter((p) => p.from !== myself.id && p.at > readUpTo).length;

  const marks: MapMark[] = markers
    .filter((m) => !m.removed && m.id !== draft?.id)
    .map((m) => ({ id: m.id, kind: m.kind, shape: shapeOf(m.kind), label: m.label, points: m.points, version: m.version, mine: m.assignedTo.includes(myself.id) }));
  const pins: MapPin[] = posts.flatMap((p) => {
    const open = p.request && (p.request.status === 'open' || p.request.status === 'accepted');
    if (p.request && !open) return [];
    // "Stay on me" follows the person who asked.
    const at = p.request?.type === 'stay' ? (positions[p.from] ?? p.place) : p.place;
    if (!at || (!p.request && !(p.kind === 'report' && (p.place?.source === 'pinned' || p.media || p.view)))) return [];
    const author = participants.find((q) => q.id === p.from)?.name ?? '';
    const label = p.request ? `${p.request.type === 'look' ? 'Look here' : 'Stay on'} · ${author}` : author;
    return [{ id: p.id, request: Boolean(p.request), urgent: p.urgent, latitude: at.latitude, longitude: at.longitude, label }];
  });

  const waitingUrgent = posts
    .filter(
      (p) =>
        p.urgent &&
        p.from !== myself.id &&
        !p.receipts[myself.id]?.ackAt &&
        !dismissed.includes(p.id) &&
        (p.recipients.includes(myself.id) || now - p.at < URGENT_FOR_MS),
    )
    .sort((a, b) => a.at - b.at);
  const ack = (id: string) => {
    const ids = bug('ack-all') ? [id, ...waitingUrgent.map((p) => p.id)] : [id];
    setDismissed((d) => [...d, ...ids]);
    emit(BOARD_EVENTS.RECEIPT, { ids, kind: 'ack' });
  };

  /** Changes to the rules on the ground that happened while this page was open. */
  const changedMarks = markers.filter(
    (m) =>
      m.updatedBy !== myself.id &&
      m.updatedAt > openedAt &&
      (m.kind === 'nogo' || m.kind === 'boundary' || m.assignedTo.includes(myself.id)) &&
      !dismissed.includes(`${m.id}:${m.version}`),
  );
  const openRequests = myself.isOwner || myself.role === 'operator' ? posts.filter((p) => p.request?.status === 'open' && p.from !== myself.id) : [];
  const liveOthers = board.cameras.filter((id) => id !== myself.id);

  const inGroup = (test: (at: { latitude: number; longitude: number }) => boolean) =>
    people.filter((p) => p.participant.id !== myself.id && p.position && test(p.position)).map((p) => p.participant.id);
  const groups: NearbyGroup[] = [
    { label: 'In the incident area', ids: inGroup((at) => distanceM(incident.location, at) <= incident.radiusM) },
    ...markers
      .filter((m) => !m.removed)
      .slice(0, 6)
      .map((m) => ({ label: `Within 100 m of ${m.label}`, ids: inGroup((at) => distanceM(centreOf(m.points), at) <= 100) })),
  ].filter((g) => g.ids.length > 0);

  const toTop = () => window.scrollTo({ top: 0, behavior: 'smooth' });
  const openTab = (next: Tab) => {
    setTab(next);
    // On a phone the panel is below the map.
    if (window.innerWidth <= 800) setTimeout(() => sideRef.current?.scrollIntoView({ behavior: 'smooth' }), 0);
  };
  const compose = (next: Omit<ComposerSeed, 'seq'>) => {
    setSeed({ ...next, seq: Date.now() });
    openTab('messages');
  };
  const startPin = () => {
    setDraft(null);
    setPicking('pin');
    toTop();
  };

  const sendPost = (next: PostDraft, media: LocalMedia | undefined) => {
    const summary = next.text || (next.requestType ? 'Request to the drone team' : media ? 'Attachment' : 'Report');
    useBoard.getState().queue({ id: next.id, event: BOARD_EVENTS.SEND, body: next, summary, media, createdAt: Date.now(), offline: link !== 'connected' });
  };
  const shareView = (view: ViewSnapshot, photo: string) => compose({ view, photo });

  const saveMark = (next: Draft) => {
    const { naming: _, ...body } = next;
    useBoard.getState().queue({ id: `${next.id}:${next.baseVersion ?? 0}`, event: BOARD_EVENTS.SAVE_MARKER, body, summary: `Mark “${next.label}”`, createdAt: Date.now() });
    setDraft(null);
  };
  const editMark = (m: Marker, redraw: boolean) => {
    setPicking(null);
    const assignedTo = bug('edit-unassigns') ? [] : m.assignedTo;
    setDraft({ id: m.id, kind: m.kind, label: m.label, note: m.note, assignedTo, baseVersion: m.version, points: redraw ? [] : m.points, naming: !redraw });
    toTop();
  };
  const removeMark = (m: Marker) => {
    if (!window.confirm(`Remove “${m.label}” for everyone?`)) return;
    useBoard.getState().queue({ id: `${m.id}:remove`, event: BOARD_EVENTS.REMOVE_MARKER, body: m.id, summary: `Remove “${m.label}”`, createdAt: Date.now() });
  };
  const answer = (id: string, status: RequestStatus, droneId?: string) => show(act(BOARD_EVENTS.REQUEST_STATUS, { id, status, droneId }));
  const showPost = (p: Post) => p.place && (goTo(p.place), toTop());

  const pick = (latitude: number, longitude: number) => {
    if (draft && !draft.naming) return setDraft(addPoint(draft, [latitude, longitude]));
    if (picking === 'pin') {
      setPinned({ latitude, longitude });
      openTab('messages');
    }
    if (picking === 'me') me.placeAt(latitude, longitude);
    if (picking === 'area') show(act(INCIDENT_EVENTS.SET_AREA, { latitude, longitude, radiusM: incident.radiusM }));
    setPicking(null);
  };

  const leave = async () => {
    if (!window.confirm('Leave this incident?')) return;
    const result = await act(INCIDENT_EVENTS.LEAVE);
    if (!result.ok) return setError(result.error ?? 'failed');
    me.toggle(false);
    sessions.forget(incidentId);
    setLeft(true);
  };

  const end = () => window.confirm('End the incident for everyone?') && show(act(INCIDENT_EVENTS.END));

  const areaChanged = seenArea !== null && incident.areaVersion > seenArea;

  return (
    <div className="incident">
      <header className="incident-top">
        <div>
          <strong>{incident.title}</strong>
          <span className="pill pill-in_flight">active</span>
          <span data-testid="incident-timer">{duration(now - incident.startedAt)}</span>
        </div>
        <span className={`badge badge-${offline ? 'reconnecting' : 'connected'}`} data-testid="incident-link">
          {offline ? 'reconnecting' : 'connected'}
        </span>
      </header>

      {offline && (
        <div className="banner" role="alert">
          You are disconnected. What you see may be out of date.
        </div>
      )}
      {!offline && !sourceConnected && (
        <div className="banner" role="alert">
          Drone data source disconnected. Drone values are the last known ones.
        </div>
      )}
      {areaChanged && (
        <div className="banner banner-area" role="alert" data-testid="area-changed">
          The affected area changed (version {incident.areaVersion}). The old boundary no longer applies.
          <button
            onClick={() => {
              setSeenArea(incident.areaVersion);
              goTo(incident.location);
            }}
          >
            Show me
          </button>
        </div>
      )}
      {changedMarks.map((m) => (
        <div key={`${m.id}:${m.version}`} className="banner banner-area" role="alert" data-testid="mark-changed">
          {m.removed
            ? `“${m.label}” was removed. It no longer applies.`
            : m.assignedTo.includes(myself.id) && m.kind === 'sector'
              ? `Search sector “${m.label}” is yours.`
              : `${MARKER_KINDS[m.kind].name} “${m.label}” ${m.version > 1 ? 'changed. The old one no longer applies.' : 'was added.'}`}
          <button
            onClick={() => {
              setDismissed((d) => [...d, `${m.id}:${m.version}`]);
              goTo(centreOf(m.points));
            }}
          >
            Show me
          </button>
        </div>
      ))}
      {openRequests.length > 0 && tab !== 'messages' && (
        <div className="banner banner-area" role="alert" data-testid="request-banner">
          {openRequests.length} request{openRequests.length > 1 ? 's' : ''} for the drone team waiting.
          <button onClick={() => openTab('messages')}>Answer</button>
        </div>
      )}
      {liveOthers.length > 0 && tab !== 'messages' && (
        <div className="banner banner-live" role="status" data-testid="camera-banner">
          {participants.find((p) => p.id === liveOthers[0])?.name} is sharing live video.
          <button onClick={() => openTab('messages')}>Watch</button>
        </div>
      )}
      {catchingUp && board.loaded && (
        <CatchUp
          incident={incident}
          participants={participants}
          markers={markers}
          posts={posts}
          drones={drones.map((d) => ({ id: d.id, name: d.name, status: (telemetry[`${d.id}/flight_status`]?.payload as { flight_status?: string } | undefined)?.flight_status ?? 'unknown' }))}
          token={session.sessionToken}
          now={now}
          onClose={() => {
            localStorage.setItem(briefedKey, '1');
            setCatchingUp(false);
          }}
        />
      )}
      <UrgentOverlay
        waiting={waitingUrgent}
        participants={participants}
        meId={myself.id}
        now={now}
        myPosition={myPosition}
        onAck={(p) => ack(p.id)}
        onShow={(p) => {
          ack(p.id);
          showPost(p);
        }}
      />
      {error && (
        <div className="banner" role="alert">
          {error} <button onClick={() => setError('')}>Dismiss</button>
        </div>
      )}

      <main className="incident-main">
        <div className="incident-mapwrap">
          <IncidentMap
            area={incident}
            drones={mapDrones}
            docks={docks}
            people={mapPeople}
            focus={focus}
            picking={picking !== null || (draft !== null && !draft.naming)}
            onPick={pick}
            marks={marks}
            pins={pins}
            drawing={draft ? { shape: shapeOf(draft.kind), points: draft.points } : null}
            pinned={pinned}
            onSelectMark={(id) => {
              setSelectedMark(id);
              openTab('places');
            }}
            onSelectPin={() => openTab('messages')}
            onSelectDrone={(id) => {
              setChosen(id);
              setTab('drones');
            }}
          />
          {picking && (
            <div className="map-hint">
              {picking === 'me' ? 'Tap where you are' : picking === 'pin' ? 'Tap the place you mean' : 'Tap the new centre of the area'}{' '}
              <button onClick={() => setPicking(null)}>Cancel</button>
            </div>
          )}
          {draft && <MarkTool draft={draft} participants={participants} onChange={setDraft} onSave={saveMark} />}
          <div className="location-bar">
            <button
              className="btn-primary"
              onClick={() => {
                setPicking(null);
                setDraft({ id: newId(), kind: 'hazard', label: '', points: [], naming: false });
              }}
              data-testid="mark"
            >
              Mark
            </button>
            <button className="btn-primary" onClick={() => compose({})} data-testid="report">
              Report
            </button>
            <button
              className="btn-primary"
              onClick={() => {
                // Stay on the map: the next step is to tap the place.
                setSeed({ requestType: 'look', seq: Date.now() });
                setTab('messages');
                startPin();
              }}
              data-testid="ask-drone"
            >
              Ask drone
            </button>
            <button className={me.sharing ? 'btn-primary' : 'btn-secondary'} aria-pressed={me.sharing} onClick={() => me.toggle(!me.sharing)} data-testid="share-location">
              {me.sharing ? 'Sharing my location' : 'Share my location'}
            </button>
            <button className="btn-secondary" onClick={() => setPicking('me')} data-testid="place-me">
              Place me
            </button>
            <button className="btn-secondary" onClick={showAll} data-testid="show-all">
              Show all
            </button>
            {me.problem && <span className="error">{me.problem}</span>}
          </div>
        </div>

        <aside className="incident-side" ref={sideRef}>
          <nav className="tabs" role="tablist">
            {TABS.map(([t, name]) => (
              <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)} data-testid={`tab-${t}`}>
                {name}
                {t === 'drones' && ` (${drones.length})`}
                {t === 'people' && ` (${participants.filter((p) => p.status !== 'left').length})`}
                {t === 'messages' && unread > 0 && (
                  <span className="unread" data-testid="unread">
                    {unread}
                  </span>
                )}
              </button>
            ))}
          </nav>

          <div className={`tab-body ${offline ? 'outdated' : ''}`}>
            {tab === 'drones' && (
              <>
                {drones.length === 0 && <p className="muted">No drone has been added to this incident yet.</p>}
                {drones.length > 1 && (
                  <div className="row">
                    {drones.map((d) => (
                      <button key={d.id} className={d.id === selectedId ? 'btn-primary' : 'btn-secondary'} onClick={() => setChosen(d.id)} data-testid={`drone-${d.id}`}>
                        {d.name}
                      </button>
                    ))}
                  </div>
                )}
                {selected && (
                  <DronePanel
                    key={selected.id}
                    drone={selected}
                    telemetry={telemetry}
                    alerts={alerts}
                    online={!offline}
                    sourceConnected={sourceConnected}
                    now={now}
                    token={session.sessionToken}
                    onShare={shareView}
                  />
                )}
              </>
            )}
            {/* Kept mounted so a half-written message survives a look at another tab. */}
            <div className="stack" hidden={tab !== 'messages'}>
              <Composer
                participants={participants}
                meId={myself.id}
                groups={groups}
                pinned={pinned}
                onPin={startPin}
                onClearPin={() => setPinned(null)}
                seed={seed}
                now={serverNow}
                onSend={sendPost}
              />
              {tab === 'messages' && (
                <>
                  <Cameras camera={camera} cameras={board.cameras} participants={participants} meId={myself.id} token={session.sessionToken} online={!offline} />
                  <Feed
                    posts={posts}
                    pending={board.outbox}
                    participants={participants}
                    me={myself}
                    token={session.sessionToken}
                    now={now}
                    myPosition={myPosition}
                    drones={drones}
                    seenBy={seenBy}
                    onShow={(at) => {
                      goTo(at);
                      toTop();
                    }}
                    onAck={ack}
                    onRequest={answer}
                    onDiscard={(id) => useBoard.getState().remove(id)}
                  />
                </>
              )}
            </div>
            {tab === 'places' && (
              <MarkList
                markers={markers}
                participants={participants}
                me={myself}
                now={now}
                myPosition={myPosition}
                selected={selectedMark}
                seenBy={seenBy}
                onShow={(m) => {
                  goTo(centreOf(m.points));
                  toTop();
                }}
                onEdit={editMark}
                onRemove={removeMark}
              />
            )}
            {tab === 'people' && <PeoplePanel people={people} meId={myself.id} offline={offline} now={now} onFocus={goTo} />}
            {tab === 'incident' && (
              <SetupPanel
                incident={incident}
                participants={participants}
                me={myself}
                droneIds={snapshot.droneIds}
                fleet={fleet}
                invite={invite}
                offline={offline}
                now={now}
                onRadius={(radiusM) => show(act(INCIDENT_EVENTS.SET_AREA, { ...incident.location, radiusM }))}
                onMoveArea={() => setPicking('area')}
                onDrone={(droneId, included) => show(act(INCIDENT_EVENTS.SET_DRONE, { droneId, included }))}
                onLeave={() => void leave()}
                onEnd={end}
                onHandover={(to, note) => show(act(HANDOVER_EVENTS.HANDOVER, { to, note }))}
                onCatchUp={() => setCatchingUp(true)}
              />
            )}
          </div>
        </aside>
      </main>
    </div>
  );
}
