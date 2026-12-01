import type { Metadata } from "next";
import { LegalPage } from "@/components/legal/legal-page";
import { termsOfService } from "@/lib/legal/content";

export const metadata: Metadata = {
  title: `${termsOfService.title} | Oparax`,
  description: termsOfService.description,
  alternates: { canonical: termsOfService.path },
};

export default function TermsPage() {
  return <LegalPage document={termsOfService} />;
}
