import { OneAuthCard } from "@/components/auth/one-card";
import { ProductFan } from "@/components/landing/product-fan";
import { liftHigh, Stage } from "@/components/one/stage";
import { SiteFooter } from "@/components/site-footer";
import { SiteHeader } from "@/components/site-header";
import { landingContent } from "@/lib/landing/content";
import { cn } from "@/lib/utils";

/** The signed-out front door: the headline and the sign-up card on the left, the bot's work fanned
 * out on the right. Under 1240px the fan is hidden and the card is centered, as on /login. */
export function LandingPage() {
  return (
    <Stage light={760}>
      <a
        href="#landing-content"
        className="sr-only rounded-md focus:not-sr-only focus:fixed focus:top-2 focus:left-4 focus:z-50 focus:bg-background focus:p-3 focus-visible:ring-2 focus-visible:ring-ring"
      >
        {landingContent.navigation.skipToContent}
      </a>
      <SiteHeader signUp={false} />
      <main
        id="landing-content"
        tabIndex={-1}
        className="relative mx-auto flex w-[min(100%-48px,1210px)] flex-1 items-start justify-center gap-5 pt-10 pb-16 min-[1240px]:justify-between"
      >
        <div className="w-full max-w-[440px] pt-14">
          <h1 className="text-[34px] leading-[1.08] font-semibold tracking-[-0.03em] text-t1 desk:text-[42px]">
            {landingContent.headline}
          </h1>
          <p className="mt-4 text-[15px] leading-relaxed text-t2">{landingContent.description}</p>
          <section className={cn(liftHigh, "mt-6 p-7")}>
            <OneAuthCard initial="signup" syncUrl={false} />
          </section>
        </div>
        <ProductFan />
      </main>
      <SiteFooter />
    </Stage>
  );
}
