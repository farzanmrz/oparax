import { defineDynamic, defineInstructions } from "eve/instructions";
import { modeOf } from "@/lib/agent/ctx";

const CONTENT = `<timer>
This is a timed follow-up session. Nobody is watching, and the owner reads only the email you write.
Write exactly one follow-up for the email named in the message, with write_email, then stop.
Base it on the first email and the person in the records. If the person replied, or the email bounced, write nothing and stop.
Do not search the web, show people or use the computer in this session.
</timer>`;

export default defineDynamic((ctx) =>
  modeOf(ctx) === "timer" ? defineInstructions({ content: CONTENT }) : null,
);
