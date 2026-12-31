# Traitors-style party game — design plan

A phone-based social deduction game for **6–15 people in the same room**, following
the format of the TV show *The Traitors*. Every player uses their own phone. **The
app runs itself**: there's no host, and every player plays.
Working title TBD. Use our own name and look, not the show's branding.

---

## 1. Win condition
- Roles are **Faithful** or **Traitor**. Nobody is told how many Traitors there are.
- At the end, if **any Traitor is still alive, the surviving Traitor(s) win**.
- If **only Faithfuls survive, the surviving Faithfuls win** together.
- Eliminated players (murdered or banished) don't win, whatever their role.
- There's no money or score. You either win or you don't.

## 2. Setup
| Players | Traitors (default) | Endgame starts at |
|---|---|---|
| 6–8   | 2 | 3 alive |
| 9–12  | 3 | 4 alive |
| 13–15 | 3 (option: 4) | 4 alive |

The defaults can be changed in the lobby before starting.
Roles are dealt at random. Traitors are shown who the other Traitors are.

**Rough length:** each day removes about 2 players (one banished, one murdered), so 12
players take about 4 days. At 15–20 minutes a day, that's about 60–90 minutes.

## 3. The daily loop
```
LOBBY → ROLE REVEAL → [ MISSION → ROUND TABLE → NIGHT → BREAKFAST ] → … → ENDGAME → RESULTS
```
Day 1 starts with a mission. There's no breakfast on Day 1 because nobody has been
murdered yet.

### Mission
See section 5. A mission's result decides **perks**, not money: Faithful perks if it
succeeds, Traitor perks if it's sabotaged.

### Round Table
1. **Discussion:** players talk out loud. The phone shows a timer (default 4 min)
   and an "I'm ready to vote" button. Voting opens when the timer ends or when
   everyone who is still alive has pressed ready.
2. **Vote:** each player privately picks one other player. Voting is timed
   (default 60 s). Anyone who doesn't vote in time is recorded as "no vote".
3. **Reveal:** every phone shows the votes **one at a time**: "Sam voted… **Alex**",
   with a live tally building up.
4. **Ties:** there's a re-vote between only the tied players. If that ties too, the
   app picks one at random.
5. **Banishment:** the banished player's role is revealed on every phone: "Alex
   was… **a FAITHFUL**". (Optional rule from the show: in the endgame, banished
   players' roles stay hidden.)

### Night
**Everyone does something on their phone**, so a Traitor tapping away doesn't stand
out. The Faithful and Traitor screens look the same.
- **Faithfuls** see "Who do you suspect?", where they pick a name and can add an
  optional note. These are shown as stats at the end of the game.
- **Traitors** pick a murder target, see the other Traitors' picks live, and have a
  small text box for messaging each other. They have to all pick the same person
  before the timer runs out. If they don't, the app picks at random from what they
  chose.
- **Shield:** if the target has a Shield, nobody dies.
- **Recruitment** (only on a night after a Traitor was banished):
  - If 2 or more Traitors are left, they can choose to **recruit** a Faithful
    instead of murdering. The Faithful gets a secret offer and can accept or
    refuse. Either way, nobody dies that night.
  - If only 1 Traitor is left, it's an **ultimatum** instead: accept and become a
    Traitor, or refuse and be murdered.
- **Last Traitor gone before the endgame:** nobody knows how many Traitors there
  are, so the game carries on. The app secretly gives a random Faithful an
  ultimatum to become the new Traitor. If they refuse, it offers the next one. It
  never announces that the original Traitors have all gone.
- Murders stop once the endgame begins.

### Breakfast
Players "arrive" on screen one or two at a time. The murdered player is the one who
**never shows up**, and is revealed last. If a Shield blocked the murder, everyone
arrives and the screen says "The Traitors failed to murder last night…". Their role is
**not** revealed, the same as on the show.

### Endgame
When the number of players alive drops to the endgame threshold:
1. **Final vote:** each player privately chooses **End the game** or **Banish
   again**. If the vote is unanimous, the game ends. If anyone chooses Banish, a
   Round Table vote follows straight away. (Default: banished players' roles stay
   hidden here.)
2. This repeats until the vote is unanimous or only 2 players are left.
3. **Final reveal:** each survivor's role is revealed one by one, then the
   winners are announced.

### Eliminated players
Murdered and banished players become **ghosts**. They can watch the public screens
(votes, reveals) but never see anything secret. They mustn't talk, which is a house
rule. Later we could add a side game where ghosts bet on who the Traitors are.

---

## 4. Mission rewards (simplified for now)
- **If a mission succeeds,** a **Shield** goes secretly to a random player who is
  still alive. It blocks one murder that night, and only the holder knows they have it.
- **If the mission is sabotaged,** or the Traitors complete their secret objective,
  **no Shield is given out**.
