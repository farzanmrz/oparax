import type { Metadata } from "next";
import { LegalPage } from "@/components/legal/legal-page";
import { privacyPolicy } from "@/lib/legal/content";

export const metadata: Metadata = {
  title: `${privacyPolicy.title} | Oparax`,
  description: privacyPolicy.description,
  alternates: { canonical: privacyPolicy.path },
};

export default function PrivacyPage() {
  return <LegalPage document={privacyPolicy} />;
}
