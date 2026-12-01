import { describe, expect, test } from "vitest";
import { trayEmails } from "@/components/chat/tray";
import type { BotState } from "@/lib/bots/state";

const email = (id: string, status: string, origin = "turn") =>
  ({ id, status, origin }) as BotState["emails"][number];

describe("waiting emails above the message box", () => {
  test("a draft with no card in the conversation is shown, once", () => {
    const emails = [email("e1", "draft"), email("e2", "failed"), email("e3", "unconfirmed")];
    expect(trayEmails(emails, new Set()).map((row) => row.id)).toEqual(["e1", "e2", "e3"]);
    expect(trayEmails(emails, new Set(["e1"])).map((row) => row.id)).toEqual(["e2", "e3"]);
  });

  test("sent and discarded emails are not shown; a timed follow-up draft is", () => {
    const emails = [email("e1", "sent"), email("e2", "discarded"), email("e3", "draft", "timer")];
    expect(trayEmails(emails, new Set()).map((row) => row.id)).toEqual(["e3"]);
  });
});
