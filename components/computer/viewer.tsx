"use client";

import { useEffect, useRef } from "react";

export type ViewGrant = {
  endpoint: string;
  grant: string;
  kind: "observe" | "control";
};

const exchangeSchema = (value: unknown): value is { token: string } =>
  typeof value === "object" &&
  value !== null &&
  typeof (value as { token?: unknown }).token === "string" &&
  /^[A-Za-z0-9_-]{43}$/.test((value as { token: string }).token);

// A grant is redeemed once. React may mount an effect twice in development, so both mounts share
// the one exchange for the same grant.
const exchanges = new Map<string, Promise<string | null>>();

function exchange({ endpoint, grant }: ViewGrant): Promise<string | null> {
  let pending = exchanges.get(grant);
  if (!pending) {
    pending = fetch(`${endpoint}/session`, {
      method: "POST",
      headers: { "content-type": "text/plain" },
      body: grant,
      mode: "cors",
      credentials: "omit",
      cache: "no-store",
    })
      .then(async (response) => {
        const body: unknown = response.ok ? await response.json() : null;
        return exchangeSchema(body) ? body.token : null;
      })
      .catch(() => null);
    exchanges.set(grant, pending);
  }
  return pending;
}

/**
 * The computer's live screen in the page, straight from its own proxy. The session token stays in
 * this component's memory and rides in the socket's subprotocol list. A watch-only session sends
 * no input; the proxy drops it as well.
 */
export function Viewer({
  view,
  label,
  onClosed,
  onInput,
}: {
  readonly view: ViewGrant;
  readonly label: string;
  readonly onClosed: () => void;
  readonly onInput: () => void;
}) {
  const screen = useRef<HTMLElement>(null);
  const closed = useRef(onClosed);
  closed.current = onClosed;

  useEffect(() => {
    const target = screen.current;
    if (!target) return;
    let cancelled = false;
    let rfb: { disconnect(): void } | null = null;
    (async () => {
      const token = await exchange(view);
      if (cancelled) return;
      if (!token) return closed.current();
      // The library touches the browser as it loads, so it is loaded here and never on the server.
      const { default: RFB } = await import("@novnc/novnc");
      if (cancelled) return;
      const socketUrl = `${view.endpoint.replace(/^https:/, "wss:")}/socket`;
      const client = new RFB(target, socketUrl, {
        shared: true,
        wsProtocols: ["binary", `oparax.${token}`],
      });
      client.viewOnly = view.kind === "observe";
      client.scaleViewport = true;
      client.resizeSession = false;
      client.focusOnClick = view.kind === "control";
      client.background = "transparent";
      client.addEventListener("disconnect", () => {
        // The session is already over, so the cleanup below has nothing left to disconnect.
        rfb = null;
        if (!cancelled) closed.current();
      });
      rfb = client;
    })();
    return () => {
      cancelled = true;
      rfb?.disconnect();
    };
  }, [view]);

  return (
    <section
      ref={screen}
      aria-label={label}
      onKeyDownCapture={view.kind === "control" ? onInput : undefined}
      onPointerDownCapture={view.kind === "control" ? onInput : undefined}
      onPointerMoveCapture={view.kind === "control" ? onInput : undefined}
      onWheelCapture={view.kind === "control" ? onInput : undefined}
      className="ph-no-capture size-full"
    />
  );
}
