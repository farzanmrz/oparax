import { Check, Mail } from "lucide-react";
import { lift, liftHigh } from "@/components/one/stage";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { landingContent } from "@/lib/landing/content";
import { cn } from "@/lib/utils";

const fan = landingContent.fan;

// Depicted controls are real primitives, disabled and out of the tab order, shown at full contrast.
const shown = "disabled:opacity-100 disabled:pointer-events-none";
const object = cn(lift, "absolute gap-0 py-0 ring-0 text-t1");

/** The four objects a bot produces, fanned on the page: the person with proof, the computer on
 * LinkedIn, the email draft waiting for an OK, and the follow-up. Fixed sample content only. */
export function ProductFan() {
  return (
    <section
      aria-label={fan.label}
      className="ph-no-autocapture relative hidden h-[800px] w-[750px] shrink-0 select-none min-[1240px]:block"
    >
      <PersonCard />
      <ComputerCard />
      <BotChip />
      <EmailCard />
      <FollowUpCard />
    </section>
  );
}

function PersonCard() {
  const person = fan.person;
  return (
    <Card className={cn(object, "top-[45px] left-0 w-[405px] -rotate-3 p-5")}>
      <div className="flex items-start gap-3">
        <Avatar className="size-10">
          <AvatarFallback className="bg-raised text-[13px] font-semibold text-t2">
            {person.initials}
          </AvatarFallback>
        </Avatar>
        <div className="min-w-0 flex-1">
          <p className="text-[15px] font-semibold">{person.name}</p>
          <p className="text-[13px] text-t3">
            {person.role} · {person.company}
          </p>
        </div>
        <Badge className="bg-[var(--ok-soft)] text-[12px] text-[var(--ok)]">{person.status}</Badge>
      </div>
      <div className="mt-4 flex items-start gap-3 rounded-lg bg-well px-4 py-3">
        <Badge className="mt-0.5 bg-[var(--kind-article-soft)] text-[11px] text-[var(--kind-article)]">
          {person.source}
        </Badge>
        <blockquote className="text-[13.5px] leading-relaxed text-t1 italic">
          “{person.quote}”
        </blockquote>
      </div>
    </Card>
  );
}

