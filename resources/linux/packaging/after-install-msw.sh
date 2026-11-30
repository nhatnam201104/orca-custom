#!/bin/bash
# Orca MSW post-install script for Debian/Ubuntu (.deb).
# Intentionally registers no /usr/bin/* CLI shim so it never conflicts with GNOME Orca
# or an official Orca install. Configures Chromium's sandbox helper and installs the
# bundled AppArmor profile on Ubuntu 24.04+ (where unprivileged user namespaces are restricted).
set -e

SANDBOX='/opt/${sanitizedProductName}/chrome-sandbox'
if [ -f "$SANDBOX" ]; then
  # Use SUID chrome-sandbox only on kernels where user namespaces are unavailable.
  if ! { [ -L /proc/self/ns/user ] && unshare --user true >/dev/null 2>&1; }; then
    chmod 4755 "$SANDBOX" || true
  else
    chmod 0755 "$SANDBOX" || true
  fi
fi

if hash update-mime-database 2>/dev/null; then
  update-mime-database /usr/share/mime || true
fi

if hash update-desktop-database 2>/dev/null; then
  update-desktop-database /usr/share/applications || true
fi

# Install and load the AppArmor profile on Ubuntu 24.04+ (abi/4.0).
# On Ubuntu 22.04 (no abi/4.0 and no unprivileged-userns restriction), skip cleanly.
if apparmor_status --enabled >/dev/null 2>&1; then
  APPARMOR_PROFILE_SOURCE='/opt/${sanitizedProductName}/resources/apparmor-profile'
  APPARMOR_PROFILE_TARGET='/etc/apparmor.d/${executable}'
  if [ -f "$APPARMOR_PROFILE_SOURCE" ] &&
    apparmor_parser --skip-kernel-load --debug "$APPARMOR_PROFILE_SOURCE" >/dev/null 2>&1; then
    cp -f "$APPARMOR_PROFILE_SOURCE" "$APPARMOR_PROFILE_TARGET"
    if ! { [ -x '/usr/bin/ischroot' ] && /usr/bin/ischroot; } && hash apparmor_parser 2>/dev/null; then
      apparmor_parser --replace --write-cache --skip-read-cache "$APPARMOR_PROFILE_TARGET" || true
    fi
  else
    echo "Skipping AppArmor profile installation: AppArmor on this host does not support the bundled profile."
  fi
fi

exit 0
