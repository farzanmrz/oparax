# Oparax roadmap

The short product summary. The work in flight is the sales bot app's GitHub issue; what the owner rejected or reversed is [references/decisions.md](references/decisions.md); every cost is in [references/cogs.md](references/cogs.md). Earlier versions of this file, with the monitoring product Oparax used to be, are in git.

Rewritten November 29, 2026 (owner: "Roadmap and AGENTS.md need to change to represent this new project").

## The product

In the owner's words (November 29, 2026): "this is supposed to be a sales-oriented Grok Bot... a persistent agent who I can assign to one target. It can find for me, it can outreach for me, and it can follow up for me. I can interact with that agent instead of forms." And: "Lets start simple its a grok bot clone for sales. So we create a grok bot like structure where you can have multiple bots each with their own instructions and a backend system prompt. A chat interface with each bot. Connectors to be attached with the app on a macro level for gmail gdrive agentmail for now, global skills that like connectors are accesible to any bot. each bot has their own vm. we have a 1password like vault where linkedin login and all we store and login for our user when authorized on the vm."

The monitoring product is gone (owner, November 29: "Get rid of the feed app completely. That's what I'm trying to tell you: it's not Oparax anymore.").

## What is settled (owner, November 29, 2026)

- **Bots.** Several bots per account, each with its own instructions on top of one shared Oparax system prompt, and one chat with each bot.
- **The account.** Connectors, the skills library and the vault belong to the account and reach every bot.
- **Business memory first.** The first thing a person sees inside is setting up the business memory ("What do you know about the business?"); the first bot comes after.
- **The computer.** Each bot has its own ("each bot has their own vm"). It runs only when a task needs it: "The bot doesn't need to necessarily open the pages on its VM while it's searching the web... The VM is necessary for the LinkedIn browsing... No need to use the VM if it's not needed."
- **Mail.** "I should be able to connect my own mailbox, but the service should create an agent mail for each new agent they create, for that agent to use." The person chooses the email name and is told it cannot be changed once set. Three inboxes across everyone for now ("For now 3 agentmails across everyone is fine"); deleting a bot deletes its inbox and frees the place.
- **The vault.** Logins such as LinkedIn are stored and filled into a bot's computer only when the person authorizes it.
- **Trust.** First emails and follow-ups need approval until the person trusts a bot ("own once trusted").
- **Model.** "to simplify its 4.7 grok everywhere for now".
- **Layout.** "A · Roster", accepted as "Looks right" for its 6 screens; a landing page that shows the new sign-up and sign-in, designed by the assistant at his request; sign-up and sign-in as already built on `beta`.
- **Where it is built.** On `beta`. The earlier sales app on `main` (commit `8d09063`, live at oparax.ai) is the source to carry working parts from.

## What is open

The price and any paywall; whether the bot's addresses use `@agentmail.to` or a domain Oparax owns; whose RocketReach account pays for lookups; how many follow-ups and how far apart; when Gmail, Google Drive and the person's own mailbox are connected; LinkedIn messages.

## Measurement

PostHog project 563049 is the one dashboard (owner). Each change adds one named past-tense event per intent, recorded on the server where the action happens off the web.
