"use client";

import { Lock, Monitor, Sparkles } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { chat } from "@/components/chat/copy";
import { postJson, ROUTES_READY, useChatCards } from "@/components/chat/hooks";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { INSTRUCTIONS_MAX } from "@/lib/limits";

export const instructionsCopy = {
  subtitle: "Instructions, skills, logins and computer for this bot",
  name: "Name",
  senderName: "Sender name",
  senderHint: "The name people see on its emails.",
  instructions: "Instructions",
  shared: "Added on top of the Oparax sales system prompt, which every bot shares",
  skills: "Skills",
  skillsHint: "from your account library",
  noSkills: "No skills yet. Add them under Skills at the bottom left.",
  address: "Address",
  noAddress: "Not created yet",
  computer: "Computer",
  computerRow: "Its own browser, kept between chats",
  open: "Open",
  logins: "Saved logins",
  loginHint: "The bot signs in only with your OK, or on its own where you allow it.",
  sending: "Sending emails and follow-ups",
  ask: "Ask me first",
  auto: "Send on its own",
  remove: "Delete this bot",
  removeConfirm: (name: string) => `Type ${name} to delete this bot, its inbox and its people.`,
  removeButton: "Delete",
  saveFailed: "The changes could not be saved. Try again.",
} as const;

type Settings = {
  name: string;
  senderName: string;
  instructions: string;
  trust: "ask" | "auto";
  skills: string[];
};

/**
 * What Save writes: only what the owner changed from the values the panel opened with, so a value
 * changed elsewhere since (the polled bot) is never written back. Skills apply the owner's own
 * switches onto the live list.
 */
export function settingsPatch(opened: Settings, edited: Settings, live: Settings) {
  const fields = {
    ...(edited.name.trim() !== opened.name.trim() && { name: edited.name }),
    ...(edited.senderName.trim() &&
      edited.senderName.trim() !== opened.senderName.trim() && { senderName: edited.senderName }),
    ...(edited.instructions.trim() !== opened.instructions.trim() && {
      instructions: edited.instructions,
    }),
    ...(edited.trust !== opened.trust && { trust: edited.trust }),
  };
  const added = edited.skills.filter((id) => !opened.skills.includes(id));
  const removed = opened.skills.filter((id) => !edited.skills.includes(id));
  const skills =
    added.length + removed.length > 0
      ? [...new Set([...live.skills, ...added])].filter((id) => !removed.includes(id))
      : null;
  return { fields: Object.keys(fields).length > 0 ? fields : null, skills };
}

/**
 * Save is offered only with a name, and with a sender name once the bot has one: an emptied field
 * would otherwise close the panel and silently keep the old value.
 */
export function canSave(name: string, senderName: string, savedSenderName: string | null) {
  return name.trim().length > 0 && !(savedSenderName?.trim() && !senderName.trim());
}

