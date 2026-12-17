# Testing system

Robot users live short incidents in real browsers, again and again, while a referee checks every screen against the requirements. No AI. It imports none of the product's code.

## Run it

It starts with the app: `docker compose up --build -d`, then open http://localhost:4200 (or **Testing** in the cockpit's top bar). Stop it with `docker compose stop qa`.

**Pause** stops the robots and closes their browsers, which frees the memory (about 2 GB while running). **Deep check** also freezes video, drops live data and takes the drone source offline, which affects everyone using the app. Each round leaves an ended incident named "QA robot drill" in Past incidents.

## How it decides

| Source of truth | Used for |
|---|---|
| What each robot did | Who joined, who sent what to whom, what was marked, who is cut off |
| The simulator's state (`/api/control/state`) | Drone position, height, battery |
| Every other screen | Everyone must see the same thing |
| The tester's own video players | Which drone's picture is really on screen |

Every round plays the same key moments (signal lost and regained, voice note, shared camera, keyboard only, accessibility and button size, both drones, record review) with random actions between them. One more incident is left open and watched for growth and freezing. Messages are timed (3 s limit) and so is joining (8 s).

A rule that fails is given 9 s to come right. It is then **suspected**, replayed to become **confirmed** (or **intermittent**), and cut down to the fewest steps.

It never reads the source code or any bug switch.

## Files

| File | What |
|---|---|
| `src/actions.ts` | What robots can do, including double taps, lost signal, refresh |
| `src/checks.ts` | Speed, voice, camera, keyboard, accessibility (axe-core plus its own contrast measurement) and button size |
| `src/script.ts` | The order of a round |
| `src/soak.ts` | The long-running watch |
| `src/round.ts` | One incident from start to record review |
| `src/rules.ts` | The referee |
| `src/inpage.js` | Reads a screen as a person would see it |
| `src/runner.ts`, `findings.ts`, `shrink.ts` | Keeps going, confirms, shortens |
| `src/server.ts`, `ui.html`, `report.ts` | Dashboard and report |

`npm test` and `npm run typecheck` check the tester itself. `evidence/` holds reports of real problems it found.

## Limits

- Phones and a tablet are imitated (touch, screen density, device name; one on the Safari engine). No real devices. The Safari-engine robot does not walk: it keeps reporting its first location.
- Cutting a robot's network does not stop its video.
- A problem that breaks no rule is not noticed.
- Usability is measured only as button size and keyboard use; it cannot tell whether something is confusing.
- Long running is minutes, not days.
