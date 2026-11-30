// The start job of one bot computer (carried from origin/main:lib/desktop-job.sh). "inspect"
// answers at once, so the server polls instead of holding one long command open; "boot" is run
// detached and runs start.sh. Concurrent callers share one start. Each fresh request gets two
// tries; a poll inside a request does not reset them.
// The text is a TypeScript template, so the script spells no "$" followed by "{" of its own.

export const JOB_SH = String.raw`#!/usr/bin/env bash
set -euo pipefail
umask 077
mode=$1
arg=""
if (( $# > 1 )); then arg=$2; fi
root="$HOME/.oparax"
job="$root/job"
scripts=$(dirname "$(realpath "$BASH_SOURCE")")
release=$(basename "$scripts")
mkdir -p "$job"
exec 8>"$root/job.lock"
flock -w 4 8
now=$(date +%s)
boot_id=$(cat /proc/sys/kernel/random/boot_id)
get() { if [[ -f $1 ]]; then cat "$1"; fi; }
put() { printf '%s\n' "$2" > "$1.tmp"; mv -f "$1.tmp" "$1"; }
current() { [[ $(get "$job/machine") == "$boot_id" && $(get "$job/release") == "$release" ]]; }
in_flight() {
  local phase changed age pid
  current || return 1
  phase=$(get "$job/phase")
  changed=$(get "$job/changed")
  [[ $changed =~ ^[0-9]+$ ]] || return 1
  age=$((now - changed))
  if [[ $phase == queued ]]; then (( age >= 0 && age < 18 )); return; fi
  [[ $phase == running ]] && (( age >= 0 && age < 320 )) || return 1
  pid=$(get "$job/pid")
  [[ $pid =~ ^[1-9][0-9]*$ ]] && kill -0 "$pid" 2>/dev/null
}
healthy() {
  [[ $(curl --fail --silent --max-time 2 http://127.0.0.1:6081/healthz) == "ready $release" ]] &&
    timeout 2 bash -c 'exec 3<>/dev/tcp/127.0.0.1/5900; IFS= read -r b <&3; [[ $b == RFB* ]]' 2>/dev/null &&
    curl --fail --silent --max-time 2 http://127.0.0.1:9222/json/version >/dev/null
}

if [[ $mode == inspect ]]; then
  [[ $arg == fresh || $arg == poll ]] || exit 2
  if current && [[ $(get "$job/phase") == ready ]] && healthy; then echo ready; exit 0; fi
  if in_flight; then echo starting; exit 0; fi
  count=$(get "$job/attempt")
  [[ $count =~ ^[0-9]+$ ]] || count=0
  if [[ $arg == fresh ]] || ! current; then count=0; fi
  if (( count >= 2 )); then put "$job/phase" failed; echo failed; exit 0; fi
  count=$((count + 1))
  put "$job/release" "$release"
  put "$job/machine" "$boot_id"
  put "$job/changed" "$now"
  put "$job/attempt" "$count"
  put "$job/phase" queued
  echo "launch $count"
  exit 0
fi

[[ $mode == boot && $arg =~ ^[12]$ ]] || exit 2
current && [[ $(get "$job/attempt") == "$arg" && $(get "$job/phase") == queued ]] || exit 0
put "$job/pid" "$$"
put "$job/changed" "$now"
put "$job/phase" running
flock -u 8
exec 8>&-
result=failed
if timeout -k 5s 300s bash "$scripts/start.sh" >/dev/null 2>&1 && healthy; then result=ready; fi
exec 8>"$root/job.lock"
flock -w 5 8
if current && [[ $(get "$job/attempt") == "$arg" ]]; then
  put "$job/changed" "$(date +%s)"
  put "$job/phase" "$result"
fi
`;
