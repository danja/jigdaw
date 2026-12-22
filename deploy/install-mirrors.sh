#!/usr/bin/env bash
# deploy/install-mirrors.sh
set -euo pipefail

stage="$(realpath "${1:?Usage: install-mirrors.sh STAGE}")"
site=/etc/nginx/sites-enabled/strandz.it.conf
snippet=/etc/nginx/snippets/jig-mirrors.conf
releases=/var/www/jig-spec-releases
current=/var/www/jig-spec
include="include $snippet;"

(cd "$stage" && sha256sum --strict -c SHA256SUMS)
test -s "$stage/docs-site/index.html"
test -s "$stage/docs-site/host-plugin-contract.html"

if [[ -e "$current" && ! -L "$current" ]]; then
    echo "$current must be a release symlink" >&2
    exit 1
fi

install -d -m 755 "$releases"
release="$(mktemp -d "$releases/release.XXXXXXXX")"
cp -R "$stage/docs-site/." "$release"
chmod -R u=rwX,go=rX "$release"
chown -R root:root "$release"

backup="$(mktemp -d)"
cp -L "$site" "$backup/site"
if [[ -f "$snippet" ]]; then cp "$snippet" "$backup/snippet"; fi
previous="$(readlink "$current" || true)"

set_current() {
    ln -s "$1" "$release/current"
    mv -Tf "$release/current" "$current"
}

rollback() {
    trap - ERR
    cat "$backup/site" > "$site"
    if [[ -f "$backup/snippet" ]]; then
        install -m 644 "$backup/snippet" "$snippet"
    else
        rm -f "$snippet"
    fi
    if [[ -n "$previous" ]]; then
        set_current "$previous"
    else
        rm -f "$current"
    fi
    nginx -t && systemctl reload nginx
    exit 1
}
trap rollback ERR

install -m 644 "$stage/jig-mirrors.conf" "$snippet"
if ! grep -Fxq "$include" "$site"; then
    awk -v snippet_line="$include" '
        /^include \/etc\/nginx\/snippets\/jig-essentials\.conf;$/ { print; print snippet_line; found++; next }
        { print }
        END { if (found != 1) exit 1 }
    ' "$backup/site" > "$backup/updated"
    cat "$backup/updated" > "$site"
fi
nginx -t
set_current "$release"
systemctl reload nginx
trap - ERR
printf 'Activated %s\nPrevious release: %s\nConfiguration backup: %s\n' "$release" "${previous:-none}" "$backup"
