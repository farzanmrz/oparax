// Every fixed string on the landing page, the visitor header and footer, the contact dialog and
// the sharing metadata. The fan's objects are fixed sample content, not a live result.

const brand = "Oparax";
const headline = "Sales bots that find, write and follow up.";
const description =
  "Give a bot one target. It finds the right person, drafts the first email and asks you before anything is sent.";

export const landingContent = {
  brand,
  headline,
  description,
  navigation: {
    skipToContent: "Skip to content",
    home: "Oparax home",
    logIn: "Log in",
    signUp: "Sign up",
    logOut: "Log out",
    pending: "Signing out",
    error: "Could not sign out. Try again.",
  },
  fan: {
    label: "Sample of a sales bot at work",
    person: {
      initials: "ME",
      name: "Maya Ellis",
      role: "Footwear Materials Buyer",
      company: "Wrenfield Footwear",
      status: "Saved",
      source: "Website",
      quote: "Maya Ellis, our Footwear Materials Buyer, selects leather for the UK design studio.",
    },
    computer: {
      title: "Computer",
      place: "On LinkedIn",
      takeOver: "Take over",
      address: "linkedin.com/sales/search/people",
      heading: "Materials buyers · Wrenfield Footwear",
      rows: [
        { initials: "ME", name: "Maya Ellis", detail: "Footwear Materials Buyer", picked: true },
        {
          initials: "SL",
          name: "Studio lead",
          detail: "Collections and range planning",
          picked: false,
        },
        {
          initials: "SC",
          name: "Sourcing coordinator",
          detail: "Supplier onboarding",
          picked: false,
        },
      ],
    },
    bot: { initials: "FS", name: "Footwear sourcing", status: "Waiting for your OK" },
    email: {
      title: "Email draft",
      status: "Needs your OK",
      fromLabel: "From",
      toLabel: "To",
      subjectLabel: "Subject",
      from: "footwear-sourcing@agentmail.to",
      to: "Maya Ellis",
      subject: "Leather samples for the UK design studio",
      body: "Hi Maya, would it be useful to review a small set of leather swatches for an upcoming footwear collection? I can send specifications for the finishes your studio is exploring.",
      send: "Send",
      alwaysAllow: "Always allow",
      edit: "Edit",
      discard: "Discard",
    },
    followUp: {
      title: "Follow-up",
      when: "In 3 days",
      steps: [
        { state: "done", title: "First email sent", detail: "Monday, from the bot's own inbox" },
        {
          state: "next",
          title: "One follow-up if no reply",
          detail: "Thursday, waits for your OK",
        },
        { state: "later", title: "A reply stops it", detail: "The reply shows in the chat" },
      ],
    },
  },
  shell: {
    rail: "Bots and settings",
    openRail: "Open bots",
    bots: "Bots",
    newBot: "New bot",
    creating: "Creating a bot",
    // shared.md section 5, code botLimit.
    botLimit: "All 3 bot places are in use. Deleting a bot frees one.",
    createFailed: "The bot could not be created. Try again.",
    waiting: "Waiting for your OK",
    connectApps: "Connect apps",
    skills: "Skills",
    vault: "Vault",
    settings: "Settings",
    empty: {
      title: "No bots yet",
      description:
        "A bot takes one target, finds the right person, drafts the first email and asks you before anything is sent.",
    },
  },
  settings: {
    title: "Settings",
    description: "What every bot knows about your business, and how Oparax looks.",
    memoryLegend: "Your business",
    fields: {
      sells: {
        label: "What you sell",
        placeholder: "Leather swatches and finishes for footwear brands.",
      },
      buyers: {
        label: "Who buys it",
        placeholder: "Materials buyers at footwear brands in the UK.",
      },
      proof: { label: "Proof", placeholder: "Brands you supply, results, certifications." },
      voice: { label: "Your voice", placeholder: "Short, direct, no hype." },
    },
    appearance: "Appearance",
    light: "Light",
    dark: "Dark",
    save: "Save",
    saving: "Saving",
    saved: "Saved",
    // shared.md section 5, code stale.
    stale: "This changed in another tab. Here is the latest version.",
    invalid:
      "Remove anything that looks like a key or password, and keep each field within its limit.",
    failed: "Could not save. Try again.",
  },
  footer: {
    label: "Legal and contact",
    links: [
      { label: "Privacy", href: "/privacy" },
      { label: "Terms", href: "/terms" },
    ],
  },
  contact: {
    trigger: "support@oparax.ai",
    title: "Contact Us",
    description: "Email us with what you think of Oparax or what went wrong. We reply by email.",
    address: "support@oparax.ai",
    subject: "Oparax",
    mailApp: "Open your mail app",
    gmail: "Open in Gmail",
    copy: "Copy address",
    copied: "Copied",
  },
  sharing: {
    title: brand,
    headline,
    description,
    alt: `${brand}. ${headline}`,
    domain: "oparax.ai",
    origin: "https://oparax.ai",
  },
} as const;
