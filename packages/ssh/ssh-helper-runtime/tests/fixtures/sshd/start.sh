#!/bin/sh
set -eu
ssh-keygen -q -t ed25519 -N '' -f /etc/ssh/ssh_host_ed25519_key
install -d -m 700 -o squid -g squid /home/squid/.ssh
install -m 600 -o squid -g squid /fixture-key.pub /home/squid/.ssh/authorized_keys
install -d -m 700 -o squid -g squid /home/squid/workspace
exec /usr/sbin/sshd -D -e -f /etc/ssh/sshd_config
