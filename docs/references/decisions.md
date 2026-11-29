# Rejected and reversed decisions

What the owner rejected or reversed, and why. Never edit, add to or remove from this file: bring any proposed change to the owner, and change it only after he explicitly authorizes that exact edit in chat. A reversal restructures the entry it reverses.

## Models and services

- **Clerk for sign-in.** Rejected September 22: "obviously it makes sense to just stick with Supabase".
- **Railway.** Removed September 12 and again September 24: "Railway is out of our stack... get rid of all the code related to it and all skills".
- **Sentry (August 18) and vitest unit tests (May 21).** Removed; no reason recorded. PostHog replaced Sentry.

## Tooling and process

- **Agents adding to this file, and a tabled-items list in it.** Reversed October 2: "AGENTS.md telling agents to append dated decisions is absolutely wrong"; "I decide what goes in decisions.md. It's not additive"; "my tabled items, no... I don't need that table over there."
- **Worktrees and parallel builds** (allowed September 28). Reversed October 2: "Worktree is not allowed, parallel is not allowed."
- **Five issues built in order** (September 23 and 24). Replaced September 28 by one feature: "I am done planning ... literally every single thing".
- **Deleting legacy code slice by slice** (the assistant's recommendation). Overruled September 24: clear the ground first so no session is biased by old code.
- **Keeping the labs in the working tree** (September 27: "leave them as they are"). Reversed September 28: archived to a tag and deleted.
- **A browser-walking verify step.** Removed August 8 to 10 and rejected again September 23: "Okay, no browser walking step". Screenshots came before load, it was blind to runtime errors, ports clashed and handoffs between pages were missed.
- **Skill exposure and a bundle-check hook.** Rejected September 24: "screw the skill setup... too much complication for no damn reason".
- **A live-facts snapshot in the lane brief, and the assistant's PostHog alert.** Dropped September 24: "no need to bother about it".
- **Disabling or pruning what external CLIs already have** (safe mode, catalog pruning). Rejected September 29: "do not disable anything they currently have active. Just add the new stuff."
- **cstack and pstack.** Rejected as installs September 23 (the assistant's call, he did not object): a rival flow and a repeat of the retired verify step.
- **Review lanes dropped.** The Terra lane, September 24: "just get rid of the old Terra lane completely from every lane". Cursor best-of-n, September 24: it picks one winner where a review wants every lane's findings. The Opus lane as a Claude subagent, September 29: CLI reviewers run the same review from Claude Code and Codex.
- **September 29 same-day reversals.** Pinned Claude versions ("For Claude, it makes sense to use the aliases for Claude, plain and simple"); Sol as the advice default and QC without Astra ("Keep Astra as the default in the default console, as well as in feature and amend critique"; "in the QC critique, add Astra also"); one Astra detailed draft, corrected to Fable and Astra each drafting and reconciling.

## Design

- **The old look: the navy/blue palette, "not green, red", the old fonts (Nunito Sans, Source Sans 3, JetBrains Mono, then Open Sans) and the Claude Design path with stock Mira.** Reversed by the October design restart: all of it was removed, and color is allowed where it carries meaning ("Color for functional stuff is fine"; green, amber and red for healthy, warning and failure).
- **The generic design skills** (frontend-design, design-review, web-design-guidelines, emil-design-eng, beautiful-shadows, react-bits-developer-tool; earlier framer-motion-animator and ui-ux-pro-max). Retired October 2: "Everywhere, anything design-related, you can get rid of it".
- **Text plan approval before any render for a change of look.** Reversed October 2: directions are rendered and judged first ("the less I have to see, the better").
