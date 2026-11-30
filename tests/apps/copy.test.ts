import { describe, expect, test } from "vitest";
import {
  allowedLine,
  apps,
  botCount,
  errorText,
  inboxStateOf,
  inboxStatus,
  keyErrorText,
  placesLine,
  rocketReachStateOf,
} from "@/components/apps/copy";
import { codes } from "@/components/chat/copy";

describe("AgentMail card", () => {
  test("every inbox that is not ready is said in words, a ready one needs none", () => {
    expect(inboxStatus("creating")).toBe("Inbox being created");
    expect(inboxStatus("failed")).toBe("Inbox could not be created");
    expect(inboxStatus("deleting")).toBe("Inbox being removed");
    expect(inboxStatus("none")).toBe("No inbox yet");
    expect(inboxStatus("ready")).toBeNull();
  });

  test("the free places never read below zero or above the total", () => {
    expect(placesLine(2, 3)).toBe("2 of 3 bot places free");
    expect(placesLine(0, 3)).toBe("0 of 3 bot places free");
    expect(placesLine(-1, 3)).toBe("0 of 3 bot places free");
    expect(placesLine(5, 3)).toBe("3 of 3 bot places free");
  });

  test("a state the database should never hold reads as no inbox", () => {
    expect(inboxStateOf("ready")).toBe("ready");
    expect(inboxStateOf("something-else")).toBe("none");
  });
});

describe("RocketReach card", () => {
  test("a rejected key says the connected one still works", () => {
    expect(keyErrorText("invalid", "connected")).toBe(
      "RocketReach rejected that key. Your saved key still works.",
    );
  });

  test("a rejected key with nothing connected says only that it was rejected", () => {
    expect(keyErrorText("invalid", "none")).toBe("RocketReach rejected that key.");
    expect(keyErrorText("invalid", "invalid")).toBe("RocketReach rejected that key.");
  });

  test("RocketReach being unreachable is not called a rejection", () => {
    expect(keyErrorText("unavailable", "connected")).toBe(apps.errors.rocketreachUnavailable);
  });

  test("an unknown account state reads as not connected", () => {
    expect(rocketReachStateOf("connected")).toBe("connected");
    expect(rocketReachStateOf(undefined)).toBe("none");
    expect(rocketReachStateOf("weird")).toBe("none");
  });
});

describe("Skills and Vault cards", () => {
  test("each skill says how many bots use it", () => {
    expect(botCount(0)).toBe("No bots");
    expect(botCount(1)).toBe("1 bot");
    expect(botCount(3)).toBe("3 bots");
  });

  test("a login with no bot allowed asks each time; otherwise it names the bots", () => {
    expect(allowedLine([])).toBe("Asks each time");
    expect(allowedLine(["Footwear sourcing", "Retail partnerships"])).toBe(
      "Allowed for Footwear sourcing, Retail partnerships",
    );
  });
});

describe("route error codes", () => {
  test("invalid gets the card's own sentence and not_found says it was deleted elsewhere", () => {
    expect(errorText("invalid", apps.errors.loginInvalid)).toBe(apps.errors.loginInvalid);
    expect(errorText("not_found", apps.errors.skillInvalid)).toBe(apps.errors.notFound);
  });

  test("a shared code uses the shared.md section 5 sentence", () => {
    expect(errorText("stale", apps.errors.skillInvalid)).toBe(codes.stale);
  });

  test("anything else, including a network failure, asks to try again", () => {
    expect(errorText("unavailable", apps.errors.skillInvalid)).toBe(apps.errors.unavailable);
    expect(errorText("unauthorized", apps.errors.skillInvalid)).toBe(apps.errors.unavailable);
  });
});
