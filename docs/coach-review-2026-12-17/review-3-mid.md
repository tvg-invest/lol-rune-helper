# Review 3 - Challenger mid laner (mid-jungle 2v2 view)

Inferred roles: Jax top, Veigar mid, Ashe ADC, Xerath support vs Renekton, Kayn, Diana (mid), Smolder, Neeko. The game was decided by the **enemy mid-jungle duo**: Diana went 13/0, and Kayn assisted on most of her kills (9:06, 9:11, 12:30, 12:37, 14:23, 16:19). The coach never mentioned it once.

## 1. Per-tip verdicts

| t | Verdict | Reason / what I would say |
|---|---|---|
| 1:05 | OK | Start on your own side is right. "Skip first spear" makes no sense (Q is how Nidalee clears) |
| 2:06 | BAD | Same as the last tip. Skip |
| 3:07 | OK | Top is a winning lane, but he was in bot-side river. Better: "Gank the lane nearest your last camp" |
| 3:43 | GOOD | Dead, bot lost: give drake, go topside |
| 4:13 | BAD | Repeats 3:43. Skip |
| 4:44 | BAD | Invading Kayn's topside at 0/2 with Kayn unseen. Say "Full clear, be at grubs" |
| 5:44 | OK | Grubs plan is fine, but Diana just hit 6 and solo-killed Veigar. "Diana is 6 - stay near mid, cover Veigar's wave" |
| 6:27 | OK | Kayn respawns in 11 s, so the invade window is tiny. Real point: the Veigar + you 2v2 just won. "Shove mid with Veigar, then grubs" |
| 7:03 | BAD | Pulls Veigar off his wave 56 s early. Diana then shoves and roams freely. "Clear camps, Veigar pushes first, meet at 7:45" |
| 8:04 | HARMFUL | Grubs were UP (missing from the state) and he was next to them. Neeko died 18 s earlier. Sends him across the map |
| 9:05 | HARMFUL | Kayn took a grub at 8:57, but the coach was told "unseen 160 s". Died 1 s later to Diana + Kayn + Renekton |
| 9:35 | GOOD | Overrode the app's bad dragon call correctly |
| 10:30 | OK | Generic, but fine while dead |
| 11:00 | GOOD | Kayn seen bot, so play top: correct cross-map logic |
| 12:01 | HARMFUL | Dragon call with Diana (4/0, +1,850 item gold on Veigar) alive and location unknown. Mid prio never checked. 4 deaths, turret lost, dragon lost |
| 12:31 | GOOD | Correct retreat (too late) |
| 13:01 | OK | Fine |
| 14:02 | OK | Advice is fine, but the state still said "Dragon up" after Kayn took it at 13:25 |
| 14:32 | OK | Control Ward + concede is fine |
| 15:03 | OK | Generic "farm safe", 4th time |
| 15:33 | HARMFUL | "Take dragon" while it was down (taken 13:25). Also misread the RED mid turret as "bot turret fell". This is exactly the "GO TO THE DRAGON" bug |
| 16:22 | GOOD | Two down: retreat |
| 17:22 | GOOD | "Stay with Veigar" is the best mid-jg call of the game, 12 minutes late |
| 17:53 | OK | Boots at 17 min should have been flagged at 10 min |
| 18:23 | OK | Generic. Skip |
| 18:53 | OK | Give Baron, fine |
| 19:54 | OK | Fine. Note the state still said "Dragon up" after Kayn took it at 19:35 |

Count: 5 GOOD, 14 OK, 4 BAD, 4 HARMFUL.

## 2. Five systemic problems (ranked)

1. **The coach is given wrong data.** In this replay's state: drake listed as "up" after it was taken (14:02-15:33, 19:54). Score is "0 dragons, 0 turrets" for all 20 min. DragonKill and HordeKill events are missing from recentEvents (8:33-8:57, 13:25). Grubs vanished from objectives at 8:04 while they were up. Turret names arrive raw (`Turret_TChaos_L1_P3_...`) because `parseBuilding` failed, and the coach guessed the lane wrong (15:33). `enemyJunglerLastSeen` ignores objective kills (9:05).
2. **Stale kill reactions.** "X just died, go now" when the window had already closed: 6:27 (11 s respawn), 8:04 (kill 18 s old), 12:01, 15:33 (6 s respawn). The coach does not subtract walk time.
3. **No mid lane awareness.** The coach never checked mid priority before an objective (12:01), never tracked Diana's roams, and never saw the Diana + Kayn duo.
4. **Calls that assume a position.** "Gank top now" while he was bot (3:07). "Gank bot" while he stood at grubs (8:04).
5. **Repetition and noise.** 27 tips in 20 min. About 8 are paraphrases, and the skip rule never fired.

## 3. Concrete fixes

**Data (all from the Live Client API):**
- Objective state comes from the event feed. A DragonKill sets dragon to "down, respawn in 300 s" (same for the others). Score is counted from events. If the feed and the timer disagree, send `dragon: unknown` and never `up`.
- Fix `parseBuilding` for the `Turret_T(Order|Chaos)_L(0|1|2)_P(1-4)` format: L0 = bot, L1 = mid, L2 = top. Make sure Horde, Dragon and Herald events reach `recentEvents`.
- `enemyLastSeen` for **all 5 enemies**: update on any kill, assist or objective event, with the lane inferred from the victim's role or the objective pit. This gives `enemyMid: Diana, seen bot 14 s ago`.
- `laneDiff` per lane: level, CS and item-gold difference (e.g. `mid: Veigar vs Diana lvl -1, +30cs, -2050g`) as a prio proxy.
- `duo`: enemy pairs with 3+ shared kills or assists (e.g. `Diana+Kayn`).
- `playerLastArea`: the area of the last event the player took part in (objective, kill, death), plus its age.
- For every dead enemy: `window = respawnSec - 20` (walk time). Send it only when it is above 0.

**Prompt rules to add:**
- "Never tell the player to take an objective unless it is listed as `up` and no kill event for it exists since. If its status is `unknown`, skip."
- "Only build a play on a dead enemy if `window` is at least 15 s."
- "Before any Dragon, Grubs or Herald call, check mid. If the enemy mid is ahead (+1 level or +1,000 g) and alive with unknown location, or your mid is dead, do not contest. Say 'Give it, take <other side>'."
- "If a `duo` exists and one of them shows in the feed, treat both as there. Say 'Kayn and Diana are bot - play top'."
- "Never pull the mid off his wave. Include the mid only as 'after Veigar shoves', and at most 30 s before spawn."
- "Without `playerLastArea` under 30 s old, no 'now' calls across the map. Use 'next' plus a condition."
- "When the enemy mid hits 6, or gets 2+ kills, before 10 min: one tip to cover or track mid."
- Remove "dead = pressure or invade" and replace it with "dead with window over 30 s = objective or invade on the side you are on".

**Stay silent when:** the tip paraphrases any of the last 3 tips, the player is dead and it is not a buy tip, there is no new event since the last tip, or the only advice left is "farm safely" and he has already heard it. Hard cap: 1 tip per 60 s outside urgent events (about 10-14 per 20 min).

## 4. Score

Today: **3/10** for a low-elo jungler. All 4 HARMFUL tips were objective or kill-window calls, where a beginner trusts the voice most. With the data fixes plus the rules above: **6-7/10**. With no positions or camp status, staying quiet more often is the realistic win.
