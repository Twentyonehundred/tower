# Turret: design (as built)

A phone-based social deduction game for **6–15 people in the same room**, following
the format of the TV show *The Traitors*, with our own name and look. Every player
uses their own phone. **The app runs itself**: there's no host, and every player plays.

**Pacing principle:** the game never rushes people. There are no countdowns. Each
step moves on when everyone present is ready, or when the person whose turn it is
presses their button. The talking happens out loud, in the room.

---

## 1. Win condition
- Roles are **Faithful** or **Traitor**. Nobody is told how many Traitors there are.
- At the end, if **any Traitor is still alive, the surviving Traitor(s) win**.
- If **only Faithfuls survive, the surviving Faithfuls win** together.
- Eliminated players (murdered or banished) don't win, whatever their role.

## 2. Setup
| Players | Traitors (default) | Endgame starts at |
|---|---|---|
| 6–8   | 2 | 3 alive |
| 9–15  | 3 | 4 alive |

Lobby settings:
- the number of Traitors and the endgame size (both can be overridden)
- whether banished players' roles stay hidden during the endgame
- which missions can come up
- testing options: bots, quick mode, minimum players

Roles are dealt at random. Traitors see who the other Traitors are.

### House rules (for now)
- Only a player named **Chris** can become the host.
- Any name containing "pee" or "poo" becomes **Probably Henry** (numbered if there
  are several). Both live in `shared/names.ts` and are easy to remove.

