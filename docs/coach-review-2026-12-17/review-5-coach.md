# Review 5 - Challenger coach for low-elo junglers

## 1. Per-tip verdicts

| t | Verdict | Reason / what I would have said |
|---|---|---|
| 1:05 | OK | "Full clear from your own buff." Drop "skip the first spear" (means nothing). |
| 2:06 | BAD | Repeats 1:05. Skip. |
| 3:07 | BAD | "Gank top", but he was bot side and died bot 36 s later. The coach can't know where his clear ended. Skip. |
| 3:43 | OK | He's dead, drake in 76 s. Giving it up is fine. |
| 4:13 | BAD | Repeats 3:43. Skip. |
| 4:44 | HARMFUL | Sends a 0/2 jungler to invade Kayn's topside while Kayn is unseen. |
| 5:44 | OK | Good shape: finish camps, then grubs at a set time. |
| 6:27 | BAD | Kayn has 11 s left on his death timer. That isn't an invade window. Skip. |
| 7:03 | GOOD | Grubs in 56 s, go. The reason (Renekton dead, 4 s left) is irrelevant. |
| 8:04 | HARMFUL | Neeko had already respawned. Grubs were up but missing from the state, so the coach pulled him off them. |
| 9:05 | HARMFUL | Kayn took a grub at 8:57 but the state said "unseen 160 s". He was mid-fight and died 1 s later. Silence. |
| 9:35 | OK | Kayn seen top, so play botside. "Catch up on CS" is not an action. |
| 10:30 | OK | Dead, plan for the respawn. |
| 11:00 | OK | Kayn bot, so topside. "Ready for Herald" 4 min out is filler. |
| 12:01 | OK | Smolder dead, Neeko dying: starting drake is textbook. Diana's roam wasn't visible. |
| 12:31 | GOOD | 3 allies dead, back off. |
| 13:01 | OK | Herald plan fine. The "why" text "0/5" is tilt fuel. |
| 14:02 | BAD | Reverses 13:01 with no new info. "Avoid Kayn" can't be done. |
| 14:32 | OK | Dead, buy tip. But it should be "Buy boots", not a Control Ward. |
| 15:03 | BAD | "Farm safely" again. Skip. |
| 15:33 | HARMFUL | "Take dragon now" when it was NOT up (Kayn took it at 13:25). The state wrongly said "up". |
| 16:22 | GOOD | 2 down, Kayn and Diana bot, go topside. |
| 17:22 | OK | Dead, but again no "Buy boots". |
| 17:53 | OK | The boots tip is right but 5 min late. "Avoid Diana" can't be acted on. |
| 18:23 | GOOD | Outnumbered, farm your side. |
| 18:53 | OK | Giving up Baron is fine. "Far from Kayn and Diana" can't be acted on. |
| 19:54 | GOOD | Dead, shoes, defend with the team. |

Tally: 5 GOOD, 12 OK, 6 BAD, 4 HARMFUL.

## 2. Top 5 systemic problems

1. **The coach's state is wrong.** After Kayn's 13:25 take, the objectives said "Dragon up" until it respawned around 18:25 (leading to 15:33). Grubs vanished once they spawned (8:04). `score` stayed at 0 dragons/turrets all game. DragonKill and HordeKill never reached `recentEvents`. Turrets arrived as raw codes, and at 15:33 the coach read an enemy mid turret as "bot turret fallen". This is the source of the "GO TO DRAGON" nonsense. It may only happen in spectator/replay mode (inferred - verify on live).
2. **Jungler tracking ignores objectives.** Kayn's grub (8:57) and drake (13:25) never updated `enemyJunglerLastSeen` (9:05).
3. **Stale kill feed.** "Neeko just died" was 18 s old and she was alive (8:04). Renekton had 4 s left (7:03).
4. **Commands that need positions.** "Avoid Kayn/Diana", "gank top", "invade". A Silver player can't act on these.
5. **Too much talk, repetitive, tilting.** One tip every 44 s. About 12 of 27 say "farm safely". The "why" lines list his deaths. It talks during fights (9:05). It never gave the one fix that mattered: boots (none until after 17:53).

## 3. Fixes

**Data (all from Live Client Data):**
- Rebuild objective timers from events: drake back 300 s after a DragonKill, grubs "up" until all are killed. Fill `score` from events. Pass objective kills into `recentEvents`. Set `enemyJunglerLastSeen` from the objective KillerName.
- Parse `Turret_T(Order|Chaos)_L(0-2)_P(1-3)` (L0 = bot, L1 = mid, L2 = top).
- Add `deadEnemies` with remaining seconds, and `missingCore: "no boots"` after 8:00.
- Optional: `myCsLast60s`. If it's 0 while he's alive, he isn't farming (an inferred proxy).

**Add to the system prompt:**
- "You never know where anyone is, including the player. Never say gank, invade, avoid <champion>, or come here."
- "Say 'now' about an objective only if it is listed as up AND the enemy jungler is dead ≥20 s, or 2+ enemies are dead ≥15 s. Otherwise: 'After this camp, go to X.'"
- "Cite an enemy death only from `deadEnemies` with ≥15 s left."
- "If any ChampionKill happened in the last 10 s: only 'Back off - N down', or skip."
- "Dead player: buy first (boots if missing), then one direction."
- "Never mention his deaths or KDA, in `say` or in `why`."
- "If the last tip still holds, skip. Change the plan only when there's a new event."
- "Far behind: one plan ('Farm near your towers, group for the next objective'), at most every 3 min."
- Format: ≤8 words, verb first. "Drake now - Kayn dead."

**Cadence:** at most once per 90 s outside triggers. Cap of 12 tips per 20 min.

**Save for the post-game review:** the 0:55 invade death, the 0/8 pattern, CS vs Kayn, the boot timing.

## 4. Score

Now: **3/10**. Four tips actively hurt, and the good ones say what he'd do anyway. With the fixes: **6-7/10**. Most of the gain comes from correct objective data and silence. Without positions it can't get much above 7.
