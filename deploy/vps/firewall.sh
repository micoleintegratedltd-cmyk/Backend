#!/usr/bin/env bash
# Lets SSH in from anywhere and web traffic in only from Cloudflare, so nobody can skip Cloudflare or fake the
# client IP header. Run as root; run again when Cloudflare changes its address ranges.
set -euo pipefail

ufw --force reset
ufw default deny incoming
ufw default allow outgoing
ufw allow OpenSSH
for range in $(curl -fsS https://www.cloudflare.com/ips-v4) $(curl -fsS https://www.cloudflare.com/ips-v6); do
  ufw allow proto tcp from "$range" to any port 80,443
done
ufw --force enable
ufw status numbered
