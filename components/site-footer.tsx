import Link from "next/link";
import { ContactDialog } from "@/components/landing/contact-dialog";
import { landingContent } from "@/lib/landing/content";

const linkClassName =
  "inline-flex min-h-11 items-center rounded-md hover:text-t1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring desk:min-h-8";

export function SiteFooter() {
  return (
    <footer className="relative border-t border-line">
      <nav
        aria-label={landingContent.footer.label}
        className="flex min-h-14 items-center justify-center gap-6 px-6 text-[13.5px] text-t3 desk:justify-end desk:px-12"
      >
        {landingContent.footer.links.map((link) => (
          <Link key={link.href} href={link.href} className={linkClassName}>
            {link.label}
          </Link>
        ))}
        <ContactDialog triggerClassName={linkClassName} />
      </nav>
    </footer>
  );
}
