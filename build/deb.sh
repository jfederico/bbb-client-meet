#!/bin/bash
# build/deb.sh — Build a .deb package for bbb-client-meet.
#
# Run from the repo root after `npm run build` (dist/ must exist).
# Output: artifacts/bbb-client-meet_<version>_all.deb
set -euo pipefail
cd "$(dirname "$0")/.."

if [ ! -d dist ]; then
  echo "dist/ not found. Run 'npm run build' first." >&2
  exit 1
fi

# Version from package.json
VERSION=$(node -p "require('./package.json').version")
GIT_SHA=$(git rev-parse --short HEAD 2>/dev/null || echo "unknown")
DEB_VERSION="${VERSION}"

echo "Building bbb-client-meet ${DEB_VERSION} (${GIT_SHA})"

PKG_DIR=$(mktemp -d)
trap 'rm -rf "$PKG_DIR"' EXIT

# --- Web root: /var/www/bbb-client-meet/meet/ ---
WEBROOT="${PKG_DIR}/var/www/bbb-client-meet/meet"
mkdir -p "$WEBROOT"
cp -a dist/assets "$WEBROOT/"
cp dist/index.html "$WEBROOT/"

# config.json is a conffile under /etc, symlinked into the web root
mkdir -p "${PKG_DIR}/etc/bigbluebutton/bbb-client-meet"
cp dist/config.json "${PKG_DIR}/etc/bigbluebutton/bbb-client-meet/config.json"
ln -s /etc/bigbluebutton/bbb-client-meet/config.json "$WEBROOT/config.json"

# --- nginx include ---
NGINX_DIR="${PKG_DIR}/etc/bigbluebutton/nginx"
mkdir -p "$NGINX_DIR"
cat > "${NGINX_DIR}/meet.nginx" <<'NGINX'
# bbb-client-meet: serve Meet at /meet/ on the BigBlueButton host.
location ^~ /meet/ {
  root /var/www/bbb-client-meet;
  try_files $uri /meet/index.html;
  location ^~ /meet/assets/ { root /var/www/bbb-client-meet; expires 7d; }
}
NGINX

# --- DEBIAN control ---
mkdir -p "${PKG_DIR}/DEBIAN"
chmod 0755 "${PKG_DIR}/DEBIAN"

INSTALLED_SIZE=$(du -sk "$PKG_DIR" | cut -f1)

cat > "${PKG_DIR}/DEBIAN/control" <<EOF
Package: bbb-client-meet
Version: ${DEB_VERSION}
Architecture: all
Maintainer: Jesus Federico <jfederico@gmail.com>
Installed-Size: ${INSTALLED_SIZE}
Depends: nginx
Description: BigBlueButton Meet client
 A lightweight BigBlueButton 4.0 client built on the client contract.
 Served at /meet/ on the BigBlueButton host via nginx.
Homepage: https://github.com/jfederico/bbb-client-meet
EOF

# conffiles: config.json and the nginx include are preserved on upgrade
cat > "${PKG_DIR}/DEBIAN/conffiles" <<EOF
/etc/bigbluebutton/bbb-client-meet/config.json
/etc/bigbluebutton/nginx/meet.nginx
EOF

# postinst: reload nginx
cat > "${PKG_DIR}/DEBIAN/postinst" <<'EOF'
#!/bin/bash
set -e
if [ "$1" = "configure" ]; then
  # Reload nginx to pick up meet.nginx (included by the bigbluebutton site)
  if systemctl is-active --quiet nginx; then
    systemctl reload nginx || true
  fi
fi
EOF
chmod 0755 "${PKG_DIR}/DEBIAN/postinst"

# --- Build the .deb ---
mkdir -p artifacts
dpkg-deb --root-owner-group --build "$PKG_DIR" "artifacts/bbb-client-meet_${DEB_VERSION}_all.deb"
echo "Built: artifacts/bbb-client-meet_${DEB_VERSION}_all.deb"
dpkg-deb --info "artifacts/bbb-client-meet_${DEB_VERSION}_all.deb"
