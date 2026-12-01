"use client";

import { Moon, Settings, Sun } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useResolvedTheme } from "@/components/one/brand-header";
import { SignOutButton } from "@/components/shell/sign-out-button";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  Field,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSeparator,
  FieldSet,
} from "@/components/ui/field";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { landingContent } from "@/lib/landing/content";
import { cn } from "@/lib/utils";

const copy = landingContent.settings;
const FIELDS = ["sells", "buyers", "proof", "voice"] as const;

type MemoryKey = (typeof FIELDS)[number];
type Memory = Record<MemoryKey, string>;
type Notice = { tone: "status" | "alert"; text: string } | null;

/** Settings from the rail's foot: the four business memory fields, appearance and Log out. */
export function SettingsDialog({
  memory,
  version,
  limits,
  rowClassName,
}: {
  readonly memory: Memory;
  readonly version: number;
  readonly limits: Readonly<Record<MemoryKey, number>>;
  readonly rowClassName: string;
}) {
  const router = useRouter();
  const { theme, setTheme } = useResolvedTheme();
  const [values, setValues] = useState<Memory>(memory);
  const [current, setCurrent] = useState(version);
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);

  // Opening the dialog starts from what the server last rendered.
  function onOpenChange(open: boolean) {
    if (!open) return;
    setValues(memory);
    setCurrent(version);
    setNotice(null);
  }

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setNotice(null);
    try {
      const response = await fetch("/api/account/memory", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ patch: values, expectedVersion: current }),
      });
      const body: unknown = await response.json().catch(() => null);
      if (isSaved(body)) {
        setCurrent(body.version);
        setNotice({ tone: "status", text: copy.saved });
        router.refresh();
      } else if (isStale(body)) {
        setValues(body.memory);
        setCurrent(body.version);
        setNotice({ tone: "alert", text: copy.stale });
      } else {
        setNotice({ tone: "alert", text: response.status === 400 ? copy.invalid : copy.failed });
      }
    } catch {
      setNotice({ tone: "alert", text: copy.failed });
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog onOpenChange={onOpenChange}>
      <DialogTrigger asChild>
        <button type="button" className={rowClassName}>
          <Settings aria-hidden="true" className="size-4 shrink-0 text-t3" />
          <span className="@max-[160px]/rail:sr-only">{landingContent.shell.settings}</span>
        </button>
      </DialogTrigger>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto overscroll-contain sm:max-w-[560px]">
        <DialogHeader>
          <DialogTitle>{copy.title}</DialogTitle>
          <DialogDescription>{copy.description}</DialogDescription>
        </DialogHeader>
        <form onSubmit={save} aria-busy={pending}>
          <FieldGroup>
            <FieldSet>
              <FieldLegend>{copy.memoryLegend}</FieldLegend>
              <FieldGroup>
                {FIELDS.map((field) => (
                  <Field key={field}>
                    <FieldLabel htmlFor={`memory-${field}`}>{copy.fields[field].label}</FieldLabel>
                    <Textarea
                      id={`memory-${field}`}
                      name={field}
                      value={values[field]}
                      maxLength={limits[field]}
                      placeholder={copy.fields[field].placeholder}
                      onChange={(event) =>
                        setValues((prev) => ({ ...prev, [field]: event.target.value }))
                      }
                      className="min-h-20 text-[13.5px]"
                    />
                  </Field>
                ))}
              </FieldGroup>
            </FieldSet>
            <div className="flex items-center gap-3">
              <Button type="submit" disabled={pending} className="h-9 px-4 text-[13.5px]">
                {pending ? <Spinner data-icon="inline-start" /> : null}
                {pending ? copy.saving : copy.save}
              </Button>
              {notice ? (
                <p
                  role={notice.tone}
                  className={cn(
                    "text-[13px]",
                    notice.tone === "alert" ? "text-[var(--caution)]" : "text-[var(--ok)]",
                  )}
                >
                  {notice.text}
                </p>
              ) : null}
            </div>
          </FieldGroup>
        </form>
        <FieldSeparator />
        <FieldSet>
          <FieldLegend variant="label">{copy.appearance}</FieldLegend>
          <ToggleGroup
            type="single"
            variant="outline"
            value={theme ?? ""}
            onValueChange={(value) => {
              if (value) setTheme(value);
            }}
            aria-label={copy.appearance}
          >
            <ToggleGroupItem value="dark" className="h-9 px-3 text-[13px]">
              <Moon data-icon="inline-start" />
              {copy.dark}
            </ToggleGroupItem>
            <ToggleGroupItem value="light" className="h-9 px-3 text-[13px]">
              <Sun data-icon="inline-start" />
              {copy.light}
            </ToggleGroupItem>
          </ToggleGroup>
        </FieldSet>
        <DialogFooter>
          <SignOutButton />
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function isSaved(body: unknown): body is { ok: true; version: number } {
  return (
    typeof body === "object" &&
    body !== null &&
    "ok" in body &&
    body.ok === true &&
    "version" in body &&
    typeof body.version === "number"
  );
}

function isStale(body: unknown): body is { ok: false; memory: Memory; version: number } {
  if (typeof body !== "object" || body === null) return false;
  if (!("error" in body) || body.error !== "stale") return false;
  if (!("version" in body) || typeof body.version !== "number") return false;
  if (!("memory" in body) || typeof body.memory !== "object" || body.memory === null) return false;
  const memory = body.memory as Record<string, unknown>;
  return FIELDS.every((field) => typeof memory[field] === "string");
}
