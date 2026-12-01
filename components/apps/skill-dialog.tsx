"use client";

import { Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { apps, errorText } from "@/components/apps/copy";
import { postJson } from "@/components/chat/hooks";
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
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { INSTRUCTIONS_MAX } from "@/lib/limits";

const copy = apps.skills;

export type SkillValues = { name: string; description: string; instructions: string };
type Skill = SkillValues & { id: string };

const EMPTY: SkillValues = { name: "", description: "", instructions: "" };

/** New skill (no `skill`) or Edit, with Delete, for one skill of the library. */
export function SkillDialog({ skill }: { readonly skill?: Skill }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [values, setValues] = useState<SkillValues>(EMPTY);
  const [pending, setPending] = useState<"save" | "remove" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const prefix = skill ? `skill-${skill.id}` : "skill-new";

  // Each opening starts from the skill as the server last rendered it.
  function onOpenChange(next: boolean) {
    setOpen(next);
    if (!next) return;
    setValues(
      skill
        ? { name: skill.name, description: skill.description, instructions: skill.instructions }
        : EMPTY,
    );
    setError(null);
  }

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending("save");
    setError(null);
    const result = skill
      ? await postJson("/api/skills", { id: skill.id, ...values }, "PATCH")
      : await postJson("/api/skills", values);
    setPending(null);
    if (!result.ok) {
      setError(errorText(result.error, apps.errors.skillInvalid));
      return;
    }
    setOpen(false);
    router.refresh();
  }

  async function remove() {
    if (!skill) return;
    setPending("remove");
    setError(null);
    const result = await postJson("/api/skills", { id: skill.id }, "DELETE");
    setPending(null);
    if (!result.ok) {
      setError(errorText(result.error, apps.errors.skillInvalid));
      return;
    }
    setOpen(false);
    router.refresh();
  }

  function set(field: keyof SkillValues) {
    return (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      setValues((now) => ({ ...now, [field]: event.target.value }));
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>
        {skill ? (
          <Button
            variant="ghost"
            size="sm"
            aria-label={copy.editLabel(skill.name)}
            className="h-8 px-2.5 text-[13px] text-t2"
          >
            {copy.edit}
          </Button>
        ) : (
          <Button variant="outline" className="h-9 px-3.5 text-[13px]">
            <Plus data-icon="inline-start" />
            {copy.newSkill}
          </Button>
        )}
      </DialogTrigger>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto overscroll-contain border-line bg-[var(--window)] sm:max-w-[560px]">
        <DialogHeader>
          <DialogTitle>{skill ? copy.dialogEdit : copy.dialogNew}</DialogTitle>
          <DialogDescription>{copy.dialogDescription}</DialogDescription>
        </DialogHeader>
        <form onSubmit={save} aria-busy={pending !== null} className="flex flex-col gap-5">
          <FieldGroup className="gap-4">
            <Field data-invalid={error ? true : undefined}>
              <FieldLabel htmlFor={`${prefix}-name`}>{copy.name}</FieldLabel>
              <Input
                id={`${prefix}-name`}
                required
                maxLength={60}
                value={values.name}
                onChange={set("name")}
                aria-invalid={error ? true : undefined}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor={`${prefix}-description`}>{copy.descriptionField}</FieldLabel>
              <Input
                id={`${prefix}-description`}
                maxLength={300}
                value={values.description}
                onChange={set("description")}
              />
              <FieldDescription>{copy.descriptionHint}</FieldDescription>
            </Field>
            <Field>
              <FieldLabel htmlFor={`${prefix}-instructions`}>{copy.instructions}</FieldLabel>
              <Textarea
                id={`${prefix}-instructions`}
                required
                rows={7}
                maxLength={INSTRUCTIONS_MAX}
                value={values.instructions}
                onChange={set("instructions")}
                className="text-[13.5px]"
              />
            </Field>
          </FieldGroup>
          {error ? (
            <p role="alert" className="text-[13px] text-[var(--error)]">
              {error}
            </p>
          ) : null}
          <DialogFooter className="gap-2 sm:justify-between">
            {skill ? (
              <Button
                type="button"
                variant="destructive"
                disabled={pending !== null}
                onClick={remove}
                className="h-9 px-3 text-[13px]"
              >
                {pending === "remove" ? <Spinner data-icon="inline-start" /> : null}
                {pending === "remove" ? copy.removing : copy.remove}
              </Button>
            ) : (
              <span aria-hidden="true" />
            )}
            <Button type="submit" disabled={pending !== null} className="h-9 px-4 text-[13.5px]">
              {pending === "save" ? <Spinner data-icon="inline-start" /> : null}
              {pending === "save" ? copy.saving : copy.save}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
