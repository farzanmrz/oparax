// Every string the Connect apps page shows. Its routes answer codes; the shared sentences come
// from shared.md section 5 (components/chat/copy.ts), and the page's own codes are worded here.

import { codeText } from "@/components/chat/copy";

const INBOX_STATES = ["none", "creating", "ready", "failed", "deleting"] as const;
const ROCKETREACH_STATES = ["none", "connected", "invalid"] as const;
export type InboxState = (typeof INBOX_STATES)[number];
export type RocketReachState = (typeof ROCKETREACH_STATES)[number];

// The database's check constraints hold these values; anything else reads as "none".
export function inboxStateOf(value: string): InboxState {
  return INBOX_STATES.find((state) => state === value) ?? "none";
}

export function rocketReachStateOf(value: string | undefined): RocketReachState {
  return ROCKETREACH_STATES.find((state) => state === value) ?? "none";
}

export const apps = {
  title: "Connect apps",
  description: "The services your bots work through. Set up once for your account.",
  agentmail: {
    name: "AgentMail",
    included: "Included with Oparax",
    newInbox: "A new inbox is made with every new bot.",
    noBots: "No bots yet. Each new bot gets its own inbox.",
    noAddress: "No address yet",
  },
  rocketreach: {
    name: "RocketReach",
    sub: "Your own account, for work emails",
    about:
      "When a saved person has no email, a bot can look it up with your key. It asks your OK before every lookup.",
    keyLabel: "API key",
    // RocketReach has no sign-in connection for other apps, so the owner copies a key across.
    howTitle: "Where to get the key",
    how: [
      "Sign in at rocketreach.co, or create an account there.",
      "Open Account Settings and press Generate New API Key.",
      "Copy the key and paste it in the box below.",
    ],
    link: "https://rocketreach.co/account",
    linkLabel: "Open RocketReach account settings",
    connect: "Connect",
    replace: "Replace key",
    disconnect: "Disconnect",
    connecting: "Checking",
    state: {
      none: "Not connected",
      connected: "Connected",
      invalid: "Key rejected",
    } satisfies Record<RocketReachState, string>,
    invalidSaved: "RocketReach rejected the saved key. Paste a new one.",
    connected: "Connected. Bots can now look up emails with your key.",
    disconnected: "Disconnected. The key is deleted.",
  },
  gmail: {
    name: "Gmail",
    sub: "Your own accounts, for bots that send as you",
    about:
      "A bot can send from one of your Gmail accounts instead of its own address. It reads only the replies to its own emails.",
    none: "No Gmail account connected.",
    connect: "Connect a Gmail account",
    reconnect: "Reconnect Gmail",
    disconnect: "Disconnect",
    disconnectLabel: (address: string) => `Disconnect ${address}`,
    state: {
      connected: "Connected",
      reconnect: "Needs reconnecting",
    } as Record<string, string>,
    usedBy: (names: readonly string[]) =>
      names.length === 0 ? "No bot sends from it" : `Sends for ${names.join(", ")}`,
    disconnected: "Disconnected. Its token is deleted.",
    // The callback's fixed outcomes (app/api/gmail/callback), shown once on return.
    outcome: {
      connected: "Gmail connected. Pick it at a bot's last setup step.",
      denied: "Gmail was not connected. Nothing changed.",
      scopes:
        "Gmail was not connected. Allow both Gmail permissions on Google's screen to connect it.",
      failed: "Gmail could not be connected. Try again.",
    } as Record<string, string>,
  },
  skills: {
    title: "Skills",
    sub: "One library for every bot. Switch a skill on in a bot's instructions.",
    newSkill: "New skill",
    edit: "Edit",
    editLabel: (name: string) => `Edit ${name}`,
    emptyTitle: "No skills yet",
    emptyDescription:
      "A skill is a set of instructions any bot can use, like how to open a first email.",
    dialogNew: "New skill",
    dialogEdit: "Edit skill",
    dialogDescription: "Bots that have this skill switched on follow its instructions.",
    name: "Name",
    descriptionField: "Description",
    descriptionHint: "Shown next to the switch in each bot's instructions.",
    instructions: "Instructions",
    save: "Save skill",
    saving: "Saving",
    remove: "Delete skill",
    removing: "Deleting",
  },
  vault: {
    title: "Vault",
    sub: "Logins a bot's computer fills in only after you allow it",
    addLogin: "Add login",
    asksEachTime: "Asks each time",
    replace: "Replace password",
    replaceLabel: (label: string) => `Replace the password for ${label}`,
    remove: "Delete",
    removeLabel: (label: string) => `Delete the ${label} login`,
    emptyTitle: "No logins saved",
    emptyDescription:
      "Save a login and a bot can sign in to that site on its computer, with your OK.",
    dialogAdd: "Add login",
    dialogAddDescription:
      "One login per site. The password is stored encrypted and never shown again.",
    dialogReplace: (label: string) => `Replace the password for ${label}`,
    dialogReplaceDescription: "Every bot asks you again before it signs in with the new password.",
    site: "Site",
    siteHint: "The site's address without https, like linkedin.com.",
    label: "Label",
    username: "Username or email",
    password: "Password",
    newPassword: "New password",
    save: "Save login",
    saving: "Saving",
    removeTitle: (label: string) => `Delete the ${label} login?`,
    removeDescription: (site: string) =>
      `Its password is deleted, and no bot can sign in to ${site} with it.`,
    cancel: "Cancel",
  },
  errors: {
    skillInvalid:
      "Check the fields. A skill needs a name and instructions, and each name is used once.",
    loginInvalid:
      "Check the fields. The site must be an address like linkedin.com, with one login per site.",
    keyInvalid: "RocketReach rejected that key.",
    keyStillWorks: "Your saved key still works.",
    notFound: "This was deleted in another tab. Reload the page.",
    unavailable: "That did not go through. Try again.",
    rocketreachUnavailable: "RocketReach could not be reached. Try again.",
  },
} as const;

/** An inbox that is not ready, in words; a ready inbox needs none. */
export function inboxStatus(state: InboxState): string | null {
  switch (state) {
    case "none":
      return "No inbox yet";
    case "creating":
      return "Inbox being created";
    case "failed":
      return "Inbox could not be created";
    case "deleting":
      return "Inbox being removed";
    default:
      return null;
  }
}

/** How many of the shared inbox places are free, never below zero. */
export function placesLine(left: number, max: number): string {
  const free = Math.max(0, Math.min(left, max));
  return `${free} of ${max} bot places free`;
}

/** Who may use a login without asking; nobody means it asks each time. */
export function allowedLine(names: readonly string[]): string {
  return names.length === 0 ? apps.vault.asksEachTime : `Allowed for ${names.join(", ")}`;
}

export function botCount(count: number): string {
  if (count === 0) return "No bots";
  return count === 1 ? "1 bot" : `${count} bots`;
}

/** The sentence for a failed write: a shared code's own sentence, else the page's wording. */
export function errorText(code: string, invalid: string): string {
  if (code === "invalid") return invalid;
  if (code === "not_found") return apps.errors.notFound;
  return codeText(code) ?? apps.errors.unavailable;
}

/** A rejected RocketReach key never replaces a connected one, so the card says the old one works. */
export function keyErrorText(code: string, state: RocketReachState): string {
  if (code === "invalid") {
    return state === "connected"
      ? `${apps.errors.keyInvalid} ${apps.errors.keyStillWorks}`
      : apps.errors.keyInvalid;
  }
  if (code === "unavailable") return apps.errors.rocketreachUnavailable;
  return errorText(code, apps.errors.keyInvalid);
}
