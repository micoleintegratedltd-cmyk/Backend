#!/usr/bin/env bash
# Lets SSH in from anywhere and web traffic in only from Cloudflare, so nobody can skip Cloudflare or fake the
# client IP header. Run as root; run again when Cloudflare changes its address ranges. With --direct, web traffic
# is allowed from anywhere, for while the API is reached without Cloudflare in front.
set -euo pipefail

ufw --force reset
ufw default deny incoming
ufw default allow outgoing
ufw allow OpenSSH
if [[ "${1:-}" == "--direct" ]]; then
  ufw allow proto tcp to any port 80,443
else
  for range in $(curl -fsS https://www.cloudflare.com/ips-v4) $(curl -fsS https://www.cloudflare.com/ips-v6); do
    ufw allow proto tcp from "$range" to any port 80,443
  done
fi
ufw --force enable
ufw status numbered
