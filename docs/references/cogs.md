# What it costs to run one bot (COGS)

The one place for every cost Oparax pays to run the sales bot app: the unit price, where that price comes from, what was measured, and the arithmetic per bot. Any plan, brief or pricing discussion takes its numbers from here and nowhere else. When a price or a measurement changes, change it here first.

Rules for this file: a number is either **verified** (read from the provider's own documentation or bill, with the date) or **measured** (from a real run, with the date) or it is marked **unknown**. Nothing is guessed. No selling price is decided; this file is only about cost.

Rewritten November 29, 2026 (owner: "Get rid of cogs or decisions.md because Oparax fundamentally has changed. Other cogs: the bot, computer, agent, mail. Please record those."). The monitoring product's costs (X API, feed judging and writing, the tiers, the free week) are in git history before this date.

## 1. The bot's model

Every bot runs on Grok 4.7 (owner, November 29: "to simplify its 4.7 grok everywhere for now"), called through the Vercel AI Gateway as `spacexai/grok-4.7`.

| What is charged | Price | Status |
| --- | --- | --- |
| Input tokens, requests up to 200,000 tokens of context | $2.00 per million | verified, Gateway catalog (`https://ai-gateway.vercel.sh/v1/models`), November 29 |
| Output tokens, same requests | $6.00 per million | verified, same |
| Cached input read, same requests | $0.50 per million | verified, same |
| Requests over 200,000 tokens of context | $4.00 in, $12.00 out, $1.00 cached read, per million | verified, same |
| Requests routed to the US region only | $2.20 in, $6.60 out, $0.55 cached read, per million | verified, same |
| The model's built-in web search | the catalog lists `web_search: 5`; the unit is not stated there | unknown unit |
| Web search through the Gateway (Parallel Search, usable with any model) | $5.00 per 1,000 searches, up to 10 results each; $1.00 per 1,000 results past 10, and one search returns at most 20 (so $0.005 to $0.015 a search). Free through January 31, 2027 only when the search tool is configured for `fast` mode | verified, Vercel's AI Gateway web search page (`https://vercel.com/docs/ai-gateway/capabilities/web-search`), November 29 |

Measured on the sales app on `main`, November 28 (two production records, as written in the sales handoff note): a conversation call used 5,891 input and 232 output tokens; a planning call used 2,132 input and 2,563 output tokens. At the prices above that is 5,891 x $2 / 1M + 232 x $6 / 1M = $0.013174, and 2,132 x $2 / 1M + 2,563 x $6 / 1M = $0.019642. The Gateway reported $0 charged for both.

## 2. The bot's computer

Each bot has its own computer (owner, November 29: "each bot has their own vm"), a Vercel Sandbox. Prices are for the Pro plan in the `iad1` region, from Vercel's Sandbox pricing page (the page says last updated September 10, 2026), read November 29 through a lookup of that page.

| What is charged | Price | Status |
| --- | --- | --- |
| Active CPU, only while a processor is working | $0.128 per processor-hour | verified |
| Provisioned memory, while the computer is running | $0.0212 per GB-hour, billed in 1-minute steps; each processor comes with 2 GB | verified |
| Creating a computer | $0.60 per million creations | verified |
| Saved state (snapshot storage) | $0.08 per GB a month | verified as a price; whether a sleeping computer's saved state is billed on this line is unknown |
| Data transfer | included in the Pro plan's flat rate | verified |
| Plan credit | all Sandbox usage draws on the Pro plan's $20 a month credit first | verified |
| A computer that is asleep (stopped) | $0 for processor and memory | verified |

Limits on Pro: one session runs at most 24 hours, the default timeout is 5 minutes, at most 8 processors and 16 GB per computer.

Arithmetic for the machine the sales app on `main` uses (2 processors, so 4 GB): memory is 4 x $0.0212 = $0.0848 an hour while running; processors add between $0 (idle) and 2 x $0.128 = $0.256 an hour (both busy). One running hour costs between $0.085 and $0.34.

## 3. The bot's mail

Each bot gets its own AgentMail inbox, created by Oparax (owner, November 29: "the service should create an agent mail for each new agent they create"). From AgentMail's pricing page and documentation, read November 29 through a lookup of those pages.

| Plan | Price a month | Inboxes | Emails | Send limits | Own domains |
| --- | --- | --- | --- | --- | --- |
| Free | $0 | 3 | 3,000 a month | 100 a day | 1 |
| Developer | $20 | 10 | 10,000 a month | 1,000 a day, 100 per 5 minutes | 10 |
| Startup | $200 | 150 | no separate monthly cap | 15,000 a day, 1,500 per 5 minutes | 150 |

Add-ons on Developer and Startup: one more inbox $2 a month, one more domain $2 a month, 1,000 more emails a month $2 a month. An inbox made without a domain gets an `@agentmail.to` address. A webhook for received mail (`message.received`) is on every plan. All verified, same pages, same date.

Arithmetic: on Developer, 10 bots cost $20 a month, $2 a bot; each bot past 10 adds $2 a month.

## 4. Unknown, and what would settle each

- RocketReach's API prices and what one email lookup costs. Its pricing pages refused the lookup on November 29; the owner's account or its bill settles it.
- What one finished piece of bot work costs in model spend (finding one person, writing one email). The first real runs on the new app settle it; section 1 has only two single calls.
- How many hours a day a bot's computer actually runs. The first week of real use.
- Whether a sleeping computer's saved state is billed as snapshot storage, and how large it is. Vercel's persistent sandbox documentation, then the first bill.
- The unit behind the Gateway catalog's `web_search: 5` for Grok 4.7. The Gateway's documentation or one metered call.
- What the outside search services the research on `main` uses (Exa, Perplexity) charge per search. Each provider's price page or the Gateway response per call.
- The fixed monthly bills (Vercel, Supabase, PostHog, Google Workspace). The owner's invoices.
