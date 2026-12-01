// Every string a chat card shows. Routes and tools answer codes; the sentences live here
// (shared.md section 5), with the chat's own lines after them.

export const codes = {
  emailNameTaken: "That name is taken. Pick another.",
  emailNameInvalid: "Use 3 to 40 letters, numbers, dots or hyphens.",
  emailNamePermanent: "This address cannot be changed later. You can still rename the bot.",
  inboxFailed: "The inbox could not be created. Try again.",
  gmailReconnect:
    "Gmail needs reconnecting. Reconnect it under Connect apps, and this email waits as a draft until then.",
  botLimit: "All 3 bot places are in use. Deleting a bot frees one.",
  computerAsleep: "Asleep. It starts when a task needs a signed-in site.",
  computerFailed: "The computer could not start.",
  needsOwner: "This step needs you. Take control to finish it.",
  loginDenied: "I can't sign in without your OK, so I'll keep to the public web.",
  loginChanged: "That login changed since I asked. I'll ask again.",
  notSent: "Not sent.",
  inboxUnchecked: "The inbox could not be checked for a reply, so this follow-up waits. Try again.",
  unconfirmed: "Delivery is not confirmed. Checking the sent mail before trying again.",
  nobodyConfirmed: "I could not confirm anyone.",
  capReached: "Today's spending limit is reached. Bots pause until tomorrow.",
  emailsCapReached: "This bot reached today's limit of first emails. The rest wait until tomorrow.",
  mailCapReached: "The mail service's daily limit is reached. Sending resumes tomorrow.",
  linkedinCapReached: "Today's LinkedIn limit is reached. I'll continue tomorrow.",
  linkedinWarning:
    "LinkedIn does not allow automated browsing. Your account could be restricted. This login opens at most 40 profiles a day.",
  lookupAsk: "Use your RocketReach account for this lookup? RocketReach may charge your account.",
  bounced: "This address bounced. The follow-up is cancelled.",
  stale: "This changed in another tab. Here is the latest version.",
  pageUnreadable: "I couldn't read that page. You can type the details instead.",
} as const;

export type Code = keyof typeof codes;

export function codeText(code: string): string | null {
  return code in codes ? codes[code as Code] : null;
}

export const chat = {
  turnFailed: "I could not finish that. Nothing was sent.",
  approvalFailed: "Your answer did not go through. Try again.",
  loginGone: "That login is no longer saved. Deny this request and ask the bot again.",
  readFailed: "The latest information could not be loaded. Try again.",
  retry: "Retry",
  followUpFailed: "The follow-up could not be written.",
  sessionFailed: "The chat could not connect. Reload the page to try again.",
  connecting: "Connecting",
  thinking: "Working",
  send: "Send",
  stop: "Stop",
  stopFailed: "Stop did not go through. Try again.",
  messageLabel: "Message",
  placeholder: (name: string) => `Message ${name}`,
  waitForAnswer: "Answer the request above first.",
  saved: "Saved",
  save: "Save",
  skip: "Skip",
  skipped: "Skipped",
  writeFirstEmail: "Write the first email",
  writeFirstEmailTo: (name: string) => `Write the first email to ${name}.`,
  reconnect: "Reconnect",
  emailDraft: "Email draft",
  followUpDraft: "Follow-up draft",
  replyDraft: "Reply draft",
  needsOk: "Needs your OK",
  sending: "Sending",
  sent: "Sent",
  failed: "Failed",
  discarded: "Discarded",
  from: "From",
  to: "To",
  subject: "Subject",
  body: "Message",
  edit: "Edit",
  discard: "Discard",
  alwaysAllow: "Always allow",
  cancel: "Cancel",
  saveChanges: "Save changes",
  emailName: "Email name",
  createInbox: "Create inbox",
  sendsFrom: "Where it sends from",
  ownAddress: "A new address of its own",
  yourGmail: "Or your own Gmail",
  gmailAbout: "It sends from your Gmail and reads only the replies to its own emails.",
  useGmail: "Send from this",
  connectGmail: "Connect a Gmail account",
  reconnectGmail: "Reconnect Gmail",
  gmailNeedsReconnect: "Needs reconnecting",
  gmailFailed: "That Gmail account could not be used. Reconnect it, or pick another.",
  tryAgain: "Try again",
  replyFrom: "Reply from",
  draftReply: "Draft a reply",
  draftReplyTo: (name: string) => `Draft a reply to ${name}.`,
  source: "Source",
  tray: "Waiting for you",
  allowOnce: "Allow once",
  allow: "Allow",
  deny: "Deny",
  signInTitle: (label: string) => `Sign in to ${label}?`,
  signInBody: "The bot signs in with your saved login. It never sees the password.",
  lookupTitle: "Look up an email address?",
  approvalTitle: "The bot is asking first",
  approvalBody: (name: string) => `Allow ${name}?`,
  notReady: "Not available yet",
} as const;

