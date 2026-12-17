# Review an AI live coach for League of Legends, as a Challenger player

The user (a low-elo jungle player) runs a companion app whose "AI live coach" (Claude Opus, called ~every 30-60 s and on
big events) speaks ONE short tip out loud during the game. He says it "often says things that make no sense" (example from
him: "GO TO THE DRAGON NOW" while all his jungle camps are up). Your job: review the coaching critically from your
Challenger perspective (given in your task) and tell us exactly what is wrong and how to fix the coach.

Files (read all):
- tips.json - 27 real tips the coach gave in the first 20 min of one of his real games (a loss), each with the exact
  state the coach saw, where the player really was / his real gold & jungle CS (from the match timeline), and what
  actually happened in the next 90 s. Tips were in Danish at the time - translate in your head.
- system-prompt.js - the JSON schema, principles and system prompt the coach runs with (app now in English).
Constraints of the data source (cannot change): Riot Live Client Data API only. Available: all 10 champions, levels,
items, KDA, CS, the kill/objective/turret event feed, game time, objective spawn timers, own gold/HP/mana in a real
game. NOT available: positions of anyone, jungle camp status, wards/vision, enemy cooldowns, minimap. No screen reading.

Deliver (write to the output file named in your task, markdown, max ~900 words, plain hyphens only - never long dashes):
1. Per-tip verdict table: tip time | GOOD / OK / BAD / HARMFUL | one-line reason (what a Challenger would have said instead,
   or "skip" if silence was better).
2. The 5 most important systemic problems, ranked, each with evidence (tip times).
3. Concrete fixes: exact rules/wording to add/remove in the system prompt, data the coach should get (only from the
   available sources above) and when it should stay silent. Be specific enough to implement directly.
4. Score the coaching 1-10 for a low-elo jungler and say what score the fixes would give.
Be honest and blunt. Do not invent facts not in the files; when you infer, say so.
