# Review 2 - Challenger macro / shotcaller view

## 1. Per-tip verdicts

| t | Verdict | Reason / what I would have said |
|---|---|---|
| 1:05 | OK | Safe own-side clear is right; "skip first spear" is noise. |
| 2:06 | BAD | Repeat of 1:05. Skip. |
| 3:07 | BAD | He was bot side (x6875,y4892). Jax already 1/0 and winning. Better: "Finish bot side, take crab, play near bot for dragon." |
| 3:43 | OK | Giving dragon while dead and bot lost is right. |
| 4:13 | BAD | Third "give dragon"; "gank when ready" is not an action. Skip. |
| 4:44 | HARMFUL | Invade Kayn's camps at 0/2 with Kayn unseen and Diana ahead. Should be "clear your top side, grubs at 6:00." |
| 5:44 | GOOD | Farm, then grubs with the winning top laner. |
| 6:27 | OK | Kayn dead 11 s is too short for a deep invade. "Take his nearest camp, then go to grubs." |
| 7:03 | GOOD | Grubs with Jax prio while Renekton is dead. Result: 2 of 3 grubs. |
| 8:04 | BAD | Grubs WERE up (missing from objectives) and he stood next to them; Neeko had already respawned. Should be "Grubs are up - take them now with Jax." |
| 9:05 | HARMFUL | Cross-map dragon call from top side. Kayn took a grub at 8:57 (event missing, coach thought "unseen 160 s"). Should be "Kayn is at grubs - back off and recall, you have 1.7k." |
| 9:35 | OK | Farming is fine. |
| 10:30 | OK | Generic. Herald is 270 s away, too early to mention. |
| 11:00 | GOOD | Kayn bot, so play top. Correct cross-map logic. |
| 12:01 | BAD | Correct window in theory (Smolder dead), but a 0/4 jungler, a slow dragon, Kayn last seen bot and Diana unknown. Better: "Smolder dead - push bot and take plates with Ashe." Next 45 s: 4 deaths, turret, dragon. |
| 12:31 | GOOD | Right call, but too late; he died 6 s later. |
| 13:01 | OK | Herald talk while enemies (alive, fed) took dragon 24 s later. Better: "They will start dragon - push top with Jax." |
| 14:02 | GOOD | Give Herald, play the other side. Red mid turret fell at 14:59. |
| 14:32 | OK | Fine while dead. |
| 15:03 | OK | "Farm safely" again. Skip. |
| 15:33 | HARMFUL | Dragon was NOT up (taken 13:25, respawns ~18:25). This is the user's "GO TO THE DRAGON" bug. |
| 16:22 | GOOD | 2 down, enemy jungler and mid seen bot, so leave. |
| 17:22 | OK | Fine. |
| 17:53 | OK | Boots at 18 min: this should have come at the first back around 7:00. |
| 18:23 | OK | Duplicates the app tip. Skip. |
| 18:53 | GOOD | Give Baron. It missed that dragon had respawned (Kayn took it at 19:35). |
| 19:54 | OK | Fine while dead. |

Tally: 7 GOOD, 12 OK, 5 BAD, 3 HARMFUL. Seven of the "OK"s are "farm safely" filler.

## 2. Top 5 systemic problems (ranked)

1. **The objective state is wrong, and the coach trusts it.** No objective event reaches `recentEvents` (Horde 8:33-8:57, Dragon 13:25, Herald 18:29 missing). `score` stays 0/0/0 all game. Grubs missing from `objectives` at 8:04, "Dragon up" 14:02-18:23 while dead, Herald "up" after Kayn took it. Turrets arrive as raw codes (`parseBuilding` fails). Inferred: parsing breaks on the replay feed - verify live. Evidence: 8:04, 9:05, 13:01, 15:33.
2. **No idea where the player is, so it gives cross-map orders.** Evidence: 3:07 (top gank from bot side), 8:04 (bot gank while at grubs), 9:05 (push bot then dragon from top), 4:44.
3. **Death windows ignore respawn timers.** Neeko was already alive at 8:04, and Kayn had 11 s left at 6:27. A window is only real if it lasts longer than the walk plus the objective.
4. **No stable plan when behind; it flip-flops.** On dragon it says give (3:43, 4:13, 4:44), take (9:05), forget (9:35), take (12:01), take (15:33). In between it says "farm safely". Pick a plan per game state; change it only when the state changes.
5. **Jungle fundamentals are missing; the coach is generic and repeats itself.** Never said "recall" in 20 min while he held 1.2-1.7k unspent 7:00-9:00 (timeline; coach had no gold in replay). Boots first at 17:53. No tempo toward the next objective, no CS benchmark (44 jungle CS at 10 min). "Farm safely" ~10 times = noise.

## 3. Concrete fixes

**Data (all from the Live Client API):**
- `objectives`: derive from the event feed (DragonKill +300 s, HordeKill/Herald/Baron per patch timers). Never mark anything "up" without either a spawn time passed AND no kill event since. Add a `confirmed: false` flag if the feed looks empty (e.g. no events at all for 3+ min after a spawn). Fix `score` and turret parsing (lane + tier), and include `takenBy` + time.
- `playerZone`: infer from the player's last kill/assist/death/objective event: victim role → lane, objective → pit. Include `secAgo`. If >60 s old: `unknown`.
- `windows`: list enemies dead with `respawnSec`; mark a window only if respawn ≥ 25 s.
- `teamGoldDiff` (sum itemGold), `state`: ahead / even / behind (>1.5k) / far behind (>4k).
- `jungleTempo`: player CS vs benchmark (~4.5/min at 0-10 min, my estimate), plus estimated camp-clear times from CS jumps (+4 per camp) → "camps likely back at mm:ss" (inferred, label as estimate).
- `unspentGold` (live only) and `minutesSinceLastBack` (from itemGold jumps).

**System prompt - add:**
- "Never tell the player to go to an objective that is not listed as UP or spawning within 45 s. If objective data is unconfirmed, do not call objectives."
- "Only give a location order (gank X, go to Y) if `playerZone` is that side of the map or the action is 'on your way'. Otherwise phrase it as the next step after the current clear."
- "A kill window needs respawnSec ≥ 25. Never mention a champion as dead if he is alive."
- "If state is behind/far behind: do not start Dragon/Herald/Baron unless 2+ enemies are dead with ≥25 s respawn AND the enemy jungler is dead or last seen on the opposite side under 30 s ago. Otherwise say what to take on the opposite side (camps, wave, plates before 14:00)."
- "Once you have chosen a plan (give/contest an objective), keep it until an event changes numbers, objective state or enemy jungler side."
- "Jungler checklist each call: recall if unspentGold ≥ 1,100 and no objective within 60 s; boots by first or second back; tell him his CS gap vs benchmark at most once per 5 min."

**Remove:** "gank X now" without zone; "be at pit 30-60 s before" when behind; vague "farm safely" as a standalone tip.

**Stay silent (skip=true) when:**
- the tip would match any of the last 3 tips in meaning
- the player is dead and the tip is not a buy
- the app tip already says the same thing
- the coach is about to say "farm safely" with no new information

Target: 8-12 spoken tips per 20 min, not 27.

## 4. Score

Now **3/10**: a quarter of the tips are wrong, driven by bad objective data and cross-map orders. With the fixes, I estimate **6.5/10** - without positions it can never call ganks precisely, but objective state, windows, give-vs-trade, recalls and tempo cover most of what a low-elo jungler needs.
