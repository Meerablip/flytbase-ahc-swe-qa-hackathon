# Build guide: everything that was built, how it works, and what is left

Status as of 17 December 2026. These are working notes for you: the source for the design document and the video.

**In one paragraph:** FlytBase's starter was a drone cockpit for one operator. We added **Live Incident Response** (many people share one live picture of an incident), a **testing system** that uses the running app like real people and reports what is wrong, and **15 switchable bugs** to prove the testing works. The design document and video script are drafted. What is left is listed in section 11.

## Contents

1. [Open it](#1-open-it)
2. [Product architecture](#2-product-architecture)
3. [Every product feature](#3-every-product-feature)
4. [Testing system architecture](#4-testing-system-architecture)
5. [Using the testing page](#5-using-the-testing-page)
6. [The bugs](#6-the-bugs)
7. [Results and problems found](#7-results-and-problems-found)
8. [What was done, in order](#8-what-was-done-in-order)
9. [Requirements status](#9-requirements-status)
10. [For the design document and video](#10-for-the-design-document-and-video)
11. [What is left](#11-what-is-left)
12. [A tour of the app](#12-a-tour-of-the-app-in-simple-words)
13. [Docker](#13-docker-what-it-is-and-what-we-added)
14. [Where to present it](#14-where-do-i-present-it)
15. [Everything not done, odd or missing](#15-everything-not-done-odd-or-missing)
16. [The whole story](#16-the-whole-story-start-to-end)

---

## 1. Open it

```bash
docker compose up --build -d
```

| What | Address | Operator key |
|---|---|---|
| Cockpit (the drone team) | http://localhost:4010 | `flytbase-ops` |
| Past incidents (records) | http://localhost:4010/review | `flytbase-ops` |
| Control panel: fly drones, faults, **bugs** | http://localhost:4000/dashboard | `flytbase-ops` |
| **Testing system** | http://localhost:4200 | none (this computer only) |

To be two people at once: in window A open the cockpit, click **Start incident**, open the **Incident** tab and copy the invite link. In window B (a **private** window) paste it, type a name, pick a role, **Join**.

---

## 2. Product architecture

### The parts

```
 Browsers                                   Docker
 --------                                   ------
 Cockpit, incident page,   -- socket.io -->  backend ----- socket.io ----- simulator
 join page, review page    -- HTTP ------->  (port 4000)                   (drones, docks)
        |                                        |  ^
        |                                        |  | "may this person watch?"
        |                                        v  |
        +------ WebRTC video ---------------> video server (MediaMTX + ffmpeg)

                                             backend writes one record file per incident
                                             (saved on a Docker volume)
```

| Part | Folder | What it does | Built with |
|---|---|---|---|
| Frontend | `frontend/` | Every screen people see | React, Vite, TypeScript; Cesium map (cockpit), Leaflet map (incident), Zustand |
| Backend | `backend/` | Access, live updates, messages, marks, records | Node, Express, socket.io |
| Simulator | `simulator/` | Pretend drones and docks sending data | Node |
| Video server | `video/` | Turns clips into live video; accepts phone cameras | MediaMTX, ffmpeg |
| Protocol | `protocol/` | Data shapes shared by all parts | TypeScript |

Starter code: the cockpit, control panel, simulator, video server and faults. The **incident layer** (`backend/src/incident/`, `frontend/src/incident/`, `frontend/src/pages/`) is what we added.

### How information moves

| Information | Path |
|---|---|
| Drone readings | Simulator → backend `gateway.ts` → only the incidents that include that drone → each screen, stamped with the time produced |
| Position, message, mark | Phone → backend (checked, written to the record) → the people allowed to see it |
| Photo, voice note | Uploaded over HTTP, then referenced by the message |
| Video | Browser asks the video server → the video server asks the backend if this person may watch |

### Technical approach, and why

| Decision | What it means | Why |
|---|---|---|
| Server is the single truth | Screens only show what the server confirms | Everyone ends up with the same picture |
| Record is an event log | Each change is one line, chained to the one before by a hash, then sealed | Ordered, survives restarts, tampering shows |
| Every item carries times | Screens work out Live / Delayed / Stale / Disconnected / Unavailable | Old information never looks current |
| Video is "live" only while new frames are drawn | Not just because the connection is open | A frozen picture must not look live |
| Outbox on the device | Messages and marks wait through lost signal, each with its own ID | Sent later, and only once |
| No accounts | An invite link gives a private session for one incident | Outside organisations join in seconds |
| Video checked twice | On opening, and open sessions are cut when access ends | Ending an incident really stops video |

---

## 3. Every product feature

`incident/` means `frontend/src/incident/`, `pages/` means `frontend/src/pages/`, `server/` means `backend/src/incident/`.

### Screens

| Screen | Address | For |
|---|---|---|
| Cockpit | `/` | Drone team: fleet, 2D/3D map, **Start incident**, links to Past incidents, Control panel, Bugs, Testing |
| Join | `/join/...` | Name, role, **Join** (operator, commander, fire, police, medical, utility, site, management) |
| Incident | `/incident/...` | Everyone: map, five tabs, action buttons |
| Review | `/review/...` | The record after the end |

On the incident screen the map has **Mark, Report, Ask drone, Share my location, Place me, Show all** under it, and the tabs **Drones, Messages, Places, People, Incident** beside it (below it on a phone).

### Starting, joining, leaving, ending

| Feature | What it does | Where | File |
|---|---|---|---|
| Start incident | Opens a new shared incident, with the selected drone | Cockpit top bar | `components/StartIncident.tsx` |
| Operator key | Keeps outsiders out of the drone team's screens | Cockpit, control panel, records | `backend/src/auth.ts` |
| Invite link and QR code | Lets anyone join that one incident | Incident tab | `incident/components/SetupPanel.tsx` |
| Join without account | Name and role are enough | Join page | `pages/JoinPage.tsx` |
| Safe double-click and refresh | You are never added twice, and stay signed in | Join page | `server/store.ts`, `incident/session.ts` |
| Connection status | Shows joined, left, connected, disconnected | People tab | `incident/components/PeoplePanel.tsx` |
| Leave | Removes your access | Incident tab | `SetupPanel.tsx` |
| End incident | Closes it for everyone; data and video stop | Incident tab (owner) | `server/videoAccess.ts` |
| Running time | How long it has been going | Top bar | `pages/IncidentPage.tsx` |

### Live map

| Feature | What it does | Where | File |
|---|---|---|---|
| Incident map | One picture of drones, people, places | Incident screen | `incident/components/IncidentMap.tsx` |
| Affected area | A circle with a version number | Incident tab: **Set radius**, **Move on map** | `SetupPanel.tsx` |
| Area-changed banner | Tells others the old boundary is gone | Top of screen, **Show me** | `pages/IncidentPage.tsx` |
| Share my location | Sends your GPS every 2 s (needs localhost or HTTPS) | Under the map | `incident/useMyPosition.ts` |
| Place me | Put yourself on the map by tapping | Under the map | same |
| Trails, distance, "in area" | Where people came from and how close they are | Map, People tab | `PeoplePanel.tsx` |
| "Not moved" flag | Warns when someone has been still for 10 minutes | People tab, map | `PeoplePanel.tsx` |
| Head count | Connected, and inside the area | People tab | `PeoplePanel.tsx` |
| Show all | Zooms to everything | Under the map | `IncidentPage.tsx` |

### Drones and video

| Feature | What it does | Where | File |
|---|---|---|---|
| Choose drones | Owner decides which drones others see | Incident tab | `SetupPanel.tsx` |
| Drone on map | Position and the direction its camera sees | Map | `incident/geo.ts` |
| Readings | State, battery, height, speed, distance, heading | Drones tab | `incident/components/DronePanel.tsx` |
| Live video | What the drone sees | Drones tab | `incident/components/VideoView.tsx` |
| Everything this drone reports | Shows even fields the app has never seen | Drones tab, bottom | `incident/format.ts` |
| Warnings | Drone alerts, low battery ("expect to lose this view"), landing, removed | Drones tab | `DronePanel.tsx` |
| Share this view | Sends a frame with position, direction, time | Under the video | `incident/media.ts` |

To send a field the app does not know (Git Bash):

```bash
curl -X POST localhost:4000/api/control/telemetry -H "content-type: application/json" -H "x-operator-key: flytbase-ops" -d "{\"deviceId\":\"drone-1\",\"attribute\":\"gas_sensor\",\"fields\":{\"methane_ppm\":12}}"
```

### Old information is never shown as live

| Item | Live | Delayed | Stale |
|---|---|---|---|
| Drone readings | updated within 2.5 s | gap of 2.5 to 5 s, or 1.5 s late | nothing for over 5 s |
| Person's position | within 5 s | 5 to 10 s, or 3 s late | over 10 s |
| Video | frames within 1 s | 1 to 2 s gap | no new frame for 2 s |

Plus: **OLD PICTURE** over frozen video, a "You are disconnected" banner with a dimmed panel, and "Drone data source disconnected". Try them with the control panel's **Faults**. Rules: `protocol/src/index.ts`.

### Talking and sharing

| Feature | What it does | Where | File |
|---|---|---|---|
| Message everyone or chosen people | Private messages reach only those chosen | Messages tab | `incident/components/Composer.tsx` |
| Groups | One tap for "in the area", "near this mark", "all fire" | **To chosen people** | same |
| Quick messages | Pull back now, Hold position, All clear, Copy, Need help | Composer | same |
| Urgent | Full-screen red alert until **Acknowledge** | Others' screens | `incident/components/UrgentOverlay.tsx` |
| Vibrate and read aloud | For busy hands (not tried on a device) | Urgent alert | same |
| Received and acknowledged | The sender sees who got it | Under your message | `incident/components/Feed.tsx` |
| Unread count | How many are new | Messages tab label | `IncidentPage.tsx` |
| Photo | Shrunk, then sent | **Photo** | `incident/media.ts` |
| Voice note | Up to 60 s | **Voice note** | `Composer.tsx` |
| Pin a place | Attach a spot to a message | **Pin a place** | `Composer.tsx` |
| Show on map, direction, "in view of Drone 1" | Makes a report findable | On each post | `Feed.tsx` |
| Live phone camera | Others watch what you see | **Share live video from my camera** | `incident/whip.ts`, `components/Cameras.tsx` |
| Send later | Waits through lost signal, sends once | Automatic | `incident/boardStore.ts` |

### Pointing at places

| Feature | What it does | Where | File |
|---|---|---|---|
| Spots | Hazard, person, staging point, note | **Mark**, tap | `incident/components/Marks.tsx` |
| Lines | Do-not-cross line, route | Tap points, **Next** | same |
| Shapes | No-go area, search sector, area | Tap 3+ corners | same |
| Name, note, assign | Say what it is and whose it is | Form after drawing | same |
| Rename, redraw, remove | Versioned; removed ones stay listed as no longer applying | Places tab (author, owner, commander) | same |
| Change banner | Tells people a rule on the ground changed | Others' screens | `IncidentPage.tsx` |
| Entry warning | Warns when someone enters a no-go area or crosses a line | Automatic | `server/board.ts` |

### Asking the drone team

| Feature | What it does | Where |
|---|---|---|
| Look here / Stay on me | Ask for the drone at a place or following you | **Ask drone**, or the composer |
| Accept, Decline, Done | The team answers, choosing a drone | Messages tab (owner or operator) |
| Waiting banner | Unanswered requests stay visible | Owner's screen |

The app never flies a drone on its own; a person decides.

### Late joiners, shift change, history

| Feature | What it does | Where | File |
|---|---|---|---|
| What has happened so far | A briefing for late arrivals | Appears after joining over a minute in; reopen on the Incident tab | `incident/components/CatchUp.tsx` |
| Shift change | Passes role and ownership, with a note; sectors move too | Incident tab, **Hand over** | `server/socket.ts` |
| Permanent record | Everything, kept after restart | Server | `server/store.ts` |
| Past incidents | List of records | `/review` | `pages/ReviewListPage.tsx` |
| Summary | Who took part, when, how long, dropouts | Review, top | `pages/ReviewPage.tsx` |
| Replay | Time slider and play | Review, left | `incident/replay.ts` |
| "What did this person know?" | Their view at that moment, including while cut off | Viewer list | `replay.ts` |
| Filters, search, key moments | Find one thing fast | Review, right | `ReviewPage.tsx` |
| Print, download, "Record intact" | Take it away and trust it | Review, top | `server/reviewRouter.ts` |

---

## 4. Testing system architecture

### The idea

**Model-based testing with robot users. No AI.** The robots do things, so they know what *should* be on every screen. A referee compares that with what each screen *does* show. Nobody writes "if bug X then fail": the rules describe correct behaviour, so a fault is caught by what it breaks.

### The parts

```
                 +-------------------------- qa container ---------------------------+
                 |                                                                   |
                 |  runner ---> round ---> script (what happens, in what order)      |
                 |                |                                                  |
                 |                v                                                  |
   testing page  |        robot users (5 browser sessions) ----> the running app     |
   :4200 <-------|                |  what each screen shows         (as a user)      |
                 |                v                                                  |
                 |        referee (rules.ts, checks.ts) <--- what really happened:   |
                 |                |                          robots' diary,          |
                 |                v                          simulator state,        |
                 |        findings --> replay --> shorten    other screens,          |
                 |                |                          own video players       |
                 |                v                                                  |
                 |        live page and report        soak: one incident left open   |
                 +-------------------------------------------------------------------+
```

| File in `qa/src/` | What it does |
|---|---|
| `runner.ts` | Keeps rounds going; confirms and shortens failures; pause |
| `round.ts` | One incident: start, join, play, end, check the record and access |
| `script.ts` | The order of a round: fixed key moments with random actions between |
| `actions.ts` | What robots can do, including double taps, lost signal, refresh |
| `checks.ts` | Speed, voice, camera, keyboard, accessibility (axe-core plus its own contrast measurement), button size |
| `rules.ts` | The referee |
| `robot.ts`, `inpage.js` | One user's browser; reads the screen as a person sees it |
| `truth.ts` | Asks the simulator what is really true |
| `soak.ts` | The long-running watch |
| `findings.ts`, `shrink.ts` | Status of each problem; fewest steps to repeat it |
| `server.ts`, `ui.html`, `report.ts` | The page and the downloadable report |
| `proxy.ts` | Lets the robots reach the app as `localhost` from inside Docker |

It is separate from the product: its own folder and packages, importing none of the product's code.

### The robot users

| Robot | Role | Device imitated | Browser |
|---|---|---|---|
| Olive | Owner / operator | Desktop | Chrome |
| Cyrus | Commander | Phone | its own Chrome |
| Farah | Fire | Phone | its own Chrome |
| Pavel | Police | Tablet | its own Chrome |
| Meena | Medical, joins late | iPhone | Safari engine (WebKit) |

Separate browsers because cutting one user's network in a shared browser stalls the others too.

### One round (about 90 seconds)

1. Start an incident from the cockpit; three join with a double-click.
2. A timed message.
3. A mark, then someone else renames it.
4. One phone **loses signal**, writes while offline, the area changes, signal returns, they walk away.
5. Urgent message, voice note, camera shared and stopped.
6. A message written **by keyboard only**; accessibility and button-size check.
7. A late joiner; random actions (refresh, leave, hand over, drone requests, take-off).
8. One person watches both drones.
9. End the incident; check access is gone; check the record.

### How it decides what is correct

| It compares | With | Catches |
|---|---|---|
| Each screen | What the robots did (their diary) | Missing, duplicate, wrong-person, leaked |
| Drone readings and positions | The simulator's own state | Wrong or stale data |
| Everyone's maps | Each other | People seeing different things |
| The video on screen | The tester's own players | Wrong drone, frozen picture |
| The closed record | The diary | Missing or misattributed history |
| Old access tokens | Should be refused | Security holes |

Limits it enforces: messages arrive within **3 s**; joining within **8 s**; buttons at least **24 px**; no serious accessibility faults; a screen left open grows by less than **400 elements** and **60 MB**.

### Keeping it honest and steady

| Risk | What we do |
|---|---|
| Slow screens look like failures | Up to 9 s for screens to agree before judging |
| One-off glitches | Replayed: **confirmed** or **intermittent** |
| Same problem reported many times | One finding per rule |
| Long-running hiccups | Must be wrong twice in a row |
| Its own faults confusing results | Deep checks clean up only what they started; related rules pause |
| Being told the answer | It never reads source code or bug switches |

### Cost

No AI, so no cost per run. While running it used about **2 processor cores and 2 GB of memory** (measured once). **Pause** closes the browsers and frees it.

### Limits to state openly

- Phones and tablet are imitated. No real devices.
- It finds elements by test labels in our screens, so it is not independent of how the screens were built.
- A problem that breaks no rule is not noticed. There is no picture-comparison of layouts.
- Usability is only button size and keyboard use.
- It does not restart the server to test persistence.
- Long running means minutes, not days.
- The same author wrote the app, the tester and the bugs.

---

### The hard areas, and our answer to each

| Area | Why it is hard to test | Our answer |
|---|---|---|
| **Map** | It is a picture that pans and zooms. There is no text saying where someone is | Turn each marker's place on the screen back into latitude and longitude, using the map's centre and zoom. Compare with where that robot or drone really is (people: within 20 m) |
| **Video** | The label can say Live over a frozen picture, and the wrong drone's picture looks perfectly normal | Take a tiny grey copy of the picture. Compare it a few seconds apart (frozen), and with the tester's own players for each drone (wrong drone). After an incident ends, count whether an old viewer still receives frames |
| **Live data** | The correct value changes every second, so there is no fixed expected answer | Compare with what the simulator sent in the last few seconds. When data stops, the screen must stop saying Live |
| **Multi-user** | Faults show only between people: one sees it, another does not, or someone sees what they should not | Five robots in separate browsers, and a diary of who did what and who may see it. Every screen is judged against the diary, after up to 9 seconds to catch up |

**New methods, skills and orchestration, said honestly**

- **Methods:** robot users with a diary as the source of truth; fixed key moments mixed with random actions; replaying and shortening failures; scoring the tester by switching bugs on one at a time. The ideas behind them (model-based testing, fault injection) are known. What is ours is how they are applied to map, video, live data and many users.
- **Skills given to the agent:** none custom. The testing commands were added to `AGENTS.md`.
- **Orchestration:** one main agent working in stages, and one fresh agent that planted bugs without seeing the tester.
- **What scoring taught us:** it showed two faults in the tester itself (faint text missed, and a false alarm from the iPhone test browser).

**Say it in 30 seconds:**

> "The hard part is that a map, a video and live readings have no fixed right answer. So my robots remember what they did, the simulator says what is true, and the tester keeps its own video players. Each screen is judged against those, not against a script."

---

## 5. Using the testing page

http://localhost:4200, or **Testing →** in the cockpit's top bar. It runs by itself.

| On the page | What it does |
|---|---|
| Healthy / Possible problem / Broken | The verdict now |
| Area tiles | Checks passed or failed in each area |
| Speed and endurance line | Message time, joining time, size of the long-open screen |
| Robot users, live | Their screens while they work |
| What they are doing | A running log in plain sentences |
| Problems found | What broke, steps to repeat it, a screenshot |
| **Pause** | Stops the robots and frees memory |
| **Deep check next / Deep checks** | Also freezes video and drops data. Affects everyone using the app |
| **Clear results** | Forget findings so far |
| **View / Download report** | One page you can keep or send |

A problem goes **suspected → confirmed** (or **intermittent**) → **gone** after clean rounds.

---

## 6. The bugs

### Where the button is

http://localhost:4000/dashboard, section **Bugs** (or **Bugs** in the cockpit's top bar).

| Button | Effect |
|---|---|
| Turn on / turn off | That bug |
| **Surprise me** | A random bug, hidden until **Reveal** |
| **All off** | Back to healthy |

All are off after a restart.

### How they work

Each switch turns on a small piece of **wrong code** inside the product, so anyone using the app sees it. The server holds the switches (`backend/src/bugs.ts`); bugs that live in the browser are picked up within 2 seconds. **Faults** are different: they imitate bad conditions, not mistakes.

| # | What a user sees | What is broken | Level | How it is caught |
|---|---|---|---|---|
| 1 | Double-click Join adds you twice | Repeat protection off | 1 | Same name twice |
| 2 | A message written offline is sent twice | Resent with a new ID | 3 | Message count |
| 3 | After reconnecting your old spot returns | New position ignored | 2 | Map against real location |
| 4 | Switching drones keeps the first video | Old stream reused | 2 | Picture compared with the tester's player |
| 5 | Picture freezes but says Live | Drawing stops, label stays | 2 | Pixels unchanged |
| 6 | Video continues after the end | Sessions not cut | 3 | Old viewer still gets frames |
| 7 | A changed area never reaches someone who was offline | Update swallowed | 3 | Version differs |
| 8 | Record credits the wrong person | Creator named, not editor | 3 | Record against diary |
| 9 | Acknowledge is off screen on phones | Layout mistake | 1 | Button cannot be reached |
| 10 | Messages take 5 s | Delivery delayed | 3 | Stopwatch |
| 11 | A screen left open keeps growing | Things added, never removed | 3 | Long-running watch |
| 12 | Button text too faint | Low contrast | 3 | Accessibility checker |
| 13 | Map buttons too small | Height 15 px | 3 | Button size |
| 14 | Voice notes have no sound | Recording cut off | 2 | Sound measured on the receiver |
| 15 | Stopped camera keeps streaming | Stop only changes the button | 3 | Still visible to others |

### The two unseen bugs

**What they are, in simple words.** I wrote the app, the tester and the first 15 bugs with one agent. So of course the tester knows what to look for. That is like setting your own exam. To test it fairly, a **second, fresh agent** wrote two more bugs. It was told not to open the tester, the scoring script or the documents. **Nothing was added to the tester to detect them.** Two false alarms in the tester were fixed while running them.

| Bug on the Bugs panel | What goes wrong for a user |
|---|---|
| Renaming or redrawing a mark unassigns its people | You rename a search sector, and the person assigned to it is silently removed |
| Acknowledging one urgent message acknowledges them all | Two urgent orders arrive, you tap Acknowledge once, never see the second, and the sender is told you did |

**To see them by hand** (two windows, A is the owner, B a second person):

1. *Unassign:* switch it on. In A, **Mark** → **Search sector**, tap three corners, **Next**, name it, tick B, **Save**. Then **Places** → **Rename** → **Save**. "Assigned to" has disappeared.
2. *Acknowledge all:* switch it on. In A, send **Pull back now** as urgent, then **Hold position** as urgent. In B, tap **Acknowledge** once. The second never appears, and A sees both as acknowledged.

**Result:**

| Bug | Result |
|---|---|
| Renaming or redrawing a mark unassigns its people | **Missed.** Nothing reported in 6 minutes and 4 full rounds |
| Acknowledging one urgent message acknowledges them all | **Caught in 1 of 2 runs** of 6 minutes: "An urgent message did not interrupt its recipient" |

### Why the second unseen bug is caught only sometimes

It shows only when **two** urgent messages are waiting for the **same person**. Each round sends one urgent message on purpose. A second one happens only if a random action sends it. In one run that happened and the tester reported the message that never appeared. In the other run it did not happen.

**How to close it** (not done): make "two urgent messages before anyone answers" one of the fixed moments of every round, and check that each one takes over the screen in turn. This is the same lesson as the first gap: random actions are not enough for rare situations, so they need to be scripted.

### The gap the first unseen bug showed

**What the bug does.** A commander gives a search sector to a medic: "this area is yours". Later someone fixes the sector's name. The medic is silently taken off it. In a real search, that area may now be searched by nobody, and everyone believes it is covered.

**Why the tester missed it.** The tester only knows about things its robots do.

1. When a robot draws a mark, it gives it a name and places it. It **never ticks anyone** under "Assign to people".
2. So the tester's diary never says "this sector belongs to Meena".
3. A robot does rename marks, so the faulty code **did run**. But there was nobody to remove, so nothing changed on any screen.
4. No rule reads the "Assigned to" line at all.

In short: **a tester cannot notice the loss of something it never created.**

It is not that the rules judged wrongly. A whole feature was left out of what the robots do.

**How to close it** (not done):

1. When a robot draws a search sector, sometimes assign another robot to it.
2. Write that in the diary.
3. Add a rule: every screen must show the same names under "Assigned to" as the diary, and the assigned person must see the sector tagged "yours".
4. After a rename or redraw, the same rule then catches the names disappearing.

**Why it was not fixed before reporting.** Adding the rule after seeing the bug, then scoring again, would only show that the tester can be taught a bug. The honest score is **missed**.

**What this says about the approach.** The method is sound, but it is only as wide as what the robots do. Every feature needs two things: a robot action that uses it, and a rule that checks it. Writing down every feature (section 3) and ticking off which ones have both would have found this gap without any bug.

**How to say it in the video:**

> "One unseen bug got through. Renaming a sector silently removed the person assigned to it. My robots never assign anyone, so the tester had nothing to miss. The fix is to have a robot assign people and check the names survive a rename. It tells me the next step is to check the robots against the feature list."

**How to present it (about 30 seconds):**

> "A tester that only catches bugs its author planted proves little. So a separate agent, which never saw the tester, added two more. I added nothing to the tester to find them. One got through, and the other was caught in one run of two. Both show the same thing: the robots only test what they actually do."

- Say the result exactly as it is. A miss is worth showing: explain **which rule was missing** and how you would add it.
- Be exact about the limit: the second agent was the same AI model, and it was shown file names and a to-do list from the project, though it reported not using them. A bug from a person would be a stronger test.
- If someone asks "why not fix the tester first?", answer: "Then the score would only show that I can teach it a bug after seeing it."

---

## 7. Results and problems found

### Scorecard

`node scripts/score-bugs.mjs` switches on one bug at a time and records what the tester reports. **All 15 are caught**, in 17 to 89 seconds. The full result is in `docs/scorecard.md`.

The first run caught **14 of 15**. It missed the faint button text: the accessibility library skips buttons it believes something overlaps. The tester now also measures button contrast itself. This is worth telling: scoring the tester found a weakness in the tester.

With every bug off, the final tester reported **Healthy** over 7 full rounds and about 15,000 checks.

False alarms have still appeared in longer runs after shorter clean ones (two were found and fixed today), so treat a single report as suspected until it is confirmed.

Code tests: **71 pass** (`npm test`), plus 3 for the tester (`cd qa && npm test`).

### Real faults found in our own app (good stories for the video)

| Problem | Found by | Fix |
|---|---|---|
| **The incident owner could read private messages between others** | **Testing system**, cut to 5 steps (`qa/evidence/`) | Delivery receipts of private posts no longer go to the owner |
| Map markers announced as unnamed buttons to screen readers | **Testing system** | Only pressable markers are buttons |
| A black video was labelled Live | Checking by hand | Player counts frames on screen |
| The map spilled over the side panel after Place me | **You** | Stopped React overwriting the map's styling |
| A camera said live while sending nothing | Checking | Waits for real frames |
| Everyone appeared to reconnect right after joining | Checking | Only a real return is called that |
| Two map images missing in the production build | Checking | Fixed |

### False alarms while building the tester (all were the tester's mistakes, now fixed)

| False alarm | Cause |
|---|---|
| "Journey cannot be completed" | Chrome blocked video requests from a made-up page |
| "Record names the wrong person" | The tester expected different wording |
| "Handover fails" | The robot did not acknowledge the urgent message first |
| "No-go area cannot be drawn" | Robot moved too fast, then tapped under the toolbar |
| "Meena is 125 m from where they are" | The iPhone test browser keeps reporting its first location after the robot walks. That robot no longer walks. **Found while scoring the unseen bugs, after clean runs had missed it** |
| "Cyrus is sharing; Cyrus does not get a live picture" | After a handover the tester asked a person to watch their own camera. The watcher is now always someone else |

### Workarounds

| Issue | Workaround |
|---|---|
| Test browser camera gives no usable picture | Robots draw a moving picture |
| Offline emulation stalls other sessions | Separate browser for anyone who goes offline |
| Video inside Docker | Proxy so the browsers see `localhost` |
| Ordinary ID generation fails on plain network addresses | IDs built another way |
| Starter's 3D terrain token rejected | Cockpit falls back to a flat map (already in the starter) |

---

## 8. What was done, in order

| Step | What | On your fork? |
|---|---|---|
| 1 | Read the repository and explained it; agreed a plan before changing anything | — |
| 2 | Operator key, incidents, invite and join, live map, drones and video | Yes |
| 3 | Messages, marks, requests, urgent alerts, offline sending, phone camera | Yes |
| 4 | Catch-up, handover, review and replay, sealed record | Yes |
| 5 | Pointed your clone at your fork, committed and pushed | Yes |
| 6 | Testing system: robot users, referee, live page, report | Yes |
| 7 | Found and fixed the private message leak | Yes |
| 8 | Bugs button and 15 bugs | Yes |
| 9 | Tester upgrade: speed, long running, accessibility, usability, voice, camera, better device imitation, Pause frees memory | Yes |
| 10 | Scorecard script and these notes; all 15 bugs scored | Yes |
| 11 | Two unseen bugs written by a fresh agent | Yes |
| 12 | Design document and video script drafted | Yes |

### Changes to the starter code

| Change | Why | File |
|---|---|---|
| Operator key on cockpit, control panel, sockets, control API | Outsiders must not reach the fleet | `backend/src/auth.ts` |
| Video viewers and publishers checked by the backend | Video must stop with access | `video/mediamtx.yml` |
| "Live" judged by frames reaching the screen | Frozen must not say live | `components/whep.ts` |
| Short heartbeat (2 s ping, 3 s timeout) | Show a dropped person quickly | `backend/src/socket/server.ts` |
| Simulator adds send time, camera direction, extra fields | Freshness, view direction | `simulator/src/` |
| Data volume | Records survive restarts | `docker-compose.yml` |
| 3D map library loads only on the cockpit | Lighter incident pages | `frontend/vite.config.ts` |
| Testing service and **Testing**, **Bugs** links | Start and reach them easily | `docker-compose.yml`, `pages/CockpitPage.tsx` |

New settings: `OPERATOR_KEY`, `STILL_AFTER_SECONDS`, `DATA_DIR`, `VIDEO_AUTH_URL` (see `.env.example`).

---

## 9. Requirements status

| Requirement | Meaning | Status |
|---|---|---|
| FR-1.1 to 1.6 | Start, invite, join, presence, end, access to one incident | Done. The invite cannot be revoked while the incident runs |
| FR-2.1 to 2.4 | Status, people, drones, incident location | Done. GPS on a real phone needs HTTPS |
| FR-3.1 to 3.3 | Drones through the common interface, freshness, unknown readings | Done |
| FR-4.1 to 4.4 | Sharing, messaging, pointing at places, context | Done. Voice and camera not tried on real devices |
| FR-5.1 to 5.3 | Late joiners, review, read-only history | Done |
| 8.1 | Freshness states | Done on incident screens. Video running behind is not detected; the starter's cockpit readings have no labels |
| 8.2 | Phones, tablets, desktops | Partly: imitated only |
| 8.3 | Weak networks | Partly: reconnects and sends later; no low-data mode |
| 8.4 | Limited access | Done. Change the key and add HTTPS before real use |
| 8.5 | Ordered, uneditable record | Done. Someone with the server's disk could still alter files |
| §6 moments | The situations in the brief | Done, except: a still searcher is flagged but no alert is pushed; vibrate and speech unverified |

---

## 10. For the design document and video

### What the document must cover, and where to take it from

| Topic | Take from |
|---|---|
| How the build was structured and the agent directed | Below, and section 8 |
| Product architecture and simplifications | Section 2; simplifications below |
| Testing architecture, how it decides correct behaviour | Section 4 |
| Levels and categories | Table below |
| Injected bugs | Section 6 and `docs/scorecard.md` |
| Cost and flakiness | Section 4 |
| Tools and models | Below |
| Next two weeks | Below |

**How the agent was directed:** one coding agent. It read the repository first and changed nothing without approval; built in stages, each checked in a real browser; you reported faults from screenshots; you decided the tester would have a web page, no AI, and real switchable bugs.

**Tools and models:** Claude Code (Claude Sonnet 5.5), TypeScript, React, Node, socket.io, MediaMTX, Docker, Playwright, axe-core. No AI runs inside the testing system.

**Simplifications:** one server; records in files, not a database; no accounts; no HTTPS; flat map on the incident page; no low-data mode.

### Levels and categories

| Level | Category | How it is checked |
|---|---|---|
| 1 | Visual UI | Overflow, clipped map, covered buttons (no picture comparison) |
| 1 | Responsive | Phone, tablet, desktop, iPhone engine |
| 1 | Functional, end to end | Every journey every round |
| 2 | API and data | Readings against the simulator; access checks |
| 2 | Map | Marker positions against reality and each other |
| 2 | Video | Right drone, moving picture, voice and camera |
| 2 | Telemetry | Values and freshness |
| 3 | Multi-user | Five screens compared |
| 3 | State and persistence | Refresh and record (no server restart) |
| 3 | Network and recovery | Signal lost and regained |
| 3 | Performance | Message and join times |
| 3 | Long running | Incident left open |
| 3 | Usability, accessibility | Button size, keyboard, axe-core |
| 3 | Security | Outsiders, leavers, ended incidents, video, private messages |
| 3 | Audit | Record complete, ordered, correct names |

### Next two weeks

1. HTTPS and testing on real phones and tablets.
2. Low-data mode and a gentler heartbeat.
3. Revocable invites; a database.
4. Bugs written by other people, to measure what the tester misses.
5. Longer runs, server restarts, picture comparison, running the tester on every change.

### Things worth saying in the video

- The tester is never told which bug is on.
- It found a privacy leak nobody planted.
- It is honest about limits: imitated devices, same author for app and bugs.
- Demo idea (about a minute): page says **Healthy** → **Surprise me** → watch it report → **Reveal** → show the steps and screenshot. Quick ones to show: slow messages, double-click Join, Acknowledge off screen.

---

## 11. What is left

**Deadline: tomorrow (18 December) 10:49. The aim is to finish tonight.**

The build, the bugs, the scoring and the drafts are done and on your fork. The rest is yours.

### For you

| # | Step | How |
|---|---|---|
| 1 | Read `docs/design.md` and put it in your own words | Check the sentences that say what you decided |
| 2 | Export it to PDF and check it is **2 pages at most** | In VS Code, a Markdown PDF extension, or paste into a word processor |
| 3 | Practise the bug demo once | `docs/video-script.md` |
| 4 | Record the video, 10 minutes at most, your own voice | Cut out the waiting |
| 5 | Submit the design document and the video | Keep tomorrow morning only as a buffer |

### Not being done

Real phone and tablet check, low-data mode, alert for a searcher who stops, revocable invites. The design document lists them as limits or next steps.

---

## 12. A tour of the app, in simple words

Think of it as three places: the **drone team's screen** (cockpit), the **shared incident screen** everyone uses, and the **record** afterwards. Two extra pages are for us: the **control panel** (to poke the app) and the **testing page** (to watch it being tested).

```
 Cockpit (4010) --Start incident--> Incident screen <--invite link-- everyone else
      |                                   |
      |                              End incident
      v                                   v
 Past incidents ------------------> Review (the record)

 Control panel (4000/dashboard): fly drones, faults, BUGS
 Testing page  (4200): is the app healthy?
```

### Before a demo

1. Open the testing page and press **Pause**. Otherwise the robots keep flying drone 2 and filling **Past incidents** with their practice runs.
2. Press **Resume** before you demonstrate a bug. Give it a minute or two to say Healthy.

### The walk-through

| # | Where you are | What to click | What you should see |
|---|---|---|---|
| 1 | http://localhost:4010 | Type the key `flytbase-ops` | A map with drones |
| 2 | Cockpit | Pick **Drone 1**, then **Start incident**, type a title and your name | The incident screen. You are the owner |
| 3 | **Incident** tab | Copy the invite link | |
| 4 | A private window | Paste the link, name, role **Fire**, **Join** | Both people appear in **People** |
| 5 | Under the map | **Place me**, then tap the map | A dot with your name, also on the other screen |
| 6 | Under the map | **Mark** → choose a kind → tap the map → name it → **Save** | The mark appears for everyone |
| 7 | **Messages** tab | Write and send. Then send one as **urgent** | The other screen turns red until **Acknowledge** |
| 8 | Under the map | **Ask drone**, tap a spot, send | The owner can **Accept**, then **Done** |
| 9 | **Drones** tab | Choose a drone | Live video, battery, height, all labelled Live |
| 10 | **Places** tab | **Rename** a mark | A new version on both screens |
| 11 | **People** tab | Look | Who is here, how far, whether they are inside the area |
| 12 | **Incident** tab | **Set radius**; then **Hand over** to the other person | A banner; ownership moves |
| 13 | **Incident** tab (owner) | **End incident** | Everyone else loses access and video |
| 14 | Cockpit → **Past incidents** | Open the newest one, press **Play** | The whole incident replayed |

To show "old information is never shown as live": control panel → **Faults** → **Freeze** or **Drop telemetry**, then watch the labels change. Turn it off afterwards.

---

## 13. Docker: what it is and what we added

**In simple words:** Docker runs each part of the project in its own small box (a container), with everything that part needs already inside. So the whole thing starts with one command on any computer that has Docker.

| Container | What is inside | Came with the starter? |
|---|---|---|
| `frontend` | The screens (port 4010) | Yes |
| `backend` | The server and control panel (port 4000) | Yes |
| `simulator` | The pretend drones | Yes |
| `video` | The video server | Yes |
| `qa` | **The testing system**: Chrome, the iPhone browser engine and the robots (port 4200) | **No, we added it** |

### What we added or changed

| Change | Why | File |
|---|---|---|
| A new `qa` service and its own image | The tester starts with the app; nothing to install | `docker-compose.yml`, `qa/Dockerfile` |
| Testing page reachable from this computer only | The tester holds the operator key | `docker-compose.yml` |
| A saved volume, `incident-data` | Incident records survive restarts | `docker-compose.yml` |
| Settings `OPERATOR_KEY`, `DATA_DIR`, `STILL_AFTER_SECONDS` | Key, where records go, when someone counts as not moving | `docker-compose.yml`, `.env.example` |
| Video server asks the backend who may watch | Video stops when access stops | `video/mediamtx.yml` |
| Development settings for the tester | Code changes reload | `docker-compose.override.yml` |

### Commands

| To do this | Command |
|---|---|
| Start everything | `docker compose up --build -d` |
| Stop (records are kept) | `docker compose down` |
| Stop and **erase all records, for good** | `docker compose down -v` |
| Stop only the testing system | `docker compose stop qa` |
| See what the tester is saying | `docker compose logs -f qa` |

The first build takes a few minutes. The images are large, mostly the tester (about 2.7 GB, because it holds two browsers).

---

## 14. Where do I present it?

**On your own computer (localhost). That is enough.**

- The assignment asks for two things: a design document and a video. It does not ask for a website or a hosted app, and says they do not review the code.
- So: run it on your laptop, **record your screen**, upload the video as a link.
- Do **not** put it on the internet as it is: the key is the default one and there is no HTTPS.
- A real phone cannot join as it is set up, because the links point to `localhost`, which means "this computer". Use a private window as the second person.
- If there is a later live interview, the same laptop and the same command work.

---

## 15. Everything not done, odd or missing

### In the product

| Gap | In simple words |
|---|---|
| Real phones | Not tried. Location and camera need HTTPS |
| Weak networks | It reconnects and sends later, but has no low-data mode, and may call a slow connection "disconnected" too quickly |
| A searcher who stops moving | Shown on screen, but nobody is alerted |
| Vibrate and read aloud | Built, never checked on a device |
| Voice notes and phone camera | Checked only with pretend microphone and camera |
| Invite links | Cannot be cancelled while the incident runs |
| Accounts | None; anyone with the link and a name can join |
| Video that runs behind | Not detected (a frozen one is) |
| The old cockpit screen | Its readings have no Live / Stale labels |
| The record | Tampering shows, but someone with the server's disk could still change files |
| Size | One server, files instead of a database; not tested with many people |

### What the robots never do (so the tester cannot catch faults there)

| Never exercised |
|---|
| Drawing a line or a search sector; assigning people to anything |
| Redrawing a mark; moving the affected area on the map |
| Pinning a place to a message; **Share this view**; hand-over note |
| **Stay on me**; declining or finishing a drone request |
| Replay controls, search and filters, print, download, the list of past incidents |
| Most of the cockpit and control panel (they only start an incident there) |

This is the most useful list for "what would you do next". The unseen bug that got through was in the first row.

### Other limits of the tester

- Only notices what breaks a rule. It does not compare pictures, so an ugly but working screen passes.
- "Usability" means button size and keyboard use only.
- "Long running" means minutes, not days. It never restarts the server.
- It finds things by hidden name tags in our screens.
- The same author wrote the app, the tester and 15 of the bugs.
- It can raise a false alarm (section 7 lists the ones found and fixed).

### Odd things seen and not explained

| What happened | How often | Status |
|---|---|---|
| The **Stop my live video** button did not appear within 12 seconds | Once, during a run with a bug on | Not investigated. Stayed "suspected" |
| A late joiner's page took more than 7 seconds to load | Once, with all bugs off | Cleared by itself; probably a busy computer |

### Housekeeping

- Most of the saved incidents are the tester's practice runs (about 200). Erase them only if you do not need any records (section 13).
- Setting up from a fresh copy of your fork has not been tried.

---

## 16. The whole story, start to end

Section 8 lists the steps. This is **why** things turned out as they did.

| Moment | What was decided | Why |
|---|---|---|
| The start | Read and explain the code first; change nothing | To understand the starter before touching it |
| Planning | Build every requirement rather than a cut-down list | Your call |
| First real bug report | You sent a screenshot of the map spilling over | Checking by eye still finds things |
| Testing system | Not a terminal tool: a web page that keeps watching | Your call: it should be easy to use and catch faults as they appear |
| Testing system | No AI inside it | Your call: cost and repeatability. Robot users and rules instead |
| Bugs | A button that really breaks the app, not a pretend alarm | Your call |
| Scoring | Switch on each bug and time the tester | To prove it, not claim it |
| First score | 14 of 15 | Fixed the contrast check, then 15 of 15 |
| Fair test | A second agent wrote two bugs blind | One missed, one caught in one run of two |
| Along the way | The tester found a real privacy leak; fixed | The best evidence it works |

## Are we done?

| | Status |
|---|---|
| The product | **Done**, with the gaps in section 15 |
| The testing system | **Done** |
| The bugs and scoring | **Done** |
| Code pushed to your fork | **Done** |
| Design document | **Drafted**: you edit it and export to PDF, 2 pages at most |
| Video | **Script ready**: you record it |
| Submitting | **You**, by 10:49 on 18 December |

**The project is built. The submission is not finished until the document and video are uploaded.**