function ComputerCard() {
  const computer = fan.computer;
  return (
    <Card className={cn(object, "top-0 left-[390px] w-[360px] rotate-3 p-3")}>
      <div className="flex items-center gap-2 px-1 pb-2.5">
        <span aria-hidden="true" className="size-2 rounded-full bg-[var(--ok)]" />
        <p className="text-[14px] font-semibold">{computer.title}</p>
        <p className="text-[13px] text-t3">{computer.place}</p>
        <Button
          variant="outline"
          size="sm"
          disabled
          tabIndex={-1}
          className={cn(shown, "ml-auto text-[12px] text-t1")}
        >
          {computer.takeOver}
        </Button>
      </div>
      {/* The page on the computer is a website in its own colors, so it stays light in both themes. */}
      <div className="rounded-lg bg-[var(--kind-article-soft)] p-2.5">
        <div className="overflow-hidden rounded-md bg-[#ffffff] text-[#0e1116]">
          <div className="flex items-center gap-2 border-b border-[rgb(16_24_40/0.1)] px-3 py-2">
            <span aria-hidden="true" className="flex gap-1">
              <span className="size-1.5 rounded-full bg-[#878d99]" />
              <span className="size-1.5 rounded-full bg-[#878d99]" />
              <span className="size-1.5 rounded-full bg-[#878d99]" />
            </span>
            <p className="flex-1 truncate rounded bg-[#f3f4f7] px-2 py-0.5 text-[11.5px] text-[#343a45]">
              {computer.address}
            </p>
          </div>
          <p className="px-3 pt-2.5 pb-1.5 text-[12.5px] font-semibold">{computer.heading}</p>
          <ul className="flex flex-col gap-1 px-2 pb-2">
            {computer.rows.map((row) => (
              <li
                key={row.name}
                className={cn(
                  "flex items-center gap-2.5 rounded-md px-2 py-1.5",
                  row.picked && "bg-[rgb(13_148_136/0.12)]",
                )}
              >
                <Avatar className="size-7">
                  <AvatarFallback className="bg-[#e9ecf2] text-[10.5px] font-semibold text-[#343a45]">
                    {row.initials}
                  </AvatarFallback>
                </Avatar>
                <div className="min-w-0">
                  <p className="text-[13px] font-semibold">{row.name}</p>
                  <p className="truncate text-[11.5px] text-[#5f6672]">{row.detail}</p>
                </div>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </Card>
  );
}

function BotChip() {
  const bot = fan.bot;
  return (
    <div
      className={cn(
        lift,
        "absolute top-[235px] left-[130px] flex items-center gap-2.5 px-2.5 py-2",
      )}
    >
      <span className="relative">
        <Avatar className="size-8 rounded-md">
          <AvatarFallback className="rounded-md bg-[var(--kind-article-soft)] text-[11px] font-bold text-[var(--kind-article)]">
            {bot.initials}
          </AvatarFallback>
        </Avatar>
        <span
          aria-hidden="true"
          className="absolute -right-0.5 -bottom-0.5 size-2.5 rounded-full bg-[var(--caution)] ring-2 ring-[var(--window)]"
        />
      </span>
      <div>
        <p className="text-[13px] font-semibold text-t1">{bot.name}</p>
        <p className="text-[12px] text-[var(--caution)]">{bot.status}</p>
      </div>
    </div>
  );
}

function EmailCard() {
  const email = fan.email;
  const rows = [
    { label: email.fromLabel, value: email.from, strong: false, icon: true },
    { label: email.toLabel, value: email.to, strong: false, icon: false },
    { label: email.subjectLabel, value: email.subject, strong: true, icon: false },
  ];
  return (
    <Card
      className={cn(
        liftHigh,
        "absolute top-[293px] left-[113px] w-[470px] gap-0 border-[var(--caution)]/50 py-0 ring-0 text-t1",
      )}
    >
      <div className="flex items-center gap-2 border-b border-line px-5 py-3">
        <Mail aria-hidden="true" className="size-4 text-t2" />
        <p className="text-[14px] font-semibold">{email.title}</p>
        <p className="ml-auto text-[13px] font-medium text-[var(--caution)]">{email.status}</p>
      </div>
      <div className="px-5 pt-4 pb-5">
        <dl className="grid grid-cols-[64px_1fr] gap-y-1.5 text-[13.5px]">
          {rows.map((row) => (
            <div key={row.label} className="contents">
              <dt className="text-t3">{row.label}</dt>
              <dd className={cn("flex items-center gap-1.5", row.strong && "font-semibold")}>
                {row.icon ? <Mail aria-hidden="true" className="size-3.5 text-t3" /> : null}
                {row.value}
              </dd>
            </div>
          ))}
        </dl>
        <p className="mt-4 text-[14px] leading-relaxed text-t1">{email.body}</p>
        <div className="mt-5 flex items-center gap-2">
          <Button size="lg" disabled tabIndex={-1} className={cn(shown, "h-9 px-4 text-[14px]")}>
            {email.send}
          </Button>
          <Button
            variant="outline"
            size="lg"
            disabled
            tabIndex={-1}
            className={cn(shown, "h-9 px-4 text-[14px] text-t1")}
          >
            {email.alwaysAllow}
          </Button>
          <Button
            variant="ghost"
            size="lg"
            disabled
            tabIndex={-1}
            className={cn(shown, "h-9 px-4 text-[14px] text-t1")}
          >
            {email.edit}
          </Button>
          <Button
            variant="ghost"
            size="lg"
            disabled
            tabIndex={-1}
            className={cn(shown, "ml-auto h-9 px-3 text-[14px] text-t2")}
          >
            {email.discard}
          </Button>
        </div>
      </div>
    </Card>
  );
}

function FollowUpCard() {
  const followUp = fan.followUp;
  return (
    <Card className={cn(object, "top-[600px] left-[455px] w-[275px] rotate-2 p-4")}>
      <div className="flex items-center">
        <p className="text-[14px] font-semibold">{followUp.title}</p>
        <Badge className="ml-auto bg-[var(--caution-soft)] text-[12px] text-[var(--caution)]">
          {followUp.when}
        </Badge>
      </div>
      <ol className="mt-3 flex flex-col gap-3">
        {followUp.steps.map((step) => (
          <li key={step.title} className="flex gap-3">
            <span
              aria-hidden="true"
              className="mt-1 flex size-3.5 shrink-0 items-center justify-center"
            >
              {step.state === "done" ? (
                <Check className="size-3.5 text-[var(--ok)]" />
              ) : (
                <span
                  className={cn(
                    "size-2 rounded-full",
                    step.state === "next" ? "bg-[var(--caution)]" : "border-[1.5px] border-t3",
                  )}
                />
              )}
            </span>
            <div>
              <p className="text-[13.5px] font-semibold">{step.title}</p>
              <p className="text-[12.5px] text-t3">{step.detail}</p>
            </div>
          </li>
        ))}
      </ol>
    </Card>
  );
}
