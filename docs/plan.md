# Live Incident Response: design and rules

Status: approved. Phases 1 to 4 are built and checked in the browser (devices emulated, not real phones).
Change from the first design: incident pages use a light 2D map (Leaflet); the operator cockpit keeps Cesium.

## 1. Architecture

Built inside the existing app, reusing the map, video and socket code.

- **Incident gateway** (`backend/src/incident/`): a new socket.io namespace `/incident`. It forwards only what belongs to that incident and stamps every item with a server time and sequence number.
- **Record:** one append-only JSONL file per incident, hash-chained and sealed on end. Survives restarts.
- **Access:** random invite token, a separate session token per participant, an operator key for the cockpit, dashboard and control API. Video is authorised by the backend; ending an incident also closes open video sessions.
- **Client:** join, incident (desktop and phone layouts) and review pages. Unsent actions wait in an outbox with unique ids, so retries never duplicate.
- **Simulator:** adds a send time to every message, plus optional extra telemetry fields and camera direction.

## 2. Freshness (one definition, used everywhere)

| State | Drone telemetry | Participant position |
|---|---|---|
| Live | updated within 2.5 s, lag under 1.5 s | updated within 5 s |
| Delayed | updating, lag 1.5 s or more, or a gap of 2.5 to 5 s | 5 to 10 s |
| Stale | nothing for over 5 s | over 10 s |
| Disconnected | source or viewer connection lost | same |
| Unavailable | never reported, or removed | location not shared |

Video is Live only while frames advance; no new frame for 2 s means Stale.

## 3. Requirement coverage

| Requirement | What we build |
|---|---|
| FR-1.1, 1.2, 1.3 | Start incident, share link and QR code, name and role join in the browser |
| FR-1.4 | Roster: joined, left, connected, disconnected |
| FR-1.5, 1.6, 8.4 | Owner ends incident; data and video limited to that incident |
| FR-2.1, 2.4 | Status, timer, incident location and area with versions |
| FR-2.2 | Participant positions (device GPS or simulated), trails, "not moving" flag |
| FR-2.3 | Drone positions, live video, view cone showing where it faces |
| FR-3.1, 3.2 | One drone panel: state, telemetry, video, warnings, each with freshness; "about to return" warning |
| FR-3.3 | Fields rendered from whatever arrives, unknown ones included |
| FR-4.1 | Observations with text, photo, voice note or live phone camera |
| FR-4.2 | Everyone, group or one person; urgent full-screen orders; received and acknowledged receipts |
| FR-4.3 | Points, lines, areas, no-go zones (breach alerts), staging points, assigned search sectors |
| FR-4.4 | Each item keeps its author, time, place and drone view snapshot |
| Section 6.5 | "Look here" and "stay on us" requests tied to a place; the operator accepts or declines |
| Section 6.7 | Late-joiner summary, ownership handover |
| FR-5.1, 5.2, 5.3, 8.5 | Timeline, map replay with time slider, who received what, read-only report |
| 8.1 | Section 2 above |
| 8.2 | Phone, tablet and desktop layouts; large one-tap actions |
| 8.3 | Auto reconnect and catch-up; low-data mode drops video first and orders last |

## 4. Testing system (`qa/`)

The tester uses the product through real browser sessions (owner, commander on a phone, field crew, outsider). It never reads the bug switches or source code.

Rules that must always hold:
1. The screen matches the simulator's data.
2. Old or disconnected information never looks live.
3. All participants converge to the same picture within 3 s.
4. Every message and marker arrives exactly once, in order.
5. Outsiders, leavers and ended incidents receive nothing, video included.
6. The record is complete, ordered, correctly attributed and cannot change.
7. Every core action works on a phone screen and by keyboard.
8. After a fault clears, the product recovers without losing work.

Three layers: fixed scenarios from section 6, the same scenarios under injected faults, and an AI agent exploring unusual sequences. Agent findings are saved as repeatable tests. Output is an HTML report with steps, screenshots, trace and the data at that moment.

### Coverage by category

| Level | Category | What is checked |
|---|---|---|
| 1 | Visual UI | No overlapping, clipped or unreadable screens (AI judges screenshots) |
| 1 | Responsive UI | Phone, tablet and desktop sizes |
| 1 | Functional UI | Every action does what it reports |
| 1 | End-to-end | Start, join, share, end, review |
| 2 | API and data | Screen matches server data |
| 2 | Map and geospatial | Drones, people and markers in the right place |
| 2 | Video and media | Correct feed, frames moving, honest label |
| 2 | Telemetry | Right drone, right order, stale data marked |
| 3 | Real-time and multi-user | Everyone sees the same thing, once, on time |
| 3 | State and persistence | Refresh, rejoin and restart lose nothing |
| 3 | Network and recovery | Offline, slow, dropped, recovery |
| 3 | Performance | Join time and update delay with several drones and users |
| 3 | Long-running use | Soak run watching memory and slowdown |
| 3 | Usability | A new-user agent tries tasks without instructions |
| 3 | Accessibility | Automated scan, keyboard use, contrast |
| 3 | Security and permissions | Outsiders, guessed links, ended incidents |
| 3 | Audit and history | Record complete, ordered, attributed, unchangeable |

Conditions: owner, phone commander, field crew, late joiner, outsider and reviewer; all nine starter faults plus a browser going offline or slow. Devices are emulated, not real. Long-running, usability, accessibility and performance get the lightest coverage.

### Extras that set the tester apart

Planned:
1. **Video fingerprinting:** match on-screen frames to each drone's clip, catching wrong or frozen feeds.
2. **"Who saw what, when" timeline:** every user's screen beside the server data on one clock.
3. **Requirement scorecard:** each requirement marked passed, failed or not tested.
4. **Cost and speed summary:** run time, AI calls and cost per run.

Only if time remains:

5. **One-click replay** of a failure from a saved script.
6. **Confirm before reporting:** rerun a failure and label it confirmed or intermittent.

## 5. Bugs (switched on from the control panel, one or random)

1. Double-click Join adds the person twice.
2. Reconnect duplicates messages.
3. A late old position overwrites a newer one.
4. Switching drones changes the label but not the video.
5. Frozen video stays labelled Live.
6. Ended incident still serves video.
7. A marker edit never reaches people who were disconnected.
8. The record attributes an action to the wrong person.

Separately, a few unseen bugs are written after the tester is finished, to measure what it misses.

## 6. Order of work

Each phase ends with something that runs.

1. Incidents, access, roster
2. Live picture, drones, freshness
3. Markers, messages, observations, requests
4. Record, late join, review
5. Phone layout and weak networks
6. Testing system
7. Bug button and unseen-bug check
8. Design document and video

## 7. Simplifications and risks

- Name-only join; no accounts.
- Video clips are recorded footage, so the view cone shows drone heading, not what the clip shows.
- The product never controls drones; requests go to the operator.
- Phone camera and GPS need HTTPS or localhost. Testing uses simulated location and camera.
- The starter's open cockpit becomes key-protected.
- MediaMTX video authorisation and phone camera publishing are not yet verified here.
