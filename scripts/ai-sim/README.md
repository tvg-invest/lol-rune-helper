# AI live-coach simulator

Afspiller en rigtig kamp (klientens match + timeline) gennem live-coachen og AI live-coachen, 10 sek. ad gangen.

1. Læg `game-<id>.json`, `timeline-<id>.json` (fra LCU `/lol-match-history/v1/games/<id>` og `/game-timelines/<id>`) og `history.json` i `data/`.
2. `node sim.js <id> --dry` - gratis: tæller kald og gemmer de data, Claude ville få.
3. `node sim.js <id> --model claude-haiku-5-5 --max 0.05` - rigtige kald (koster penge; nøglen i `.key`).
4. `node replay.js data/<sim>.json claude-opus-5-5 180,520,... --max 0.3` - samme data til en anden model.

Simulatoren kender ikke items midt i kampen (skønnes fra slut-items og brugt guld), liv/mana eller OP.GG (wincons, jungle-plan).
