# Live incident response and its testing system: design

## 1. How the build was run

One coding agent (Claude Code), directed in stages. It first read the starter repository and changed nothing until a plan was agreed. It then built in slices that could each be tried in a browser: join and live map; messages, marks and drone requests; handover, review and replay; the testing system; the switchable bugs. I set the direction (a tester with a web page, no AI inside it, robot users, bugs that really break the product), tried the app myself and sent back what looked wrong.

Each slice was checked before the next: type check, code tests, and a run in real browsers. A second, fresh agent was used once, to plant bugs without seeing the tester.

## 2. Product

```
 Browsers (cockpit, join, incident, review)
   |  socket.io + HTTP                     | WebRTC video
   v                                       v
 backend  <---- socket.io ---- simulator   video server (MediaMTX)
   |  one hash-chained record file              ^ asks the backend
   +--> per incident (Docker volume)            | who may watch
```

- **The server is the single truth.** Screens show only what it confirms, so people see the same thing.
- **The record is an append-only event log**, chained by hashes and sealed at the end. Review and replay are read from it.
- **Freshness travels with data.** Everything is Live, Delayed, Stale, Disconnected or Unavailable. Video counts as live only while new frames are drawn.
- **Weak signal:** messages and marks wait on the device with their own ID and are sent once.
- **No accounts.** An invite link gives access to one incident. Ending it cuts data and video. The drone team's screens need an operator key.
- The app never flies a drone on someone's request; a person accepts it.

**Simplifications:** one server; files instead of a database; no HTTPS (so a real phone cannot share GPS or camera yet); invites cannot be revoked mid-incident; no low-data mode; drones and video are simulated.

## 3. Testing system

It runs beside the product in its own container, imports none of its code, and uses it only as users do. It has a web page with a live verdict, the robots' screens, and each problem with steps to repeat it and a screenshot.

```
 robot users (5 browsers) --> running app
        |  what each screen shows
        v
     referee  <-- what the robots did, simulator truth,
        |         other screens, the tester's own video players
        v
 confirm by replay --> shorten the steps --> web page and report
```

**How it decides what is correct.** This is model-based testing. The robots perform the actions, so the tester knows what should be on every screen: who is present, which messages each person may see, where each mark and person is. The referee compares that with what is shown, and compares screens with each other, readings with the simulator, video with its own players, and the closed record with its diary. Fixed limits cover the rest (message 3 s, join 8 s, buttons 24 px, contrast 4.5:1, growth of a screen left open). Rules describe correct behaviour, not particular bugs. It never reads source code or the bug switches.

**What a round does (about 90 s).** Five people (owner, commander, fire, police, a late medic) on desktop, phone, tablet and an iPhone engine run a short incident. Key moments are played every round (signal lost and regained, voice note, shared camera, keyboard only, accessibility check, both drones, ending, record review) with random actions between them. One more incident is left open to watch for growth and freezing.

**Keeping flakiness down.** Screens get up to 9 s to agree before being judged; a failure is replayed and marked confirmed or intermittent; one finding per rule; long-running readings must be wrong twice; anyone who loses signal runs in a separate browser; deliberate faults are cleaned up by whoever started them.

**Keeping cost down.** No AI at run time, so a run costs no model calls. It needs about 2 processor cores and 2 GB of memory, and Pause frees them.

**Coverage.**

| Level | Covered | How |
|---|---|---|
| 1 | Visual, responsive, functional, end to end | Overflow and unreachable buttons; four device types; every journey each round |
| 2 | API and data, map, video, telemetry | Against simulator truth and other screens |
| 3 | Multi-user, state, network, performance, long running, usability, accessibility, security, audit | Five screens compared; signal cut; timers; a soak incident; axe-core and contrast; refused access; record checked |

## 4. Injected bugs and results

A **Bugs** panel on the control page switches real wrong code on in the running product ("Surprise me" hides which). The tester is not told. 15 bugs: double join; offline message sent twice; old position after reconnecting; video stuck on the first drone; frozen picture still "Live"; video after the incident ends; area change lost while offline; record credits the wrong person; Acknowledge off screen on phones; 5 s delivery; a screen that keeps growing; faint button text; tiny buttons; silent voice notes; camera that never stops.

**Result: all 15 caught, in 17 to 89 seconds.** The first run caught 14: the accessibility library skipped buttons it wrongly believed were covered, so the tester now measures contrast itself.

**Unplanted faults it found:** the incident owner could read private messages between others (fixed), and unnamed map markers for screen readers (fixed).

**Unseen bugs.** A fresh agent, told not to look at the tester, planted two more. Nothing was added to the tester to detect them.

- *Renaming a mark unassigns its people:* **missed.** The robots never assign anyone, so there was nothing to lose.
- *One Acknowledge clears all urgent messages:* **caught in one of two runs.** It shows only when two urgent messages wait for one person, which the robots do by chance.

## 5. Limits

Phones and tablets are imitated; no real device was used, and the iPhone engine cannot move its simulated location. It finds elements by test labels in our screens. A fault that breaks no rule goes unnoticed, and layouts are not compared as pictures. Usability means button size and keyboard use only. Long running means minutes. The server is not restarted during tests.

## 6. Tools and models

Claude Code with Claude Sonnet 5.5, for both the main and the fresh agent. No custom agent skills; the testing commands were added to `AGENTS.md` so any agent can run them. TypeScript, React, Node, socket.io, MediaMTX, Docker; Playwright and axe-core for testing.

## 7. With two more weeks

1. HTTPS and real phones and tablets.
2. Bugs planted by other people, and a measured miss rate with rules added from what slips through.
3. Picture comparison for layout faults, and server restarts during tests.
4. Run the tester on every change, and soak it for hours.
5. In the product: low-data mode, revocable invites, a database, an alert for a searcher who stops moving.
