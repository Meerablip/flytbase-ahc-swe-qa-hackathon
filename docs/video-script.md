# Video script and demo order (about 8.5 minutes, limit 10)

Speak it in your own words, in your own voice (no generated voice-over). The bold lines are what to show.

## What the video must contain

| Required | Section below |
|---|---|
| Ten minutes at most | Timings add to about 8.5 |
| About 1 minute demo: switch on 1 or 2 bugs, show them caught | 3 |
| Your architecture | 4 |
| How you used and orchestrated agents | 5 |
| What you built for testing: methods, skills, harness changes | 6 |
| A link anyone can open | After recording |

## Before recording

1. `docker compose up -d`, then open these tabs: cockpit (http://localhost:4010), control panel (http://localhost:4000/dashboard), testing page (http://localhost:4200).
2. Bugs: **All off**. Testing page: **Clear results**, then wait until it says **Healthy**.
3. Have a private window ready for the second person, and `docs/design.md` open in preview for the diagrams.
4. Do one practice run of the bug demo.

## 1. What this is (30 s)

**Cockpit.** "FlytBase gave a drone cockpit for one operator. I built live incident response on top of it, a testing system that uses the app like real people, and switchable bugs to prove the testing works."

## 2. The product (1.5 min)

**Click Start incident, copy the invite link, join in the private window as Fire.**
Show quickly:
- both people on the map, **Place me**, and a no-go area drawn by one appearing for the other;
- an urgent message and **Acknowledge**;
- the drone's video and readings, labelled Live;
- **End incident**, then **Past incidents** and the replay.

## 3. Demo: catching bugs (1 min)

1. **Testing page:** "Five robot users are using the app now. It says Healthy."
2. **Control panel → Bugs:** turn on **Messages take five seconds to arrive**. "The tester is not told."
3. **Testing page:** wait for the problem (cut the waiting out of the video). Show the title, the steps and the screenshot.
4. Turn it off, turn on **Double-clicking Join adds you twice**, and show that one too.
5. **All off.**

These two were reported in about 20 seconds when scored. **Surprise me** also works, but it can pick a slow one or one of the two unseen bugs, so practise first if you use it.

## 4. Architecture (2 min)

**Show the two diagrams in `docs/design.md`.**

Product:
- "Screens, one backend, a drone simulator and a video server."
- "The server is the only truth, so everyone sees the same thing."
- "Every change is one line in a record that cannot be edited; review and replay come from it."
- "Everything carries its age, so old information never looks live."
- "What I simplified: one server, files instead of a database, no HTTPS."

Testing system:
- "It runs beside the product and uses it only as a user would."
- "The robots do the actions, so the tester knows what every screen should show."
- "It compares screens with that, with each other, with the simulator, and the record with what happened."
- "Rules describe correct behaviour, not particular bugs."

## 5. How I used and orchestrated agents (1 min)

- "One main agent, Claude Code. It read the code and planned before changing anything."
- "It built in stages I could try in a browser. I reported what looked wrong, with screenshots."
- "I made the calls: a web page rather than a terminal, no AI inside the tester, real bugs behind buttons."
- "To test the tester fairly I used a second, fresh agent. It wrote two bugs without being allowed to look at the tester."

Say only what you did and agree with; change anything that does not sound like you.

## 6. What I built for testing (1.5 min)

**Show the testing page and `docs/scorecard.md`.**
- **Robot users with a memory of what they did**, which is what lets a rule judge any screen.
- **Fixed key moments plus random actions**, so nothing important is left to luck.
- **Replay and shorten:** a failure is repeated, then cut down to the fewest steps.
- **A long-running watch** on one incident left open.
- **Harness work:** each user who loses signal gets a separate browser; a proxy lets browsers in Docker reach video; a drawn camera picture stands in for a real one.
- **A scorecard script** that switches on each bug and times the tester.
- "I did not write custom agent skills. I added the testing commands to `AGENTS.md`."

## 7. Results, limits, next (1 min)

- "All 15 planted bugs caught, 17 to 89 seconds. The first run missed faint text, so I made the tester measure contrast itself."
- "It also found a real one nobody planted: the incident owner could read other people's private messages. Fixed."
- "Then a second agent, which never saw the tester, added two bugs. One got through: renaming a sector silently removed the person assigned to it, and my robots never assign anyone. The other was caught in one run of two, because the robots only send two urgent messages at once by chance."
- "That tells me what to do next: check the robots against the feature list, and script the rare situations."
- "Limits: phones are imitated, and a fault that breaks no rule goes unnoticed."
- "With two more weeks: real devices, bugs written by other people, picture comparison, running it on every change."

## After recording

Upload as **unlisted YouTube**, Loom or Google Drive set to "anyone with the link", then open the link in a private window to check it plays.

## Questions they may ask

| Question | Short answer |
|---|---|
| Does the tester know which bug is on? | No. It never reads the switches or the code. |
| What would it miss? | Anything no rule describes: wrong wording, a layout that looks bad but works, slow leaks over hours. |
| Why no AI? | Cost, speed and repeatability. A rule gives the same answer every time. |
| How do you avoid false alarms? | Waits for screens to agree, replays failures, long-running readings must repeat. |
