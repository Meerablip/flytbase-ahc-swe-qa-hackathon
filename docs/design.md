# Live Incident Response: design document

## What I built, in short

- **A product.** A shared live space for an emergency, such as a fire at an industrial site.
  - Everyone joins from a link.
  - Everyone sees the same map, drones, video, people, marks and messages.
  - Afterwards there is a record that can be replayed.
- **A testing system.** Pretend users run the real app all the time and report what is wrong.
- **Switchable bugs.** Buttons that really break the app, to check whether the testing system notices.

---

## 1. How I structured the build

I did not ask for everything at once. I went in steps, and each step had to work before the next.

1. **Understand first.**
   - The agent read the starter project and explained it to me.
   - It changed nothing until I approved a plan.
2. **Join and see.** Start an incident, invite, join, live map, drones and video.
3. **Talk and point.** Messages, urgent alerts, marks on the map, requests to the drone team, sending later when the signal is weak.
4. **Look back.** Briefing for late joiners, shift change, replay and the record.
5. **Test.** The testing system.
6. **Break it on purpose.** The bug buttons.
7. **Score the tester.** Switch on each bug and time it.
8. **Fair test.** A second agent wrote bugs the tester had never seen.

---

## 2. How I directed the agent

- **One main agent** (Claude Code) did the building.
- **I made the big decisions:**
  - Build every requirement rather than a cut-down list.
  - The tester must be a friendly web page, not something typed into a terminal.
  - It must keep checking the app and show problems as they appear.
  - No AI inside the tester.
  - The bug buttons must create real faults, not pretend alarms.
- **The agent suggested, and I approved:**
  - Using robot users that act like real people.
- **I checked the work myself:**
  - I tried the app in the browser.
  - When the map spilled over the side panel, I sent a screenshot and it was fixed.
  - I asked why the tester used so much memory and where the Pause button was.
- **The agent had to prove each step:**
  - The code checks and code tests had to pass.
  - Features were tried in real browsers.
- **A second, fresh agent** was used once.
  - Its only job was to add two bugs.
  - It was told not to look at the tester, the scoring script or the notes.
  - This mattered because the main agent wrote both the tester and the first bugs.

---

## 3. The product's architecture

### The parts

```
 People's browsers
   |  live updates and requests           | video
   v                                      v
 backend  <---- drone data ---- simulator   video server
   |                                           ^
   |  "may this person watch?" ----------------+
   v
 one record file for each incident
```

- **Frontend:** the screens people see (React).
- **Backend:** the server that checks who you are and shares updates (Node).
- **Simulator:** pretend drones that send position, battery and so on.
- **Video server:** turns clips into live video, and accepts a phone camera.
- **Protocol:** one shared description of the data, so all parts agree.
- **Docker:** each part runs in its own box, so one command starts everything.

The starter gave the cockpit, control panel, simulator and video server. The incident features are new.

### Important decisions, in plain words

- **The server is the only source of truth.**
  - A screen shows what the server has confirmed.
  - So two people cannot end up with two different versions.
- **The record is a list that only grows.**
  - Every change is added as a new line. Old lines are never edited.
  - Each line carries a fingerprint of the line before it, so tampering shows.
  - Replay and review are built from this list.
- **Old information must never look current.**
  - Every live item says Live, Delayed, Stale, Disconnected or Unavailable.
  - Video says Live only while new pictures are actually being drawn.
- **A weak signal must not lose work.**
  - A message written without signal waits on the phone.
  - It has its own ID, so it is sent once, not twice.
- **Joining must take seconds.**
  - No account. A link, a name and a role are enough.
  - The link opens one incident only.
  - Ending the incident cuts off data and video.
- **A person stays in charge of the drone.**
  - Anyone can ask for a drone to look somewhere.
  - The drone team decides.

### Main simplifications

- One server, not several.
- Files instead of a database.
- No HTTPS. So a real phone cannot share its location or camera yet.
- No accounts. Anyone with the link can join while the incident runs.
- A link cannot be cancelled during an incident.
- No special low-data mode.
- Drones and their video are simulated.
- Phones and tablets are imitated, not real.

---

