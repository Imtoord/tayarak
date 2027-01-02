#!/bin/sh
# Release API-base guard for the iPhone build.
#
# Mirrors the Android guard in apps/customer/android/app/build.gradle.kts (preReleaseBuild):
# a release build must carry --dart-define=API_BASE_URL=https://<reviewed host>/api/.
#
# Why this exists: without the define the app falls back to the loopback default
# (http://127.0.0.1:3001/api/, packages/tayarak_api/lib/basemap.dart). In a release build
# TayarakApi.validateBase then throws inside main() BEFORE runApp, so nothing is ever drawn
# and the app opens to a silent black screen. Android refuses such a build in Gradle; iOS had
# no equivalent, so a broken .ipa could be archived and uploaded. This phase closes that gap by
# failing the build with a clear message, exactly like Android.
#
# It runs early in the Runner target's build phases (right after CocoaPods' manifest check and
# before Flutter compiles Dart), so a misconfigured build fails fast. It reads DART_DEFINES (the
# base64, comma-separated defines Flutter injects via ios/Flutter/Generated.xcconfig) but never
# prints it: DART_DEFINES also carries the Firebase values, so the phase keeps showEnvVarsInLog
# off and this script only ever echoes the (public) API host, never the raw defines.
#
# See docs/production/PUSH.md (iPhone build command) and docs/SECURITY.md.

set -eu

fail() {
  # "error:" makes Xcode surface the line as a build error.
  echo "error: $1" >&2
  exit 1
}

# Enforce on release builds only. Prefer Flutter's own mode; fall back to the Xcode configuration
# (Generated.xcconfig does not always carry FLUTTER_BUILD_MODE). Lowercase and match by substring,
# the way Flutter's own backend does, so a "Release" configuration is never skipped by accident.
mode=$(printf '%s' "${FLUTTER_BUILD_MODE:-}" | tr '[:upper:]' '[:lower:]')
[ -n "$mode" ] || mode=$(printf '%s' "${CONFIGURATION:-}" | tr '[:upper:]' '[:lower:]')
case "$mode" in
  *release*) : ;;   # a release build: enforce below
  *) exit 0 ;;      # debug / profile / run outside a build: nothing to check
esac

defines="${DART_DEFINES:-}"
[ -n "$defines" ] || fail "Release iPhone build passed no --dart-define values. It needs --dart-define=API_BASE_URL=https://<reviewed API host>/api/ (see docs/production/PUSH.md)."

# DART_DEFINES is a comma-separated list of base64-encoded KEY=VALUE entries.
api=""
allow_local=0
old_ifs=$IFS
IFS=,
for entry in $defines; do
  decoded=$(printf '%s' "$entry" | base64 --decode 2>/dev/null || true)
  case "$decoded" in
    API_BASE_URL=*) api=${decoded#API_BASE_URL=} ;;
    ALLOW_LOCAL_API=true) allow_local=1 ;;
  esac
done
IFS=$old_ifs

# The offline demo's local-API switch must never reach a phone.
[ "$allow_local" -eq 0 ] || fail "ALLOW_LOCAL_API must never be set in a release iPhone build."
[ -n "$api" ] || fail "Release iPhone build is missing --dart-define=API_BASE_URL=https://<reviewed API host>/api/ (see docs/production/PUSH.md). Without it the app uses the loopback default and opens to a black screen."

# Validate the address the same way TayarakApi.validateBase and the Android guard do:
# https, a real (non-local) host, no credentials, no query and no fragment.
scheme=$(printf '%s' "$api" | sed -n 's,^\([A-Za-z][A-Za-z0-9+.-]*\)://.*,\1,p')
rest=${api#*://}
authority=${rest%%/*}
case "$authority" in
  \[*) host=${authority#\[}; host=${host%%\]*} ;;   # [ipv6] or [ipv6]:port
  *) host=${authority%%:*} ;;                        # host or host:port
esac
host=$(printf '%s' "$host" | tr '[:upper:]' '[:lower:]')

[ "$scheme" = "https" ] || fail "API_BASE_URL must be https, not '$api'."
case "$authority" in *@*) fail "API_BASE_URL must not carry credentials ('$api')." ;; esac
case "$api" in *\?*) fail "API_BASE_URL must have no query ('$api')." ;; esac
case "$api" in *\#*) fail "API_BASE_URL must have no fragment ('$api')." ;; esac
[ -n "$host" ] || fail "API_BASE_URL must name a host ('$api')."
case "$host" in
  localhost | 127.0.0.1 | 10.0.2.2 | ::1)
    fail "API_BASE_URL must not be a local address ('$host'); a phone cannot reach it." ;;
esac

echo "Release API-base guard: OK (https://$host/…)"