### Host mode (optional)
One person can press **"I'll be the host instead of playing"** in the lobby. They
leave the player list and run the game like the presenter:
- a gold host panel always shows the one thing to press next (start the mission,
  open the vote, reveal a vote, next person, reveal the banished player's role…);
- they can skip waiting for "ready" presses;
- they can hold a box to see who the Traitors are (and the Traitors' objective);
- there's no Round Table timer, and players can't move steps on themselves.

If the host's phone goes away, the game falls back to players moving on by majority.

## 3. The daily loop
```
LOBBY → ROLE REVEAL → [ MISSION → ROUND TABLE → NIGHT → BREAKFAST ] → … → ENDGAME → RESULTS
```

### Role reveal
Each player holds a box to see their role. Everyone presses "I know my role" to
continue. The header has a small "Hold: role" button for checking again at any time.

### Mission
The steps are briefing (everyone ready) → play → result (majority presses Continue).

### Moving on
Buttons that move everyone on (Continue, Go to the Round Table, Next question…)
need **more than half** of the players still in (and here) to press them. Names of
who has pressed are shown. In host mode only the host presses these.
See section 5.

### Round Table
1. **Discussion:** a 2-minute timer (20 s in quick mode; none with a host).
   Voting opens when everyone presses "I'm ready to vote", or the time runs out.
2. **Secret vote:** each player picks someone and can change their mind until
   everyone has voted.
3. **Going round the table:** players speak in seating order (join order),
   starting from a random person. Every phone shows the current speaker. That
   person explains their vote, presses **Reveal my vote** (the name appears on
   every phone), then presses **I'm done, next person**. A tally builds up as
   votes are revealed.
4. **Ties:** there's a re-vote between only the tied players. If that ties too,
   the app picks one at random.
5. **Banishment:** the banished player gives their final words, then presses
   **Reveal my role**, which shows it on every phone. Then a majority presses
   Continue. In the endgame, banished players' roles stay hidden by default.

If the person whose turn it is is a bot or away, anyone can press for them.

**Messages:** all game long, every living player has the same Messages box: private messages to any other player,
"My notes" (only you see them), and for Traitors a Traitors' chat. So typing at the table doesn't give a Traitor away.

### Night
Everyone does something on their phone, so nobody stands out by tapping.
- **Faithfuls** pick who they suspect most. These picks are shown as stats at the
  end of the game.
- **Traitors** pick a murder target and see each other's picks live. There's a
  chat box if more than one Traitor is left. They must all pick the same person.
- **Shield:** if the target holds a Shield, nobody dies. Shields last one night.
- **Recruitment** (only on the night after a Traitor was banished): the Traitors
  can switch to Recruit and choose a Faithful, who gets a secret offer.
  - If 2 or more Traitors are left, the Faithful can refuse, and nobody dies.
  - If only 1 Traitor is left, it's an **ultimatum**: refusing means being
    murdered, Shield or not.
- **Last Traitor banished before the endgame:** the game carries on. The castle
  secretly gives a random Faithful an ultimatum to become the new Traitor. Nobody
  else is told.

### Breakfast
Players "arrive" on screen one at a time. The murdered player never shows up. If
nobody died (a Shield, or a recruitment), everyone arrives. Murder victims' roles are
not revealed. Everyone presses ready to start the next day's mission.

### Endgame
When the number alive drops to the endgame size, murders stop:
1. **Final vote:** each player chooses **End the game** or **Banish again**.
   Everyone sees the choices. If the vote is unanimous, the game ends. Otherwise
   there's another Round Table.
2. This repeats until the vote is unanimous or only 2 are left.
3. **Final reveal:** going round the table, each survivor reveals their own role.
   Then the winners are announced, along with every player's role and the night
   suspicion stats.

### Eliminated players
Eliminated players keep watching. They can still press their own reveal buttons
(e.g. a banished player's role reveal), but they never see anything secret. They
stay quiet, as a house rule.

---

## 4. Mission rewards
- **If a mission succeeds,** a **Shield** goes secretly to a random player who is
  still alive. Everyone can privately check whether they got it, by holding the box.
- **If the mission fails, or the Traitors complete their secret objective, no
  Shield is given out.** If a mission succeeds but no Shield is given, the result
  screen says the Traitors completed their objective, which is a clue in itself.
- *Parked:* Clue, Seer, Dagger, Pierce and Whisper.

### The pot
Every mission pays money into a game-long **pot**, shown in the header at all times:
- **Sealed Envelopes:** £1,500 if it succeeds.
- **The Vault:** £2,000 / £1,500 / £1,000 if it opens on attempt 1 / 2 / 3.
- **The Balloon:** whatever is cashed in (£100 per pump), even if short of the line.
- **Group Quiz:** £400 per correct group answer.

A **failed** mission still pays at least **£500**, so the pot is rarely empty.

At the end the surviving Faithful split it, or the surviving Traitor(s) take it.
It's for bragging rights, but it gives everyone a reason to push their luck.

## 5. Missions
These rules apply to every mission:
- Traitor and Faithful screens look the same.
- Only totals are announced, never who sabotaged.
- Sabotage leaves small clues for the Round Table.

The game works through every enabled mission in random order before any repeats,
and never runs the same mission twice in a row.

### 5.1 Sealed Envelopes
- A random **Leader** picks a team of about half the players still in (at least 3,
  never everyone), so a Traitor has room to hide. The group can lobby the Leader.
- Each team member seals **Succeed** or **Sabotage** in secret. Faithfuls see the
  same two buttons, but theirs can only seal Succeed.
- The app announces only the number of sabotages. Any sabotage means the mission
  fails.

### 5.2 The Vault
- The code has one box for every two players (3 to 5 boxes). **Every box is held by
  two players** (three for some boxes when there are spare players), so a lie shows
  up as two people saying different numbers for the same box. The group has to
  decide who to believe, rather than the wrong box pointing straight at the liar.
- **Traitors** see their true digit plus a suggested fake one to give out instead.
- The group puts the code together out loud. A random **Keyholder** types it in.
  There are 3 attempts, and each attempt shows which digits were right.

### 5.3 The Balloon
- The balloon goes round the table in a random order. On your turn you pump it 1,
  2 or 3 times, in front of everyone. Each pump is worth £100. If the person whose
  turn it is is away (or a bot), anyone can pump for them.
- It bursts at a hidden point between 12 and 26 pumps. Each Faithful privately
  sees a range of 6–10 pumps that contains the burst point, different for each
  player. **Traitors know the exact point.**
- Anyone can vote **Cash in** at any time. Voters' names are shown, and votes can be
  taken back. When more than half of the present, living players agree, the money
  goes into the pot.
- It succeeds only if cashed in at 10 pumps or more. A burst means no money and no
  Shield, and everyone sees whose turn it burst on.

### 5.4 Group Quiz
- 5 questions. Everyone answers privately, and the **most popular answer** counts
  for the group. Ties between answers are decided at random.
- **Traitors** see a tiny dot on the right answer.
- Everyone's answers are shown after each question. Getting 3 or more right
  succeeds.
- There's a bank of 66 questions, and none repeat within a game until the bank
  runs out.

### 5.5 Traitor secret objectives
About half of missions come with one. Faithfuls are always told there *may* be one.
- **Envelopes:** get a Traitor onto the team with no sabotage at all, *or* make
  sure exactly one envelope is sabotaged.
- **Vault:** make sure the first attempt is wrong, *or* let the Vault open only on
  the final attempt.
- **Balloon:** always "Make the balloon burst", and everyone is told so in the
  rules. (Other missions have a secret objective about half the time.)
- **Quiz:** make the group get question 3 wrong, *or* make the group score exactly 3.

Traitors see their objective in the secret briefing, and whether they completed it
on the result screen.

## 6. Tech
The game is hosted on **Netlify**, with **Firebase Realtime Database** for state and
anonymous sign-in. No server stays running. See README.md for setup.

- **Client:** Vite + React + TypeScript, phone-first.
- **Game function** `/api/game` (`server/function.ts` → `server/handler.ts`): every
  action is a POST. The function checks the Firebase ID token, then runs the engine
  inside a Realtime Database transaction on `rooms/{code}`, which holds:
  - `state`: the full game state, which only the function can read
  - `views/{uid}`: each player's own view, readable only by that player
  - `public`: the spectator/lobby view
  - `presence/{uid}`: written by each phone using `onDisconnect`

  Values are JSON strings, because Firebase drops nulls and empty arrays. If nothing
  changed, the function writes back exactly what it read, so routine nudges don't
  slow down other players' requests.
- **No server running between requests:** phones nudge the game with `tick` while
  bots are playing, when a deadline has passed, and now and then so that players who've
  gone away don't hold things up.
- **Away players:** steps don't wait for anyone who is disconnected.
- **Double presses:** turn buttons (reveal/next/continue) carry the step they were
  pressed for, so two people pressing at once only moves things on once.
- **Patchy Wi-Fi:** choices highlight instantly, actions that are safe to repeat
  are retried once, and an offline banner shows when the connection drops.
- **Engine:** `shared/engine.ts` is pure logic, tested by simulating hundreds of
  bot-only games plus rule-by-rule tests.
- **Housekeeping:** rooms not touched for 3 days are deleted when new games are
  created.

## 7. Status
Done: lobby, roles, all four missions, secret objectives, Shields, round-the-table
reveals, night and recruitment, breakfast, endgame, results, the test table, bots,
and a theme.

Ideas for later:
- sound effects
- a spectator/TV display for a big screen
- more mission types (Steady Hands, Echo Chain, Shield Auction)
- parked perks
- a side game for ghosts
- a bigger question bank
- a prisoner's-dilemma ending for several surviving Traitors