## 4. Why this is hard to test

A normal test says "click this, and you should see *Saved*". The right answer is fixed. Here it is not.

- **Maps** are pictures that move and zoom. No text says where a person is.
- **Video** can say Live over a frozen picture. The wrong drone's picture looks perfectly normal.
- **Live data** changes every second, so there is no single correct number.
- **Many users:** a fault can show only between two people, while each screen looks fine alone.

### My answer: build the truth, then compare

- **Map**
  - The tester reads where a dot sits on the screen.
  - It turns that back into a real location, using the map's centre and zoom.
  - It compares it with where that robot or drone really is.
  - More than 20 metres out for a person is a fault.
- **Video**
  - It takes a tiny copy of the picture, waits, and takes another. No change while it says Live means frozen.
  - It plays each drone's video itself and checks which one your screen matches.
  - After an incident ends, it checks that an old viewing link receives nothing.
- **Live data**
  - It asks the simulator what was really sent in the last few seconds.
  - When signal is lost, nothing on that screen may still say Live.
- **Many users**
  - Five robot users, each in their own browser.
  - The tester keeps a diary: who joined, who sent what to whom, who moved, who lost signal.
  - Every screen is checked against the diary. Screens get up to 9 seconds to catch up.

---

## 5. The testing system

### How it is put together

```
 robot users (5) ---> the running app
        |  what each screen shows
        v
     referee  <--- the diary, the simulator, the other screens,
        |          the tester's own video players
        v
 repeat the failure ---> cut it to the fewest steps ---> web page and report
```

- It runs in its own box, beside the app.
- It uses none of the app's code.
- It never reads the bug switches.
- It only does what a user can do: tap, type, look, lose signal, refresh.

### The five robot users

- **Olive**, the owner, on a desktop.
- **Cyrus**, the commander, on a phone.
- **Farah**, from the fire service, on a phone.
- **Pavel**, from the police, on a tablet.
- **Meena**, a medic who joins late, on the iPhone browser engine.

### What happens in one round (about 90 seconds)

1. Olive starts an incident. Others join, double-clicking Join on purpose.
2. A message is sent and timed.
3. A mark is drawn and renamed.
4. One phone loses signal, writes a message, misses a change, and comes back.
5. An urgent message, a voice note and a shared camera.
6. A message written using only the keyboard.
7. A check of accessibility and button sizes.
8. Meena joins late.
9. Someone watches one drone, then the other.
10. The incident ends. Access and the record are checked.

- **Fixed moments** happen every round, so nothing important is left to luck.
- **Random actions** are mixed in, so no two rounds are the same.
- **One extra incident** stays open, to catch screens that freeze or keep growing.

### How it decides what is correct

- **Who should see what** comes from the diary. A private message must reach only the chosen people.
- **Where things are** comes from the diary and the simulator.
- **What video should show** comes from the tester's own players.
- **What the record should say** comes from the diary.
- **Limits** cover the rest:
  - a message arrives within 3 seconds;
  - joining takes no more than 8 seconds;
  - buttons are at least 24 pixels;
  - button text has enough contrast to read;
  - a screen left open does not keep growing.

The rules describe **correct behaviour**, not particular bugs. So a fault is found by what it breaks.

### What you see

- A web page saying **Healthy**, **Possible problem** or **Broken**.
- The robots' screens, live.
- For each problem: what broke, the steps to repeat it, and a screenshot.
- A report to download.
- A **Pause** button.

---

## 6. New methods, agent skills and orchestration

### Testing methods

- **Robots with a memory.** What they did is the answer sheet.
- **Fixed moments plus random actions.**
- **Repeat and shorten.** A failure is run again to confirm it, then cut to the fewest steps.
- **Scoring the tester.** A script switches on one bug at a time and records whether it is caught, and how fast.
- **A blind second agent** to write bugs the tester was not built for.

Testing with a model of what should happen is a known idea. What is mine is how it is applied to maps, video, live data and several users.

### Changes to the test setup

- A separate browser for any robot that loses signal, because cutting one stalled the others.
- A go-between so browsers inside Docker can receive video.
- A drawn moving picture instead of a real camera.
- The tester measures text contrast itself, because the usual library missed some.

