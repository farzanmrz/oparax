import { redirect } from "next/navigation";
import { LandingPage } from "@/components/landing/landing-page";
import { PostHogUserContext } from "@/components/posthog-user-context";
import { readAuthContext } from "@/lib/auth/identity";

export default async function HomePage() {
  const { user } = await readAuthContext();
  if (user) redirect("/bots");
  return (
    <>
      <PostHogUserContext id={null} email={undefined} />
      <LandingPage />
    </>
  );
}
