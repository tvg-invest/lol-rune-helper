# Jungle review (Challenger jungle main) - Nidalee vs Kayn, loss

## 1. Per-tip verdicts

| t | Verdict | Reason / what I would have said |
|---|---|---|
| 1:05 | OK | Right idea (dead at 0:55, start safe). "Skip the first spear" means nothing. "Start blue buff, full clear." |
| 2:06 | OK | Repeats 1:05. Skip. |
| 3:07 | BAD | He was botside (6875,4892). Top is already won (Jax 1/0), so a gank there adds little. "Scuttle, then hover bot - drake 5:00." |
| 3:43 | GOOD | 0/2, bot lost: give drake, farm topside. Correct concession. |
| 4:13 | OK | Right, but three actions in one sentence. "Give drake, farm topside." |
| 4:44 | HARMFUL | Sends a 0/2 level 4 into Kayn's topside camps while Kayn's location is unknown. "Skip" (same message as 4:13). |
| 5:44 | OK | Plan for grubs is fine. |
| 6:27 | OK | Invading while Kayn is dead is valid. But the player was near the drake pit with the drake up and Kayn dead (I infer this from position). "Kayn is dead - start drake with Veigar." |
| 7:03 | GOOD | Best tip of the game. He got 2 grubs. |
| 8:04 | HARMFUL | Grubs were UP but missing from the state. Neeko died 18 s earlier and was already alive. It pulls him off grubs. "Grubs are up - take them now." |
| 9:05 | BAD | Says "Kayn unseen 160 s" when Kayn took a grub at 8:57. Player was fighting at grubs and died one second later. "Skip" (mid-fight). |
| 9:35 | GOOD | Kayn top, so botside camps. Correct. |
| 10:30 | OK | Generic but fine while dead. |
| 11:00 | OK | Two actions. "Kayn is bot - farm topside, recall when you have the gold." |
| 12:01 | BAD | 17 s Smolder window at level 7 and 0/4, with Kayn and Diana (6/0) unaccounted for. Team collapsed. "Push bot wave, only drake if Neeko also dies." |
| 12:31 | GOOD | Correct, just too late (he died 12:37). |
| 13:01 | BAD | Contest Herald at 0/5 while the app says give it. The next tip reverses it. |
| 14:02 | HARMFUL | Kayn had just taken drake (13:25 - not in the coach's feed), so "botside camps" walks into him. He died at 14:23. |
| 14:32 | OK | Control Ward while dead: good habit. |
| 15:03 | OK | Generic "farm safely". |
| 15:33 | HARMFUL | Exactly the user's complaint: "take dragon now". The drake was taken at 13:25 and respawns about 18:25. Herald was the real option. |
| 16:22 | GOOD | 2 down, Kayn bot, so farm topside. |
| 17:22 | OK | Filler. |
| 17:53 | OK | Boots at 18 min is a valid catch. |
| 18:23 | GOOD | Outnumbered, so stay off. |
| 18:53 | OK | Baron concession fine. Missed that the drake respawned at about 18:25. |
| 19:54 | OK | Item plus defend while dead is correct. |

Tally: 6 GOOD, 13 OK, 4 BAD, 4 HARMFUL. 0 of 27 calls skipped.

## 2. Top 5 systemic problems (ranked)

1. **The coach is fed broken objective data. This is the root cause of the "GO TO DRAGON" complaint.**
   - Every objective kill is missing from `recentEvents`: HordeKill at 8:33, 8:51 and 8:57, DragonKill at 13:25, HeraldKill at 18:29.
   - `score` stays at 0 for everything the whole game.
   - `objectives` keeps saying "Dragon up" from 13:25 to 18:53. It drops grubs while they are up (8:04).
   - Turrets come through as raw codes (`Turret_TOrder_L0_P3_...`), so the coach can't tell whose turret fell.
   - `enemyJunglerLastSeen` ignores Kayn's grub (9:05: "160 s").
   - Evidence: 8:04, 9:05, 14:02, 15:33.
   - Note: this is a spectator replay. I can't tell from the files whether a live game has the same gaps (that is an inference).
2. **Kill windows are stale.** It calls plays off deaths that have already expired or are too short for a jungler to walk to (8:04 Neeko already alive, 12:01 17 s, 6:27 11 s). A jungler needs about 25-30 s of travel plus the objective's kill time.
3. **It ignores how far behind he is.** At 0/2 to 0/7 on an early-game champion it still suggests invades and contested objectives (4:44, 12:01, 13:01). It also flip-flops against appTips (13:01 Herald contest, 14:02 give Herald).
4. **No jungle tempo model.**
   - It never says recall, even though he sat on 1239-1685 g from 7:03 to 9:05 (his item gold didn't change).
   - It never ties clear timing to spawn times.
   - Gank-side calls ignore where his clear likely ended (3:07).
   - Spectator CS comes in steps of 10, which hides camp counts.
5. **No silence and too many actions per tip.** 27/27 tips spoken. Repeats (2:06, 4:44, 17:22-18:53 "farm safely") and two-to-three actions per sentence (4:13, 11:00). Tips during fights (9:05, 12:31) arrive after the fight has already decided the outcome.

## 3. Concrete fixes

**Data (all from the Live Client API):**
- Fix the event parser for `DragonKill`, `HordeKill`, `HeraldKill`, `BaronKill` and `AtakhanKill`. If `KillerName` doesn't resolve, the event is still kept. Derive `score` from the feed.
- Rebuild `objectives` from the feed. Drake killed means "Dragon in Xs" (5:00 respawn). Herald and grubs taken means remove them. Grubs spawned means "Void Grubs up".
- Every objective line gets an owner tag, e.g. "Dragon: taken by Kayn(e) 13:25, back 18:25".
- Fix `parseBuilding` for the `Turret_TOrder_L0_P3_*` format, and make objective kills update `enemyJunglerLastSeen`.
- Dead enemies: show `back at mm:ss (window Ns)`.
- Add `junglerDiff`: your level/CS vs theirs and the delta since the last call.
- Add `goldUnspent` and `secSinceLastRecall` (inferred from item changes).

**Prompt - add:**
- "Only name an objective as up if `objectives` says 'up'. Never call an objective that was taken in `recentEvents`."
- "A kill window counts only if the dead enemy is down for 25+ s. Name the respawn in `why`."
- "If you are 0/3+ or 2+ levels behind their jungler: no invades, no contested objectives. Farm your side, cover the lane their jungler is not at, and trade cross-map."
- "Never contradict appTips about an objective unless the numbers changed. Never reverse your own last tip within 90 s without naming the new event."
- "Recall when gold >= 1,100 and no objective spawns within 60 s."
- "Jungle beats: around 3:15 first clear ends, so decide gank / scuttle / recall. Be at drake/grubs 30 s before spawn only if not behind."
- "One action per tip. No 'and then'."

**Prompt - remove:** the laner rules (wave freeze, 8-second rule, mid roam) when the player is the jungler. They pollute the advice ("push bot with Ashe" at 9:05).

**Stay silent (code, not prompt):**
- 2+ ChampionKills within 15 s involving his team.
- The same intent was said within 120 s (filter generic "farm safely").
- Nothing in the inputs changed since the last call.
- Prefer speaking while he is dead or right after a recall.

## 4. Score

Current: **3/10** for a low-elo jungler. A third of the calls are wrong or dangerous, and the good ones are generic. With the data fixes plus the rules above: **6-7/10**. That's the ceiling without positions or camp status.