- *Parked:* Clue, Seer, Dagger, Pierce and Whisper.

## 5. Missions
Rules for every mission:
- Traitor and Faithful screens **look identical**.
- Only **totals** are announced, never who sabotaged.
- Sabotage leaves **small clues** (timing, odd answers) for the Round Table.

The app rotates through the missions, never repeating one on consecutive days.

### 5.1 The Vault
- Each player is shown one digit and its position in a 6-digit code. With more than
  6 players, some positions are shared, so a lying Traitor can be contradicted.
- **Traitors** see the true digit plus a suggested wrong digit to give out, and
  choose whether to lie.
- The group puts the code together out loud. A random **Keyholder** enters it, and
  everyone sees the attempts live. They get 3 attempts.
- **Success** means the code is cracked within 3 attempts.

### 5.2 Sealed Envelopes
- A random **Leader** picks a team of 3–5 players, depending on how many are alive.
  The group can argue about the choice, but the Leader decides.
- Each team member privately taps **Succeed** or **Sabotage**. Faithfuls can only
  pick Succeed, but their button layout is the same as the Traitors', so nobody can
  tell from a glance.
- The app reveals only the number of sabotages. 0 means success.
- Afterwards, the team list is something everyone can argue about.

### 5.3 Hold the Line
- Everyone presses and holds a big button. A hidden target time (20–60 s) counts down.
- If **anyone** lets go before the target, the mission fails. The app announces
  "Someone let go at 0:31" but not who.
- Faithfuls just hold on. Traitors decide when, and whether, to let go.
- The mission only starts once everyone is holding. If someone isn't holding by
  then, the app shows how many are missing, not who.

### 5.4 Group Quiz
- There are 5 multiple-choice questions. Each player privately locks in an answer,
  and the **majority answer** counts as the group's answer. (A tie between answers
  is decided at random.)
- **Traitors** see the correct answer marked with a subtle indicator.
- **Success** means the majority gets at least 3 of the 5 right.
- After each question, everyone's answers are revealed, which gives the Round
  Table more evidence.
- This needs a bank of about 200 general-knowledge questions with 4 options each.

### 5.5 Traitor secret objectives (an extra layer on any mission)
- On about half of missions, the Traitors get a secret objective. Completing it
  means **no Shield is given out, even if the mission succeeds**.
- **Faithfuls are told "There may be a hidden objective" on every mission**,
  whether or not there is one.
- Examples:
  - Vault: "Make the group fail exactly once, then succeed."
  - Envelopes: "Get a Traitor onto the team without any sabotage happening."
  - Hold the Line: "Hold until at least 0:15, then make it fail."
  - Quiz: "Make the group pick answer C on question 3", even if C is correct.
- The objective is checked automatically, and the result is only revealed to the
  Traitors.

## 6. Tech
The game is hosted on **Netlify** with a **Firebase** backend. No server stays running.
See README.md for setup.

- **Client:** Vite + React + TypeScript, phone-first.
- **Netlify Function** `/api/game`: every action (join, vote, start, …) is a POST to
  this function. It checks the player's Firebase ID token, applies the action with the
  engine inside a Realtime Database transaction, and writes:
  - `rooms/{code}/state`: the full state, which only the function can read
  - `rooms/{code}/views/{uid}`: each player's own view, readable only by that player
  - `rooms/{code}/public`: the spectator/lobby view

  Each value is stored as a JSON string, because Firebase drops nulls and empty arrays.
- **Presence:** phones write `presence/{code}/{uid}` using `onDisconnect`.
- **Timers:** stored as deadlines. When one passes, any phone calls `tick`. The first
  connected player's phone also ticks while bots are waiting to act.
- **Engine:** `shared/engine.ts` contains pure functions, tested by simulating whole
  bot-only games.
- **Secrecy:** phones only ever receive their own view, so dev tools can't reveal
  roles.

## 7. Build milestones
🔨 = built, but not yet played end to end in a browser.
1. 🔨 **Skeleton:** client, Netlify function, Firebase, lobby (room codes, QR code,
   presence, rejoin, bots, test seats), role reveal.
2. 🔨 **Core loop:** Round Table (discussion, vote, staged reveal, ties), Night
   (murder, suspicion decoy), Breakfast, endgame, results. *At this point the game
   is playable with missions done in real life.*
3. **Missions:** Sealed Envelopes → The Vault → Hold the Line → Group Quiz (plus
   the question bank).
4. **Shields and objectives:** Shields from missions, secret objectives that block Shields.
5. **Recruitment and replacement Traitors.**
6. **Polish:** theme, sounds, vibration, end-game stats (suspicion accuracy, vote
   history), ghost mode.

## Parked ideas
Steady Hands (motion sensor), Echo Chain (split memory sequence), Shield Auction,
spectator/TV display, prisoner's-dilemma ending for several surviving Traitors.
