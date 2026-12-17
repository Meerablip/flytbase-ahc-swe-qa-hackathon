# Build guide: what exists, where to find it, and what comes next

Status as of 17 December 2026. Words used here:

- **Done** means built and checked in a browser on this computer. Phones were imitated with a narrow window; no real phone was used.
- **Partly** means it works with a gap, which is described.
- **Planned** means not built yet.

**The short version:** the product and the testing system are built. The bugs, the bug button, the design document and the video are not started.

---

## 1. Open the app

In the project folder:

```bash
docker compose up --build -d
```

| What | Address | Key |
|---|---|---|
| Cockpit (the drone team's screen) | http://localhost:4010 | `flytbase-ops` |
| Past incidents (records) | http://localhost:4010/review | `flytbase-ops` |
| Control panel (fly drones, break things) | http://localhost:4000/dashboard | `flytbase-ops` |

To see two people at once:

1. **Window A:** open the cockpit, enter the key, click **Start incident** (top right), type a title and your name.
2. In window A, open the **Incident** tab and copy the invite link.
3. **Window B:** open a *private* window, paste the link, type a name, pick a role, click **Join**.

Use a private window, because two normal tabs share the same sign-in.

---

## 2. The screens

### Cockpit (`/`)

| On screen | What it is |
|---|---|
| **Start incident** (top bar) | New. Creates an incident. If a drone is selected, it is included and the incident is placed at its dock |
| **Past incidents** (top bar) | New. List of records |
| **Control panel →** (top bar) | Existing link |
| Drone list, map, readings, video | Existing starter screen, now behind the operator key |

### Join page (`/join/...`)

Name, role, **Join**. Roles: operator, commander, fire, police, medical, utility, site, management.

### Incident screen (`/incident/...`)

```
+----------------------------------------------------------+
| Title · active · timer                    connected      |  top bar
+------------------------------------+---------------------+
|                                    | Drones | Messages | |
|               MAP                  | Places | People   | |  tabs
|                                    | Incident            |
|                                    |                     |
+------------------------------------+  (tab contents)     |
| Mark  Report  Ask drone            |                     |
| Share my location  Place me        |                     |
| Show all                           |                     |
+------------------------------------+---------------------+
```

On a phone the tabs sit below the map instead of beside it.

| Where | What you can do there |
|---|---|
| **Map** | See the affected area, drones, their view direction, docks, people and their trails, marks and pinned places |
| Buttons under the map | Mark, report, ask the drone team, share or place your location, show everything |
| **Drones** tab | Video and everything about one drone |
| **Messages** tab | Write, send, read; live phone cameras |
| **Places** tab | List of everything marked |
| **People** tab | Who is here and where |
| **Incident** tab | Summary so far, affected area, drones included, invite, shift change, end or leave |

### Review screen (`/review/...`)

Summary table at the top, replay map on the left, searchable timeline on the right.

---

## 3. Every feature

Paths starting `incident/` mean `frontend/src/incident/`; `pages/` means `frontend/src/pages/`; `server/` means `backend/src/incident/`.

### 3.1 Starting, joining, leaving, ending

| Feature | Where in the app | How to check | File |
|---|---|---|---|
| Start an incident | Cockpit, top bar | Click **Start incident** | `components/StartIncident.tsx` |
| Operator key | Cockpit, control panel, records | Open the cockpit in a private window; it asks | `components/OperatorGate.tsx`, `backend/src/auth.ts` |
| Invite link, QR code, **Copy link** | Incident tab | Scan or copy | `incident/components/SetupPanel.tsx` |
| Warning that a `localhost` link only works here | Under the QR code | Visible on this computer | same |
| Join with name and role, no account | Join page | Window B | `pages/JoinPage.tsx` |
| Double-clicking **Join** adds you once | Join page | Double-click it | `server/store.ts` |
| Refreshing keeps you in; reopening the link does not add you again | Any | Refresh window B | `incident/session.ts` |
| Who joined, left, connected, disconnected | People tab | Close window B | `incident/components/PeoplePanel.tsx` |
| Leave | Incident tab, **Leave incident** | In window B | `SetupPanel.tsx` |
| End for everyone | Incident tab, **End incident** | In window A. B loses data and video | `server/store.ts`, `server/videoAccess.ts` |
| Status and running time | Top bar | Watch the timer | `pages/IncidentPage.tsx` |

### 3.2 The live map

| Feature | Where | How to check | File |
|---|---|---|---|
| 2D map of the incident | Incident screen | Opens with the incident | `incident/components/IncidentMap.tsx` |
| Affected area with version number | Map, Incident tab | **Set radius** or **Move on map** | `SetupPanel.tsx` |
| Banner when the area changes, with **Show me** | Top of others' screens | Change the radius in A, look at B | `IncidentPage.tsx` |
| Share your GPS position | **Share my location** | Allow location (needs localhost or HTTPS) | `incident/useMyPosition.ts` |
| Place yourself by tapping | **Place me** | Tap the map; it is labelled "placed on map" | same |
| Trails behind moving people | Map | Place yourself a few times | `IncidentMap.tsx` |
| Distance from incident, "in area" tag | People tab | Place yourself inside the circle | `PeoplePanel.tsx` |
| "Not moved" flag after 10 minutes | People tab, map | Set `STILL_AFTER_SECONDS` lower to see it sooner | `PeoplePanel.tsx` |
| Head count: connected and inside the area | People tab, top line | | `PeoplePanel.tsx` |
| **Show all** | Under the map | Zooms to everything | `IncidentPage.tsx` |

### 3.3 Drones

| Feature | Where | How to check | File |
|---|---|---|---|
| Choose which drones are in the incident (owner) | Incident tab | Tick **Drone 2** | `SetupPanel.tsx` |
| Drone on the map with its view direction | Map | Take off from the control panel | `incident/geo.ts` |
| State, battery, height, speed, distance from dock, heading | Drones tab | | `incident/components/DronePanel.tsx` |
| Live video | Drones tab | Start video on the control panel if it is off | `incident/components/VideoView.tsx` |
| **Everything this drone reports**, including fields the app has never seen | Drones tab, bottom | Send an extra field (below) | `incident/format.ts` |
| Warnings | Drones tab | Take off and land | `DronePanel.tsx` |
| "Expect to lose this view" at low battery | Drones tab | Fly until 25 % | `DronePanel.tsx` |
| "Drone is landing", "removed from the fleet" | Drones tab | Land or remove it | `DronePanel.tsx` |
| **Share this view** (a frame with position, direction and time) | Under the video | Click it, then send | `incident/media.ts` |

To send a field the app does not know, run this in Git Bash:

```bash
curl -X POST localhost:4000/api/control/telemetry -H "content-type: application/json" -H "x-operator-key: flytbase-ops" -d "{\"deviceId\":\"drone-1\",\"attribute\":\"gas_sensor\",\"fields\":{\"methane_ppm\":12}}"
```

### 3.4 Old information is never shown as live

Every live item says one of: **Live, Delayed, Stale, Disconnected, Unavailable.**

| Item | Live | Delayed | Stale |
|---|---|---|---|
| Drone readings | updated within 2.5 s | a gap of 2.5 to 5 s, or arriving 1.5 s late | nothing for over 5 s |
| Person's position | within 5 s | 5 to 10 s, or arriving 3 s late | over 10 s |
| Video | frames within 1 s | a 1 to 2 s gap | no new frame for 2 s |

| Feature | How to check |
|---|---|
| Label and age on drones, fields, video and people | Control panel → **Faults** → **Drop telemetry** 100 % |
| "OLD PICTURE · last frame … ago" over frozen video | **Faults** → **Freeze** |
| "You are disconnected" banner and dimmed panel | Take the window offline |
| "Drone data source disconnected" banner | **Faults** → **Simulator offline** |

Rules live in `protocol/src/index.ts` (`freshness`).

### 3.5 Talking and sharing

| Feature | Where | How to check | File |
|---|---|---|---|
| Message everyone | Messages tab | Send from B | `incident/components/Composer.tsx` |
| Message chosen people | **To chosen people** | Tick a name | same |
| One-tap groups: in the area, within 100 m of a mark, all of a role | Same | Appear when they apply | same |
| Quick messages: Pull back now, Hold position, All clear, Copy, Need help | Composer | Tap one | same |
| **Urgent**: full-screen red alert with **Acknowledge** | Other people's screens | Send urgent from A | `incident/components/UrgentOverlay.tsx` |
| Phone vibrates and reads the urgent message aloud | Same | Not verified on a device | same |
| Recent urgent orders (last 15 minutes) shown to newcomers | On joining | Join after sending one | `IncidentPage.tsx` |
| Who received and who acknowledged | Under your own message | Acknowledge in B | `incident/components/Feed.tsx` |
| Unread count | Messages tab label | | `IncidentPage.tsx` |
| Photo (shrunk before sending) | **Photo** | Attach any image | `incident/media.ts` |
| Voice note, up to 60 s | **Voice note** | Needs a microphone; not listened to yet | `Composer.tsx` |
| Pin a place to a message | **Pin a place** | Tap the map | `Composer.tsx` |
| **Show on map**, direction and distance from you, "in view of Drone 1 now" | On each post | | `Feed.tsx` |
| Live video from your own phone camera | Messages tab | **Share live video from my camera**; needs a real camera | `incident/whip.ts`, `components/Cameras.tsx` |
| Waits while offline, then sends once | Automatic | Go offline, send, reconnect | `incident/boardStore.ts` |
| "Written … before it could be sent", **Discard** | On the post | Same test | `Feed.tsx` |
| Private messages stay private | Server | A third person does not see them | `server/board.ts` |

### 3.6 Pointing at places

| Feature | How to check | File |
|---|---|---|
| Hazard, person, staging point, note (a spot) | **Mark**, choose, tap | `incident/components/Marks.tsx` |
| Do-not-cross line, route (a line) | Tap points, **Next** | same |
| No-go zone, search sector, area (a shape) | Tap three or more corners | same |
| Name, note, assign to people | The form after drawing | same |
| **Rename, Redraw, Remove**, with version numbers | Places tab (author, owner or commander) | same |
| Removed marks stay listed as "no longer applies" | Places tab | same |
| Banner when a line or zone changes or a sector is yours | Other screens | `IncidentPage.tsx` |
| Warning when someone enters a no-go zone or crosses a line | Draw around B's position | `server/board.ts` |

### 3.7 Asking the drone team

| Feature | How to check |
|---|---|
| **Look here** (with a place) | B: **Ask drone**, tap, send |
| **Stay on me** (the pin follows you) | Composer → **Ask drone team: stay on me** |
| **Accept, Decline, Done**, with a chosen drone | A: Messages tab (owner or operator role) |
| Banner for waiting requests | A, when on another tab |

The app never flies a drone. It passes the request to a person.

### 3.8 Late joiners, shift change, history

| Feature | Where | How to check | File |
|---|---|---|---|
| "What has happened so far" | Appears once if you join over a minute in; reopen from the Incident tab | Join late | `incident/components/CatchUp.tsx` |
| Shift change: hand over role (and ownership) with a note | Incident tab | Choose a person, **Hand over** | `SetupPanel.tsx`, `server/socket.ts` |
| Sectors assigned to you move to your successor | Automatic | | `server/socket.ts` |
| Record of everything, kept after restart | Server | `docker compose restart backend` | `server/store.ts` |
| List of past incidents | `/review` | | `pages/ReviewListPage.tsx` |
| Start, end, length, who took part, when, how often they dropped | Record, top | | `pages/ReviewPage.tsx` |
| Replay with time slider, play and speeds | Record, left | **Play** | `incident/replay.ts` |
| "What did this person have?" including while cut off | The viewer list next to the slider | Pick a name | `replay.ts` |
| Who got a message or change, and when | Click it in the timeline | | `ReviewPage.tsx` |
| Filters, key moments only, search | Record, right | Type "roof" | `ReviewPage.tsx` |
| Photos and voice notes in the record | Click the entry | | `server/reviewRouter.ts` |
| **Print report**, **Download record** | Record, top | | `ReviewPage.tsx` |
| Read only, sealed, "Record intact" or "damaged" | Record, top | | `server/store.ts` |
| Participants cannot open it | Server | Needs the operator key | `server/reviewRouter.ts` |

---

## 4. Changes to the starter code

| Change | Why | File |
|---|---|---|
| Operator key on the cockpit, control panel, sockets and control API | Outsiders must not reach the operator's fleet | `backend/src/auth.ts`, `backend/public/dashboard.html` |
| Every video viewer and publisher is checked by the backend | Video must stop when access stops | `video/mediamtx.yml`, `server/videoAccess.ts` |
| Video player judges "live" by frames that reach the screen | A frozen picture must not say live | `frontend/src/components/whep.ts` |
| Short connection heartbeat (2 s ping, 3 s timeout) | Show a dropped person quickly | `backend/src/socket/server.ts` |
| Simulator sends a time with each message, camera direction, optional extra fields | Freshness, view direction, unknown fields | `simulator/src/` |
| Saved data volume in Docker | Records survive restarts | `docker-compose.yml` |
| The 3D map library (Cesium) loads only on the cockpit | Lighter incident pages | `frontend/vite.config.ts` |
| Shared types for incidents | One definition for all parts | `protocol/src/index.ts` |
| A `qa` service in Docker and a **Testing** link in the cockpit | The testing system starts with the app | `docker-compose.yml`, `pages/CockpitPage.tsx` |

New settings: `OPERATOR_KEY`, `STILL_AFTER_SECONDS`, `DATA_DIR`, `VIDEO_AUTH_URL` (see `.env.example`).

---

## 5. Problems found while building, and workarounds

Real faults in our own app, found and fixed. These are good material for the design document.

| Problem | Fix |
|---|---|
| A black video was labelled **Live** | The player now counts frames on screen |
| The map spilled over the side panel after **Place me** (you spotted it) | Stopped React overwriting the map's styling |
| A camera said it was live while sending nothing | It waits for real frames and says so |
| Everyone appeared to "reconnect" right after joining | Only a real return is called that |
| Two map pin images failed to load in the production build | Fixed |
| **The incident owner could read private messages between others**, once the recipient's device confirmed delivery. **Found by the testing system**, cut down to 5 steps | Delivery receipts of private posts no longer go to the owner |

Worked around:

| Issue | Workaround |
|---|---|
| The test browser's camera gives no picture | Tests draw a picture to stand in for it |
| Taking one test browser offline also stalled the others | The offline person runs in a separate browser |
| Ordinary ID generation fails on plain network addresses | IDs are built another way |
| The starter's 3D terrain token is rejected | Cockpit falls back to a flat map (already so in the starter) |

---

## 6. Requirements

### Product requirements (§7 and §8)

| Requirement | Meaning | Status |
|---|---|---|
| FR-1.1 | Start an incident | Done |
| FR-1.2 | Secure invite to pass on | Done. The link cannot be revoked while the incident runs |
| FR-1.3 | Join with no account or install | Done |
| FR-1.4 | See joined, left, connected, disconnected | Done |
| FR-1.5 | Owner ends it; access stops | Done |
| FR-1.6 | Access covers one incident only | Done |
| FR-2.1 | Status and running time | Done |
| FR-2.2 | Where each person is | Done. GPS on a real phone needs HTTPS |
| FR-2.3 | Where drones are and what they see | Done |
| FR-2.4 | Incident location and its changes | Done |
| FR-3.1 | Drones through the common interface | Done |
| FR-3.2 | Everything about a drone together, with freshness | Done |
| FR-3.3 | Handles unknown readings | Done |
| FR-4.1 | Share what you see | Done. Voice and camera not tried on real devices |
| FR-4.2 | Message everyone or particular people | Done |
| FR-4.3 | Point at places, areas, things | Done |
| FR-4.4 | Shared items keep their context | Done |
| FR-5.1 | Late joiners can understand | Done |
| FR-5.2 | Full review after the end | Done |
| FR-5.3 | Closed history is read only | Done |
| 8.1 | Five freshness states | Done on incident screens. Video running behind cannot be detected, and the starter cockpit's readings panel has no labels |
| 8.2 | Phones, tablets, desktops | Partly. Imitated phone and desktop checked; tablet and real devices not |
| 8.3 | Weak networks | Partly. Reconnects and sends later. No low-data mode, and the heartbeat may be too strict |
| 8.4 | Hard-to-guess, limited access | Done. Change the default key and add HTTPS before real use |
| 8.5 | Ordered, timestamped, uneditable record | Done. Tampering is detected; someone with the server's disk could still alter files |

### The moments in §6

| Group | Moments | Status |
|---|---|---|
| 6.1 Where everyone is | Pilot sees crews, head count, view direction | Done |
| | Searcher stops moving | Partly: flagged on screen, no alert is pushed |
| 6.2 Same thing | Which tank, line, growing area, staging, sectors | Done |
| 6.3 Sharing | Sightings, person on roof, site knowledge, inside view, water | Done; live inside view needs HTTPS on a phone |
| 6.4 Talking | Everyone, one, group, did it arrive | Done |
| | Hands full | Done on screen; vibration and speech unverified |
| 6.5 Drone team | Look here, stay on us, either drone | Done |
| 6.6 Trust | Old data, frozen picture, low battery, silent person | Done |
| 6.7 Coming and going | New organisation, late arrival, shift change, leaving, closing | Done |
| 6.8 Looking back | One week later, disputed order, training replay | Done |

### The rest of the assignment

| Item | Status |
|---|---|
| Testing system | Built. Not yet proven against switchable bugs |
| Bugs that can be switched on and off | Planned |
| Design document, two pages | Planned |
| Video, ten minutes, your own voice | Planned (you record it) |

### Checks so far

- **71 code tests**, in the project: `npm test`.
- **87 browser checks** passed, but their scripts are temporary files outside the project. They are not the testing system, and will need rewriting into it.

---

## 7. The testing system (built)

### Open it

http://localhost:4200, or **Testing** in the cockpit's top bar. It starts with the app and runs by itself; there is nothing to type.

| On the page | Meaning |
|---|---|
| Healthy / Possible problem / Broken | The verdict now |
| Area tiles | How many checks passed or failed in each |
| Robot users, live | Their screens as they work |
| Problems found | What broke, the steps to repeat it, a screenshot |
| Pause, Deep check, Download report | Controls |

### How it works

Five robot users (owner, commander, fire, police, a late medic) live a short incident in real browsers: join, share location, message, mark, lose signal, refresh, watch drones, leave, hand over, end. The order is random each round, favouring what has been tried least. Then the record is checked. No AI.

A referee compares every screen with what the robots did, what the simulator says is true, and what the other screens show. The rules come from the requirements, not from the code.

A failure is replayed to confirm it, then cut down to the fewest steps.

Details and limits: `qa/README.md`.

### Result so far

- With nothing deliberately broken it reports **Healthy**.
- It found one real privacy fault in our own app (section 5). Report: `qa/evidence/`.
- False alarms it raised while being built were mistakes in the tester, and are fixed.

---

## 8. Plan: the bugs and the bugs button (planned, nothing built)

### Where the button will be

- A new **Bugs** section on the control panel (http://localhost:4000/dashboard), under **Faults**.
- A **Bugs** link in the cockpit's top bar that opens it.

| Button | Effect |
|---|---|
| One switch per bug | Turn that bug on or off |
| **Surprise me** | Turns on a random bug and keeps its name hidden until you click **Reveal** |
| **All off** | Back to healthy |

Today the control panel only has **Faults**. Faults imitate bad conditions (lost data, frozen video). Bugs are different: each one switches on a piece of **wrong code** inside our product.

### How a bug will be introduced

1. Each bug is a small, real mistake next to the correct code, chosen by a switch.
2. The server holds the switches (`/api/bugs`, operator key).
3. The product reads them. The testing system never does, and a check will confirm `qa/` contains no call to them.
4. All switches start off, and off again after a restart.

### The bugs

| # | What a user would see | How it is broken | How the tester notices | Level |
|---|---|---|---|---|
| 1 | Double-click Join adds you twice | Repeat protection off | Same name twice in People | 1 |
| 2 | A reconnect duplicates messages | Duplicate check off | Message count per person | 3 |
| 3 | A drone jumps back to an old position | Order check off | Position goes backwards under delay | 2 |
| 4 | Switching drones changes the name, not the video | Old stream kept | Video fingerprint | 2 |
| 5 | Frozen video still says Live | Frame check off | Pixels still, label says Live | 2 |
| 6 | Video still plays after the incident ends | Cut-off skipped | Old viewer keeps receiving | 3 |
| 7 | A changed zone never reaches someone who was offline | No resend on reconnect | Versions differ between people | 3 |
| 8 | The record names the wrong person | Wrong author saved | Record against the tester's diary | 3 |
| 9 (suggested) | On a phone, **Acknowledge** is off screen | Layout mistake | Button cannot be tapped | 1 |

### Catching bugs it was not built for

The tester checks rules, not bugs, so it should notice other breakage. To prove it: after the tester is finished, a few **unseen bugs** are written by someone who has not seen its checks (you, or a fresh agent session). The report states which were caught and which were missed.

---

## 9. Order of what is left

1. Bug switches and the button.
2. Run the testing system against each bug, and fix what it misses.
3. Unseen-bug check.
4. Weak-network polish (low-data mode, gentler heartbeat).
5. Design document, then your video.

If time runs short, drop 4 first, never the bugs or the document.
