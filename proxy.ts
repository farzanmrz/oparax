// Next.js proxy (formerly middleware.ts in older versions). Runs on every request to refresh auth session.
import type { NextRequest } from "next/server";
import { updateSession } from "@/lib/supabase/middleware";

export async function proxy(request: NextRequest) {
  return updateSession(request);
}

export const config = {
  matcher: [
    /*
     * Match all request paths except:
     * - _next/static (static files)
     * - _next/image (image optimization files)
     * - favicon.ico (favicon file)
     * - public image files (svg, png, jpg, etc.)
     * - Eve's routes, the scheduled jobs, the open hooks and the mail webhook: none needs the
     *   session refreshed here (a route handler's own Supabase client can refresh and set cookies)
     */
    "/((?!_next/static|_next/image|favicon.ico|opengraph-image|eve/|api/jobs/|api/hooks/|api/mail/webhook|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
