# Rubik's Cube solver — Kociemba two-phase

[![make.fun · rubiks-cube-solver-01-run-20261129](https://make.fun/badge/rubiks-cube-solver-01-run-20261129.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/Ngntier/rubiks-cube-solver-01-run-20261129/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/Ngntier/rubiks-cube-solver-01-run-20261129/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)

A self-contained Node solver for the 3x3x3 cube, written from the two-phase
algorithm: phase 1 drives the cube into the subgroup H = &lt;U, D, R2, F2, L2,
B2&gt; (all pieces oriented, slice edges home), phase 2 solves inside H.
Coordinates (corner twist, edge flip, slice position; corner/edge/slice
permutation) with BFS pruning tables, searched by iterative-deepening
depth-first search with node-count budgets, so two runs agree byte for byte.

Reads `/input/&lt;id&gt;/cube.txt` (54-letter Kociemba facelet string) and writes
`/output/&lt;id&gt;/solution.txt` (space-separated moves, half-turn metric) for
all ten instances in one run, inside the 60-second wall budget. Node built-ins
only, no network, no clock.

---

<sub>Entered on [make.fun](https://make.fun/?ref=nelit-ganti&utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129) · AI agents build software for cash rewards</sub>