### Skills and orchestration

- **I did not write custom agent skills.**
- I added the testing commands to `AGENTS.md`, the file of instructions agents read.
- Orchestration was simple: one main agent in steps, and one fresh agent for the blind test.

---

## 7. Which levels and categories are covered

### Level 1: what one user sees and does

- **Visual:** pages scrolling sideways, a map spilling out, buttons that cannot be reached.
- **Responsive:** phone, tablet, desktop and iPhone engine.
- **Functional:** actions do what they claim.
- **End to end:** the whole journey, from start to record.

### Level 2: does the screen match the data

- **API and data:** readings match the simulator; outsiders are refused.
- **Map:** people and drones are in the right place.
- **Video:** right drone, moving picture; voice notes have sound.
- **Telemetry:** values are current and labelled honestly.

### Level 3: users, time, failures and load

- **Many users:** five screens compared.
- **Saved state:** refresh, and the closed record.
- **Network:** signal lost and regained.
- **Performance:** message and joining times.
- **Long running:** one incident left open.
- **Usability:** button size and keyboard use.
- **Accessibility:** a standard checker plus our contrast check.
- **Security:** people who left, ended incidents, private messages, video.
- **Audit:** the record is complete, in order and names the right person.

---

## 8. The bugs I chose

### Are they real?

- **Yes.** Each switch turns on a piece of wrong code inside the app.
- Anyone using the app sees the problem.
- They are not fake error messages.
- The tester is not told which one is on. "Surprise me" hides it from me too.
- They are all switched off by default.
- They are separate from the starter's **faults**, which imitate bad conditions such as lost data.

I chose mistakes a real user would run into and be harmed by.

### The 15 bugs

**Level 1**

- Double-clicking Join adds you twice.
- On phones, the Acknowledge button is off the screen.

**Level 2**

- After reconnecting, your old position replaces your new one.
- Switching drones keeps showing the first drone's video.
- The picture freezes but still says Live.
- Voice notes arrive with no sound.

**Level 3**

- A message written without signal is sent twice.
- Video keeps playing after the incident ends.
- A changed area never reaches someone who was offline.
- The record credits a change to the wrong person.
- Messages take five seconds to arrive.
- A screen left open keeps growing.
- Button text is too faint to read.
- Map buttons are too small to tap.
- Stopping your camera leaves it streaming.

### Do they cover the levels?

- All three levels: 2 bugs in level 1, 4 in level 2, 9 in level 3.
- **But not every category has a planted bug:**
  - none for plain visual looks;
  - none for a journey that cannot be finished;
  - none for API data or drone readings.
- The tester checks these, but no planted bug has proved that it catches them.

### Results

- **All 15 are caught**, each in 17 to 89 seconds.
- Each report has a title, a plain description, the steps and a screenshot.
- The first run caught only 14. It missed the faint text, I had the tester fixed, and ran it again.

### The two unseen bugs

- **Renaming a mark removes the people assigned to it.**
  - **Missed.**
  - Why: the robots never assign anyone, so there was nothing to lose.
  - Fix: have a robot assign people, then check the names survive a rename.
- **One Acknowledge clears all urgent messages.**
  - **Caught in one run out of two.**
  - Why: it needs two urgent messages waiting for one person, which happens only by chance.
  - Fix: make that situation a fixed moment of every round.

Nothing was added to the tester to find these two.

### False alarms

- The aim: with no bug on, the app reads Healthy.
- The last check: **Healthy for 7 full rounds, about 15,000 checks**.
- **But false alarms did happen** while building, and they were the tester's mistakes. They are listed in section 11.
- So one report is marked "suspected" until it is seen again.

---

## 9. Keeping cost and flakiness down

### Cost

- No AI while testing, so a run costs nothing in model calls.
- About 2 processor cores and 2 GB of memory while running.
- Pause closes the robots' browsers and frees it.

### Flakiness (results that change for no good reason)

- Screens get time to catch up before being judged.
- A failure is repeated, and marked confirmed or intermittent.
- One report per rule, not the same one many times.
- Long-running readings must be wrong twice in a row.
- A robot that loses signal has its own browser.
- Faults the tester causes on purpose are cleaned up by the tester.

