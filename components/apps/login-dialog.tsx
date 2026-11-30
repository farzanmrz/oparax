"use client";

import { Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { apps, errorText } from "@/components/apps/copy";
import { postJson } from "@/components/chat/hooks";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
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

const copy = apps.vault;

// Passwords are typed, sent once to the vault route and cleared; no field is ever prefilled.
// The whole form carries ph-no-capture so session replay never records a login.

type Login = { id: string; label: string; site: string };
type AddValues = { site: string; label: string; username: string; password: string };

const EMPTY: AddValues = { site: "", label: "", username: "", password: "" };

/** One write to the vault route; closes and refreshes the page on success, else shows the code. */
function useVaultWrite() {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(body: unknown, method: string): Promise<boolean> {
    setPending(true);
    setError(null);
    const result = await postJson("/api/vault/logins", body, method);
    setPending(false);
    if (!result.ok) {
      setError(errorText(result.error, apps.errors.loginInvalid));
      return false;
    }
    router.refresh();
    return true;
  }

  return { pending, error, setError, run };
}

/** Add login: site, label, username and password. */
export function AddLoginDialog() {
  const [open, setOpen] = useState(false);
  const [values, setValues] = useState<AddValues>(EMPTY);
  const { pending, error, setError, run } = useVaultWrite();

  function onOpenChange(next: boolean) {
    setOpen(next);
    setValues(EMPTY);
    setError(null);
  }

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (await run(values, "POST")) onOpenChange(false);
  }

  function set(field: keyof AddValues) {
    return (event: React.ChangeEvent<HTMLInputElement>) =>
      setValues((now) => ({ ...now, [field]: event.target.value }));
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>
        <Button variant="outline" className="h-9 px-3.5 text-[13px]">
          <Plus data-icon="inline-start" />
          {copy.addLogin}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto overscroll-contain border-line bg-[var(--window)] sm:max-w-[480px]">
        <DialogHeader>
          <DialogTitle>{copy.dialogAdd}</DialogTitle>
          <DialogDescription>{copy.dialogAddDescription}</DialogDescription>
        </DialogHeader>
        <form
          onSubmit={save}
          aria-busy={pending}
          autoComplete="off"
          className="ph-no-capture flex flex-col gap-5"
        >
          <FieldGroup className="gap-4">
            <Field>
              <FieldLabel htmlFor="login-site">{copy.site}</FieldLabel>
              <Input
                id="login-site"
                required
                maxLength={253}
                inputMode="url"
                autoCapitalize="none"
                spellCheck={false}
                value={values.site}
                onChange={set("site")}
              />
              <FieldDescription>{copy.siteHint}</FieldDescription>
            </Field>
            <Field>
              <FieldLabel htmlFor="login-label">{copy.label}</FieldLabel>
              <Input
                id="login-label"
                required
                maxLength={60}
                value={values.label}
                onChange={set("label")}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="login-username">{copy.username}</FieldLabel>
              <Input
                id="login-username"
                required
                maxLength={200}
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                value={values.username}
                onChange={set("username")}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="login-password">{copy.password}</FieldLabel>
              <Input
                id="login-password"
                type="password"
                required
                maxLength={200}
                autoComplete="new-password"
                value={values.password}
                onChange={set("password")}
                className="ph-no-capture"
              />
            </Field>
          </FieldGroup>
          {error ? (
            <p role="alert" className="text-[13px] text-[var(--error)]">
              {error}
            </p>
          ) : null}
          <DialogFooter>
            <Button type="submit" disabled={pending} className="h-9 px-4 text-[13.5px]">
              {pending ? <Spinner data-icon="inline-start" /> : null}
              {pending ? copy.saving : copy.save}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Replace password: a new password for one login; every bot asks again afterwards. */
export function ReplacePasswordDialog({ login }: { readonly login: Login }) {
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState("");
  const { pending, error, setError, run } = useVaultWrite();
  const fieldId = `login-${login.id}-password`;

  function onOpenChange(next: boolean) {
    setOpen(next);
    setPassword("");
    setError(null);
  }

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (await run({ id: login.id, password }, "PATCH")) onOpenChange(false);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          aria-label={copy.replaceLabel(login.label)}
          className="h-8 px-2.5 text-[13px] text-t2"
        >
          {copy.replace}
        </Button>
      </DialogTrigger>
      <DialogContent className="border-line bg-[var(--window)] sm:max-w-[440px]">
        <DialogHeader>
          <DialogTitle>{copy.dialogReplace(login.label)}</DialogTitle>
          <DialogDescription>{copy.dialogReplaceDescription}</DialogDescription>
        </DialogHeader>
        <form
          onSubmit={save}
          aria-busy={pending}
          autoComplete="off"
          className="ph-no-capture flex flex-col gap-5"
        >
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor={fieldId}>{copy.newPassword}</FieldLabel>
              <Input
                id={fieldId}
                type="password"
                required
                maxLength={200}
                autoComplete="new-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                className="ph-no-capture"
              />
            </Field>
          </FieldGroup>
          {error ? (
            <p role="alert" className="text-[13px] text-[var(--error)]">
              {error}
            </p>
          ) : null}
          <DialogFooter>
            <Button type="submit" disabled={pending} className="h-9 px-4 text-[13.5px]">
              {pending ? <Spinner data-icon="inline-start" /> : null}
              {pending ? copy.saving : copy.replace}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Delete a login, after a confirmation naming the site it signs in to. */
export function DeleteLoginDialog({ login }: { readonly login: Login }) {
  const [open, setOpen] = useState(false);
  const { pending, error, setError, run } = useVaultWrite();

  function onOpenChange(next: boolean) {
    setOpen(next);
    setError(null);
  }

  async function remove() {
    if (await run({ id: login.id }, "DELETE")) setOpen(false);
  }

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          aria-label={copy.removeLabel(login.label)}
          className="h-8 px-2.5 text-[13px] text-t2"
        >
          {copy.remove}
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent className="border-line bg-[var(--window)]">
        <AlertDialogHeader>
          <AlertDialogTitle>{copy.removeTitle(login.label)}</AlertDialogTitle>
          <AlertDialogDescription>{copy.removeDescription(login.site)}</AlertDialogDescription>
        </AlertDialogHeader>
        {error ? (
          <p role="alert" className="text-[13px] text-[var(--error)]">
            {error}
          </p>
        ) : null}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending} className="h-9 px-4 text-[13px]">
            {copy.cancel}
          </AlertDialogCancel>
          <Button
            variant="destructive"
            disabled={pending}
            onClick={remove}
            className="h-9 px-4 text-[13px]"
          >
            {pending ? <Spinner data-icon="inline-start" /> : null}
            {copy.remove}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