export const setupSteps = [
  { id: "who", label: "Who it goes after", hint: "first" },
  {
    id: "where",
    label: "Where it looks",
    hint: "the web, plus sites you sign in to, like LinkedIn",
  },
  { id: "name", label: "What it's called", hint: "it suggests a name, you can change it" },
  {
    id: "send",
    label: "Where it sends from",
    hint: "its own new address, or a Gmail account you connect",
  },
] as const;

export const newBot = {
  title: "New bot",
  question: "Who should this bot go after?",
  lead: "A bot goes after one kind of buyer for you. It finds the right people, writes the first email in your voice, and asks you before anything is sent. Start by telling it who to find. You set everything up by answering here.",
  sells: "You sell",
  nextSteps: "We'll go through",
  now: "Now",
  done: "Done",
  stepOf: (index: number, total: number, label: string) =>
    `Step ${index} of ${total} · ${label.toLowerCase()}`,
  suggestions: [
    {
      title: "One company you name",
      detail: "For example: the footwear buyer at Marks & Spencer",
      text: "Find the person who buys for ",
    },
    {
      title: "A whole market",
      detail: "For example: sourcing heads at US women's shoe brands",
      text: "Find the people who buy for ",
    },
  ],
} as const;

export const welcome = {
  title: "Business memory",
  subtitle: "First, before your first bot",
  speaker: "Oparax",
  question: "What should your bots know about your business?",
  lead: "Tell me what you sell, who buys it and how you like to sound. I keep it as your business memory, and every bot you create starts from it.",
  suggestions: [
    {
      title: "Say it in a sentence",
      detail: "What you sell and who buys it",
      text: "We sell ",
    },
    {
      title: "Paste your website",
      detail: "I read it and write the first version for you to correct",
      text: "Our website is https://",
    },
  ],
  note: "I'll note",
  steps: [
    "What you sell",
    "Who buys it",
    "Proof you can point to",
    "How you sound, and what never to say",
  ],
  now: "Now",
  next: "Next",
  writing: "Writing as you answer",
  fields: {
    sells: "What you sell",
    buyers: "Who buys it",
    proof: "Proof",
    voice: "Voice and limits",
  },
  shared: "Shared by every bot. Edit it any time in Settings.",
  ready: "Set up your first bot",
  readyTitle: "Your business memory is ready",
  readyDetail: "Next, tell a bot who to find. You can keep correcting the memory here.",
  // The message box asks for whatever the memory still lacks, so it follows the conversation.
  placeholders: {
    sells: "What do you sell? You can paste a link to your website",
    buyers: "Who buys it?",
    proof: "What proof can you point to? A link works too",
    voice: "How should your emails sound, and what should they never say?",
    done: "Correct anything here, or set up your first bot",
  },
} as const;

export const panel = {
  computer: "Computer",
  computerRunning: "Running",
  computerStarting: "Starting",
  takeOver: "Open",
  instructions: "Instructions",
  edit: "Edit",
  noInstructions: "The bot writes these from your answers. You can edit them any time.",
  sharedPrompt: "Runs on the Oparax sales system prompt",
  asks: "Asks before sending",
  sendsAlone: "Sends on its own",
  preview: "The bot's computer screen",
  people: "People",
  toReview: "To review",
  savedPeople: "Saved",
  noPeople: "No one yet. People the bot finds wait here for you to save or skip.",
  // A saved person's first email, in the panel's words.
  emailStatus: {
    draft: "Draft waiting for your OK",
    sending: "Sending",
    sent: "First email sent",
    failed: "Email failed",
    unconfirmed: "Checking delivery",
  } as Record<string, string>,
} as const;
