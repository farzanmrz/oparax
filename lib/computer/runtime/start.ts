// The script that brings up one bot computer: a virtual display, a window manager, a local VNC
// server, Chrome with a local debugging port, and the proxy (carried from
// origin/main:lib/desktop-start.sh). It runs inside the computer, started by job.sh.
// The text is a TypeScript template, so the script spells no "$" followed by "{" of its own.

/** Pinned and installed without its install scripts; the driver attaches it to the local Chrome. */
export const PUPPETEER_CORE = "puppeteer-core@25.19.0";

export const START_SH = String.raw`#!/usr/bin/env bash
set -euo pipefail
umask 077
export DISPLAY=:99
state="$HOME/.oparax"
mkdir -p "$state/chrome"
# Serialize duplicate starts within one machine, including requests served from other functions.
exec 9>"$state/start.lock"
flock -w 280 9
scripts=$(dirname "$(realpath "$BASH_SOURCE")")
release=$(basename "$scripts")
if ! command -v google-chrome-stable >/dev/null || ! command -v x11vnc >/dev/null || ! test -d /usr/share/nodejs/ws; then
  sudo apt-get -qq update
  sudo env DEBIAN_FRONTEND=noninteractive apt-get -qq install -y --no-install-recommends xvfb xauth x11-utils x11vnc openbox node-ws ca-certificates curl openssl
  if ! command -v google-chrome-stable >/dev/null; then
    package=$(mktemp --suffix=.deb)
    trap 'rm -f -- "$package"' EXIT
    curl --fail --silent --show-error --location --proto '=https' --proto-redir '=https' 'https://dl.google.com/linux/direct/google-chrome-stable_current_amd64.deb' -o "$package"
    sudo env DEBIAN_FRONTEND=noninteractive apt-get -qq install -y --no-install-recommends "$package"
  fi
fi
# Chrome never offers to save a password: sign-ins go through the vault, never the browser.
policy_dir=/etc/opt/chrome/policies/managed
policy_path="$policy_dir/oparax.json"
policy='{"PasswordManagerEnabled": false}'
if ! cmp -s "$policy_path" <(printf '%s\n' "$policy"); then
  sudo install -d -o root -g root -m 0755 "$policy_dir"
  printf '%s\n' "$policy" | sudo tee "$policy_dir/.oparax.next" >/dev/null
  sudo chmod 0644 "$policy_dir/.oparax.next"
  sudo mv -fT "$policy_dir/.oparax.next" "$policy_path"
fi
# The driver's browser library sits beside this release, installed without running its scripts.
if ! test -d "$scripts/node_modules/puppeteer-core"; then
  npm install --prefix "$scripts" --ignore-scripts --no-audit --no-fund --no-save --silent ${PUPPETEER_CORE} >/dev/null
fi
export XAUTHORITY="$state/xauthority"
if ! xdpyinfo -display "$DISPLAY" >/dev/null 2>&1; then
  touch "$XAUTHORITY"
  xauth -f "$XAUTHORITY" add "$DISPLAY" . "$(openssl rand -hex 16)"
  nohup Xvfb "$DISPLAY" -nolisten tcp -auth "$XAUTHORITY" -screen 0 1280x800x24 </dev/null >/dev/null 2>&1 9>&- &
  for _ in {1..45}; do xdpyinfo -display "$DISPLAY" >/dev/null 2>&1 && break; sleep .2; done
  xdpyinfo -display "$DISPLAY" >/dev/null
  nohup openbox </dev/null >/dev/null 2>&1 9>&- &
fi
rfb_up() { timeout 2 bash -c 'exec 3<>/dev/tcp/127.0.0.1/5900; IFS= read -r banner <&3; [[ $banner == RFB* ]]' 2>/dev/null; }
# X traffic is local, and the VNC socket has no public route. Only the proxy is exposed.
if ! rfb_up; then
  nohup x11vnc -display "$DISPLAY" -auth "$XAUTHORITY" -listen 127.0.0.1 -localhost -rfbport 5900 -forever -shared -nopw -noxdamage </dev/null >/dev/null 2>&1 9>&- &
fi
chrome_up() { curl --silent --fail --max-time 2 http://127.0.0.1:9222/json/version >/dev/null; }
if ! chrome_up; then
  # A restored disk can keep Chrome's lock from the previous machine. Remove it only when no
  # process on this machine uses the profile.
  if [[ -L "$state/chrome/SingletonLock" ]] && ! pgrep -f -- "--user-data-dir=$state/chrome( |$)" >/dev/null; then
    rm -f -- "$state/chrome/SingletonLock" "$state/chrome/SingletonSocket" "$state/chrome/SingletonCookie"
  fi
  # The debugging port listens on this machine only; the driver is its one client.
  nohup google-chrome-stable --user-data-dir="$state/chrome" --remote-debugging-address=127.0.0.1 --remote-debugging-port=9222 --password-store=basic --disable-dev-shm-usage --no-first-run --no-default-browser-check --start-maximized about:blank </dev/null >/dev/null 2>&1 9>&- &
  for _ in {1..60}; do chrome_up && break; sleep .25; done
  chrome_up || exit 3
fi
proxy_up() { [[ $(curl --silent --fail --max-time 2 http://127.0.0.1:6081/healthz 2>/dev/null) == "ready $release" ]]; }
if ! proxy_up; then
  # A machine restored from a snapshot can keep the owner's control file from before it slept; no
  # owner holds this machine before its proxy is up, so the bot is not locked out.
  rm -f -- "$state/owner-control"
  # A proxy from an earlier release keeps the port; replace it with this one.
  pkill -f -- "/\.oparax-runtime-[0-9a-f]*/proxy\.cjs" || true
  for _ in {1..20}; do curl --silent --max-time 1 http://127.0.0.1:6081/healthz >/dev/null 2>&1 || break; sleep .25; done
  nohup node "$scripts/proxy.cjs" </dev/null >/dev/null 2>&1 9>&- &
fi
for _ in {1..40}; do
  if proxy_up && rfb_up && chrome_up; then exit 0; fi
  sleep .25
done
exit 4
`;
