#!/usr/bin/env bash
# Looks at a server before anything is installed on it. Changes nothing.
#   bash inspect.sh
echo "== System";    . /etc/os-release 2>/dev/null; echo "$PRETTY_NAME, $(nproc) CPUs"
echo "== Memory";    free -h | sed -n '1,2p'
echo "== Disk";      df -h / | sed -n '1,2p'
echo "== Docker";    (docker --version && docker compose version) 2>&1 | head -2
echo "== Containers running"; docker ps --format '{{.Names}}  {{.Image}}  {{.Ports}}' 2>/dev/null | head -30
echo "== Listening on (port and program)"; (ss -ltnpH 2>/dev/null || netstat -ltnp 2>/dev/null) | awk '{print $4, $NF}' | sort -u | head -40
echo "== Web server"; for s in nginx apache2 caddy traefik; do systemctl is-active --quiet $s 2>/dev/null && echo "$s is running as a service"; done; docker ps --format '{{.Image}}' 2>/dev/null | grep -iE 'nginx|caddy|traefik|proxy' | sed 's/^/in a container: /'
echo "== Firewall";  (ufw status 2>/dev/null | head -12) || true
echo "== Port 3100 free?"; (ss -ltnH 2>/dev/null | grep -q ':3100 ' && echo "in use") || echo "free"