/** The bot's settings, opened from Edit or Instructions (accepted instructions render). */
export function InstructionsPanel({
  open,
  onOpenChange,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const { state, refresh } = useChatCards();
  const router = useRouter();
  const { bot } = state;
  const enabledNow = state.skills.filter((skill) => skill.enabled).map((skill) => skill.id);
  const [name, setName] = useState(bot.name);
  const [senderName, setSenderName] = useState(bot.senderName ?? "");
  const [instructions, setInstructions] = useState(bot.instructions);
  const [trust, setTrust] = useState<"ask" | "auto">(bot.trust);
  const [skills, setSkills] = useState<string[]>(enabledNow);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [confirmName, setConfirmName] = useState("");
  const live: Settings = {
    name: bot.name,
    senderName: bot.senderName ?? "",
    instructions: bot.instructions,
    trust: bot.trust,
    skills: enabledNow,
  };
  const [opened, setOpened] = useState<Settings>(live);

  // Each opening starts from the bot as it is now, and Save compares with that.
  const [openedFor, setOpenedFor] = useState(false);
  if (open !== openedFor) {
    setOpenedFor(open);
    if (open) {
      setOpened(live);
      setName(bot.name);
      setSenderName(bot.senderName ?? "");
      setInstructions(bot.instructions);
      setTrust(bot.trust);
      setSkills(enabledNow);
      setError(null);
      setConfirming(false);
    }
  }

  async function save() {
    setSaving(true);
    setError(null);
    const patch = settingsPatch(opened, { name, senderName, instructions, trust, skills }, live);
    const results = await Promise.all([
      patch.fields ? postJson(`/api/bots/${bot.id}`, patch.fields, "PATCH") : null,
      patch.skills
        ? postJson(`/api/bots/${bot.id}/skills`, { skillIds: patch.skills }, "PUT")
        : null,
    ]);
    setSaving(false);
    if (results.some((result) => result && !result.ok)) {
      setError(instructionsCopy.saveFailed);
      return;
    }
    await refresh();
    router.refresh();
    onOpenChange(false);
  }

  async function allowLogin(loginId: string, allowed: boolean) {
    await postJson(`/api/bots/${bot.id}/vault/grants`, { loginId, allowed }, "PUT");
    await refresh();
  }

  async function remove() {
    const result = await postJson(`/api/bots/${bot.id}/delete`, { confirmName });
    if (result.ok) {
      router.push("/bots");
      router.refresh();
    } else {
      setError(instructionsCopy.saveFailed);
    }
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="w-full gap-0 border-line bg-[var(--window)] p-0 sm:max-w-[540px]">
        <SheetHeader className="border-b border-line px-6 py-5">
          <SheetTitle className="text-[20px] text-t1">{bot.name}</SheetTitle>
          <SheetDescription className="text-t2">{instructionsCopy.subtitle}</SheetDescription>
        </SheetHeader>
        <div className="relative flex-1 overflow-y-auto px-6 py-5">
          <FieldGroup className="gap-6">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field>
                <FieldLabel htmlFor="bot-name">{instructionsCopy.name}</FieldLabel>
                <Input
                  id="bot-name"
                  value={name}
                  maxLength={60}
                  onChange={(e) => setName(e.target.value)}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="bot-sender">{instructionsCopy.senderName}</FieldLabel>
                <Input
                  id="bot-sender"
                  value={senderName}
                  maxLength={60}
                  onChange={(e) => setSenderName(e.target.value)}
                />
                <FieldDescription>{instructionsCopy.senderHint}</FieldDescription>
              </Field>
            </div>
            <Field>
              <FieldLabel htmlFor="bot-instructions">{instructionsCopy.instructions}</FieldLabel>
              <Textarea
                id="bot-instructions"
                value={instructions}
                maxLength={INSTRUCTIONS_MAX}
                rows={6}
                onChange={(e) => setInstructions(e.target.value)}
              />
              <FieldDescription className="flex items-center gap-1.5">
                <Lock aria-hidden="true" className="size-3.5" />
                {instructionsCopy.shared}
              </FieldDescription>
            </Field>

            <section aria-labelledby="skills-title" className="flex flex-col gap-2">
              <h3 id="skills-title" className="text-[14px] font-semibold text-t1">
                {instructionsCopy.skills}{" "}
                <span className="font-normal text-t3">{instructionsCopy.skillsHint}</span>
              </h3>
              {state.skills.length === 0 ? (
                <p className="text-[13px] text-t3">{instructionsCopy.noSkills}</p>
              ) : (
                state.skills.map((skill) => (
                  <div
                    key={skill.id}
                    className="flex items-center gap-3 rounded-lg border border-line px-3 py-2.5"
                  >
                    <Sparkles aria-hidden="true" className="size-4 shrink-0 text-[var(--brand)]" />
                    <span className="min-w-0 flex-1">
                      <span className="block text-[14px] font-semibold text-t1">{skill.name}</span>
                      {skill.description ? (
                        <span className="block text-[12.5px] text-t2">{skill.description}</span>
                      ) : null}
                    </span>
                    <Switch
                      aria-label={skill.name}
                      checked={skills.includes(skill.id)}
                      onCheckedChange={(on) =>
                        setSkills((now) =>
                          on ? [...now, skill.id] : now.filter((id) => id !== skill.id),
                        )
                      }
                    />
                  </div>
                ))
              )}
            </section>

            <section aria-labelledby="address-title" className="flex flex-col gap-2">
              <h3 id="address-title" className="text-[14px] font-semibold text-t1">
                {instructionsCopy.address}
              </h3>
              <p className="rounded-lg border border-line px-3 py-2.5 font-mono text-[13px] text-t2">
                {bot.emailAddress ?? instructionsCopy.noAddress}
              </p>
            </section>

            <section aria-labelledby="computer-row-title" className="flex flex-col gap-2">
              <h3 id="computer-row-title" className="text-[14px] font-semibold text-t1">
                {instructionsCopy.computer}
              </h3>
              <div className="flex items-center gap-3 rounded-lg border border-line px-3 py-2.5">
                <Monitor aria-hidden="true" className="size-4 text-t3" />
                <span className="flex-1 text-[13.5px] text-t2">{instructionsCopy.computerRow}</span>
                <Button asChild size="sm" variant="outline">
                  <Link href={`/bots/${bot.id}/computer`}>{instructionsCopy.open}</Link>
                </Button>
              </div>
              {state.logins.length > 0 ? (
                <div className="flex flex-col gap-2 pt-2">
                  <p className="text-[13px] text-t3">{instructionsCopy.loginHint}</p>
                  {state.logins.map((login) => (
                    <div
                      key={login.id}
                      className="flex items-center gap-3 rounded-lg border border-line px-3 py-2.5"
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block text-[14px] font-semibold text-t1">
                          {login.label}
                        </span>
                        <span className="block text-[12.5px] text-t3">{login.site}</span>
                      </span>
                      <Switch
                        aria-label={login.label}
                        checked={login.allowed}
                        disabled={!ROUTES_READY.vault}
                        onCheckedChange={(on) => void allowLogin(login.id, on)}
                      />
                    </div>
                  ))}
                </div>
              ) : null}
            </section>

            <section aria-labelledby="trust-title" className="flex flex-col gap-2">
              <h3 id="trust-title" className="text-[14px] font-semibold text-t1">
                {instructionsCopy.sending}
              </h3>
              <ToggleGroup
                type="single"
                value={trust}
                onValueChange={(value) => {
                  if (value === "ask" || value === "auto") setTrust(value);
                }}
                variant="outline"
                className="w-full"
                aria-labelledby="trust-title"
              >
                <ToggleGroupItem value="ask" className="flex-1">
                  {instructionsCopy.ask}
                </ToggleGroupItem>
                <ToggleGroupItem value="auto" className="flex-1">
                  {instructionsCopy.auto}
                </ToggleGroupItem>
              </ToggleGroup>
            </section>

            <section className="flex flex-col gap-2 border-t border-line pt-4">
              {confirming ? (
                <Field>
                  <FieldLabel htmlFor="confirm-name">
                    {instructionsCopy.removeConfirm(bot.name)}
                  </FieldLabel>
                  <div className="flex gap-2">
                    <Input
                      id="confirm-name"
                      value={confirmName}
                      onChange={(e) => setConfirmName(e.target.value)}
                      autoComplete="off"
                    />
                    <Button
                      variant="destructive"
                      disabled={confirmName !== bot.name}
                      onClick={() => void remove()}
                    >
                      {instructionsCopy.removeButton}
                    </Button>
                  </div>
                </Field>
              ) : (
                <Button
                  variant="link"
                  className="self-start px-0 text-[var(--error)]"
                  disabled={!ROUTES_READY.mail}
                  title={ROUTES_READY.mail ? undefined : chat.notReady}
                  onClick={() => setConfirming(true)}
                >
                  {instructionsCopy.remove}
                </Button>
              )}
            </section>
            {error ? (
              <p role="alert" className="text-[13px] text-[var(--error)]">
                {error}
              </p>
            ) : null}
          </FieldGroup>
        </div>
        <SheetFooter className="flex-row justify-end gap-2 border-t border-line px-6 py-4">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {chat.cancel}
          </Button>
          <Button
            onClick={() => void save()}
            disabled={saving || !canSave(name, senderName, bot.senderName)}
            className="bg-[var(--brand)] text-white hover:bg-[var(--brand)]/90"
          >
            {saving ? <Spinner data-icon="inline-start" /> : null}
            {chat.save}
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
