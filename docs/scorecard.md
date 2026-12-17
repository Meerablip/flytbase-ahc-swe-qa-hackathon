# Scorecard: what the testing system catches

One bug switched on at a time. Run on 12/17/2026, 7:00:15 PM with `node scripts/score-bugs.mjs`. A bug counts as caught only if the matching rule fired within 6 minutes.

**Caught 15 of 15.**

| Bug | Category | Result | Time to report | What the tester reported |
|---|---|---|---|---|
| Double-clicking Join adds you twice | Functional (L1) | Caught | 19 s | people.duplicate |
| A message written without signal is sent twice | Network recovery (L3) | Caught | 36 s | messages.duplicate |
| After reconnecting, your old position replaces your new one | Map (L2) | Caught | 40 s | map.person-wrong |
| Switching drones keeps showing the first drone’s video | Video (L2) | Caught | 47 s | video.wrong-drone |
| The picture freezes but still says Live | Video (L2) | Caught | 29 s | longrun.video |
| Video keeps playing after the incident ends | Security (L3) | Caught | 78 s | access.video-after-end |
| A changed area never reaches someone who was offline | State (L3) | Caught | 38 s | map.area |
| The record credits a map change to the wrong person | Audit (L3) | Caught | 89 s | record.wrong-person |
| On phones the Acknowledge button is off the screen | Responsive (L1) | Caught | 33 s | layout.ack |
| Messages take five seconds to arrive | Performance (L3) | Caught | 17 s | performance.delivery |
| A screen left open keeps growing | Long running (L3) | Caught | 54 s | longrun.nodes |
| Button text is too faint to read | Accessibility (L3) | Caught | 41 s | a11y.color-contrast |
| Map buttons are too small to tap | Usability (L3) | Caught | 39 s | usability.targets |
| Voice notes arrive with no sound | Voice (L2) | Caught | 35 s | voice.silent |
| Stopping your camera leaves it streaming | Security (L3) | Caught | 49 s | camera.stays-on |

These bugs were written by the same author as the tester, so this shows the checks work, not that unknown bugs would be found.

## Unseen bugs

A fresh agent, told not to look at the tester, planted two more. No expected report was written in advance; each ran for 6 minutes and the reports were read by hand. Nothing was added to the tester to detect them, though two false alarms were fixed along the way.

| Bug | Category | Result |
|---|---|---|
| Renaming or redrawing a mark unassigns its people | Functional (L2) | **Missed** in a 6 minute run (4 rounds). The robots never assign anyone |
| Acknowledging one urgent message acknowledges them all | State (L3) | **Caught in 1 of 2 runs**: "An urgent message did not interrupt its recipient". Needs two urgent messages waiting for one person |
