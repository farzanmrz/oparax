import Link from "next/link";
import { OparaxMark } from "@/components/logo";
import { ThemeToggle } from "@/components/theme-toggle";
import { Button } from "@/components/ui/button";
import { landingContent } from "@/lib/landing/content";

const copy = landingContent.navigation;

/** The visitor header: the mark home, Log in, Sign up (left out where the page holds the sign-up
 * card) and the appearance switch. A signed-in visitor who presses Log in lands on their bots. */
export function SiteHeader({ signUp = true }: { readonly signUp?: boolean }) {
  return (
    <header className="relative z-20">
      <div className="flex h-16 items-center gap-2 px-6 desk:px-12">
        <Link
          href="/"
          aria-label={copy.home}
          className="mr-auto inline-flex min-h-11 items-center gap-2 rounded-md text-[16px] font-semibold tracking-[-0.01em] text-t1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          <OparaxMark className="size-[18px]" />
          {landingContent.brand}
        </Link>
        <Button asChild variant="ghost" className="h-11 px-3 text-[14px] text-t1 desk:h-8">
          <Link href="/login">{copy.logIn}</Link>
        </Button>
        {signUp ? (
          <Button asChild className="h-11 px-3 text-[14px] desk:h-8">
            <Link href="/signup">{copy.signUp}</Link>
          </Button>
        ) : null}
        <ThemeToggle className="border border-line-strong desk:size-8" />
      </div>
    </header>
  );
}