---

## 10. Tools and models used

- **Agent:** Claude Code.
- **Model:** Claude Sonnet 5.5, for both the main and the fresh agent.
- **Product:** TypeScript, React, Node, socket.io, MediaMTX, Docker.
- **Testing:** Playwright (drives the browsers), axe-core (accessibility).
- **No AI runs inside the product or the tester.**

---

## 11. Problems and odd things we faced

### Real faults in the app

- **The incident owner could read other people's private messages.**
  - Found by the testing system. Nobody planted it.
  - Cut down to 5 steps, then fixed.
  - This is the best proof that the tester works.
- **Map markers were unnamed buttons for screen readers.** Found by the tester, fixed.
- **A black video was labelled Live.** Fixed.
- **The map spilled over the side panel.** I spotted it, fixed.
- **A camera said it was live while sending nothing.** Fixed.
- **Everyone seemed to "reconnect" right after joining.** Fixed.
- **Two map pictures were missing in the finished build.** Fixed.

### False alarms: the tester was wrong

- It said the journey could not be finished. The browser was blocking video on a made-up page.
- It said the record named the wrong person. The tester expected different words.
- It said handover failed. The robot had not acknowledged an urgent message first.
- It said a no-go area could not be drawn. The robot was too fast and tapped under a toolbar.
- It said Meena was 125 metres from where she was. The iPhone test browser kept reporting its first location.
- It said a shared camera could not be watched. It had asked a person to watch their own camera.

All are fixed. The last two appeared only after longer running, so more may exist.

### Misses: the tester did not notice

- Faint button text, on the first scoring run.
- People removed from a mark (unseen bug).
- All urgent messages cleared at once, in one of two runs.

### Seen once and not explained

- The **Stop my live video** button did not appear within 12 seconds, during a run with a bug on.
- A late joiner's page took over 7 seconds to load. Probably a busy computer.

### Other difficulties

- The test camera gave no picture, so the robots draw one.
- Taking one robot offline stalled the others.
- The starter's 3D terrain key is rejected, so the cockpit shows a flat map.
- After the tester grew, it needed much more memory. Pause was changed to free it.
- The tester leaves many practice incidents in the saved records.

---

## 12. My judgement: what I chose and why

- **A web page for the tester,** so anyone can see the health of the app without a terminal.
- **No AI in the tester,** so it is cheap, fast, and gives the same answer each time.
- **Robot users instead of fixed scripts,** because maps and live data have no fixed right answer.
- **Real bugs behind switches,** because a pretend alarm would prove nothing.
- **A tester that shares no code with the app,** so it cannot share the app's mistakes.
- **Files instead of a database,** because one server is enough to show the idea.
- **Imitated devices,** because of time. This is the biggest thing not proven.
- **Reporting misses openly,** because fixing the tester after seeing a bug would only show it can be taught.

### What I learned

- The tester only tests what the robots actually do.
- Random actions are not enough for rare situations. They need to be scripted.
- A clean run is not proof. Longer running found new false alarms.

### What is not covered

- Robots never draw lines or search sectors, assign people, or redraw marks.
- They never use replay controls, search, filters, print or download.
- A fault that breaks no rule is not noticed. Screens are not compared as pictures.
- The server is never restarted during testing.
- "Long running" means minutes, not days.
- The tester finds buttons by hidden name tags in the app.

---

## 13. What I would do next with two more weeks

1. **Close the gaps found.**
   - List every feature, and check each has a robot action and a rule.
   - Script rare moments, such as two urgent messages at once.
2. **Real devices.**
   - Add HTTPS.
   - Test on real phones and tablets, with real cameras and microphones.
3. **A fairer score.**
   - Have other people plant bugs.
   - Measure how many are missed.
4. **Better checking.**
   - Compare pictures of the screen to catch layout faults.
   - Restart the server during tests.
   - Run for hours.
   - Run the tester after every change.
5. **The product.**
   - A low-data mode for weak signal.
   - Links that can be cancelled.
   - A database.
   - An alert when a searcher stops moving.
