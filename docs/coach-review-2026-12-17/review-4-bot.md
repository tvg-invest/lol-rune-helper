# Review 4 - bot side / dragon (Challenger ADC/support lens)

## 1. Verdicts

| t | Verdict | Reason / what to say instead |
|---|---|---|
| 1:05 | OK | Safe start fine. |
| 2:06 | OK | Repeat of 1:05 - skip. |
| 3:07 | BAD | Renekton just respawned, top already won. He was bot side (3:00 pos, inferred): "Hover bot river, drake at 5:00." |
| 3:43 | OK | Conceding drake right; "bot is dead" false. |
| 4:13 | OK | Repeat - skip. |
| 4:44 | BAD | 0/2 invading Kayn's camps, Kayn unseen. Skip or "Clear topside, grubs at 8:00." |
| 5:44 | OK | Missed that drake sat free (up 5:00-13:25). |
| 6:27 | BAD | 11 s death timer is no invade window. He was near the pit (timeline): "Kayn dead - start drake with Veigar now." |
| 7:03 | OK | Right place, wrong reason (Renekton respawns in 4 s). |
| 8:04 | HARMFUL | Neeko was already alive (no DEAD tag). Grubs had just spawned next to him - coach's list dropped them. |
| 9:05 | HARMFUL | Kayn took a grub at 8:57 in the same pit; coach said "unseen 160 s" and sent him cross-map. He died 1 s later. |
| 9:35 | GOOD | Enemy bot alive + fed, Kayn top: farm bot side, no drake. |
| 10:30 | OK | Herald 4.5 min away, "grubs area" is gone - skip. |
| 11:00 | GOOD | Kayn bot -> topside with Jax. Textbook cross-map. |
| 12:01 | OK | Real window (Smolder + Neeko dead) but 17 s timer, Diana 4/0, Kayn near bot: "only with Veigar". Got collapsed. |
| 12:31 | GOOD | 3 down, back off. |
| 13:01 | OK | Bot T1 fell = drake is theirs: "Push top with Jax." Flipped Herald plan 60 s later. |
| 14:02 | OK | Generic. |
| 14:32 | OK | Repeat - skip. |
| 15:03 | OK | 4th "farm safely" - skip. |
| 15:33 | HARMFUL | Drake taken 13:25 (next 18:25), state said "up"; Neeko back in 6 s. The "GO TO DRAGON" bug. |
| 16:22 | GOOD | Kayn + Diana bot, 2 down: topside. |
| 17:22 | OK | Fine while dead. |
| 17:53 | OK | Boots overdue - should have been said at 13:01 in base. |
| 18:23 | GOOD | Outnumbered - wait. |
| 18:53 | OK | Real threat was air drake 5v5: "Don't contest drake, stay with team." |
| 19:54 | OK | Fine (gold unknown though). |

5 GOOD, 16 OK, 3 BAD, 3 HARMFUL. Most OK = filler.

## 2. Top 5 systemic problems

1. **Objective state is wrong.** Dragon "up" 14:02-17:53 after Kayn took it 13:25; Herald "up" at 18:53 after Kayn took it 18:29; score shows 0 dragons/heralds/turrets for both teams all game; grubs vanish from the list when they spawn (8:04); HordeKill events at 8:33/8:51/8:57 are missing from recentEvents at 9:05; turret codes not parsed ("Turret_TOrder_L0_P3_..."). Directly caused 15:33. Cause not visible in these files (spectator feed or parsing) - verify.
2. **Stale death windows.** Tips built on kills whose victim is already alive or about to be: 8:04 (Neeko alive), 7:03 (4 s), 15:33 (6 s), 6:27 (11 s -> invade). No rule ties respawn time to how long the action takes.
3. **Enemy jungler tracking ignores objective kills and the second threat.** Kayn at grubs 8:57 not registered (9:05). Diana - fed mid roamer, involved in 9 of our deaths - never treated as a bot/drake threat (12:01, 9:05).
4. **Cross-map whiplash.** No idea where the player is, so it sends him to the far side: 3:07 (top from bot), 8:04 and 9:05 (bot from grubs). Herald plan flips 13:01 -> 14:02.
5. **No bot-lane model -> no real dragon logic.** It never compares Ashe+Xerath vs Smolder+Neeko (by 10:30: 4,750g vs 7,100g item gold, Smolder 6/1), so it says "take drake" when bot is losing (12:01, 15:33) and missed the free 8-minute drake when Kayn was dead next to the pit (6:27).
6. (Runner-up) Filler: 8 "farm safely" tips 13:01-18:53; invented CS gaps ("4 CS behind" at 6:27, both showed 30cs; API CS moves in 10s).

## 3. Fixes (implementable)

**Data (all from Live Client API):**
- Build objectives from the event feed: `dragon: up | in Ns | unknown`, `lastTakenBy`, grubs `up (x/3 left)`. If spawn time has passed and you cannot confirm it is still up, send `unknown`, never `up`. Fix parseBuilding for the `Turret_T{Order|Chaos}_L{0|1|2}_P{1|2|3}` format (L0=bot, L1=mid, L2=top). Make score count from events.
- Update `enemyJunglerLastSeen` from objective kills: Dragon -> "bot river", Grubs/Herald -> "top river", plus any kill/assist.
- Add `enemyRoamers`: fed mid/support (kills >= 3, alive) with last-seen lane.
- Add `lanes`: per lane, our pair vs theirs - levels, item gold diff, deaths in last 60 s, turret status -> `ahead | even | losing`.
- Add `playerLastArea` from his last kill/death/assist and the area of his previous tip, with seconds ago.
- Precompute `windows`: for each dead enemy, seconds left. Drop kills from recentEvents once victim is alive.

**Prompt rules to add:**
- "Only use an enemy death as a reason if respawn left >= 25 s for dragon, >= 30 s for grubs/Herald, >= 45 s for Baron, >= 20 s for an invade. Never mention a death of someone who is alive."
- "Call dragon only if: up or spawns <= 45 s, AND (enemy jungler dead, or seen top <= 30 s ago, or both enemy bot laners dead with >= 25 s), AND bot or mid is not `losing`, AND no fed enemy roamer is unaccounted for. If bot is `losing` or our bot turret fell: concede dragon and name the trade (grubs, Herald, top plates, enemy topside camps)."
- "Gank bot only when: our bot not `losing` by > 1 level / 800 g, enemy jungler known topside or dead, and ideally 30-90 s before dragon. Never gank bot right after our bot died. When bot is losing, the jungler plays the side where the enemy jungler is NOT and with the lane that is winning (here Jax)."
- "Do not send the player to the opposite map half from `playerLastArea` unless the window is >= 45 s or the move is to safety. Do not reverse your last tip without a new event."
- "Never claim a CS gap under 20. Never state the player's KDA aloud."

**Silence (skip=true):** player dead and tip would equal last one; same category ("farm safely/avoid fight") in either of last 2 tips; objective > 90 s away and nothing changed; objective state `unknown`.

## 4. Score

Current: **3/10** for a low-elo jungler - mostly generic filler, and 3 of the few strong calls were wrong data that got him killed or sent to a dead dragon. With the fixes: **6-7/10** - stops lying about objectives, makes correct cross-map and drake calls, and goes quiet otherwise. Without positions/vision the ceiling is about 7.
