#!/usr/bin/env bash
# deploy/install-nginx-snippets.sh
set -euo pipefail

stage="$(realpath "${1:?Usage: install-nginx-snippets.sh STAGE}")"
(cd "$stage" && sha256sum --strict -c SHA256SUMS)
test "$(id -u)" -eq 0

ssl_sites=/etc/nginx/sites-enabled
snippet_dir=/etc/nginx/snippets
vocab_dir=/var/www/jig-vocab
jiggy_site="$ssl_sites/strandz.it.conf"
vocab_site="$ssl_sites/hyperdata.it.conf"
backup="$(mktemp -d /var/backups/jig-nginx.XXXXXXXX)"
printf 'Configuration backup: %s\n' "$backup"

cp -L "$jiggy_site" "$backup/strandz.it.conf"
cp -L "$vocab_site" "$backup/hyperdata.it.conf"

for snippet in jiggy.conf jig-vocab.conf; do
    if [[ -e "$snippet_dir/$snippet" ]]; then
        cp -L "$snippet_dir/$snippet" "$backup/$snippet"
    fi
done
if [[ -d "$vocab_dir" ]]; then cp -a "$vocab_dir" "$backup/vocab"; fi

replace_include() {
    local original=$1 replacement=$2 file=$3
    if grep -Fxq "$replacement" "$file"; then
        ! grep -Fxq "$original" "$file"
        return
    fi
    awk -v old_line="$original" -v new_line="$replacement" '
        $0 == old_line { print new_line; found++; next }
        { print }
        END { if (found != 1) exit 1 }
    ' "$file" > "$backup/updated"
    cat "$backup/updated" > "$file"
}

rollback() {
    trap - ERR
    cat "$backup/strandz.it.conf" > "$jiggy_site"
    cat "$backup/hyperdata.it.conf" > "$vocab_site"
    for snippet in jiggy.conf jig-vocab.conf; do
        if [[ -e "$backup/$snippet" ]]; then
            install -m 644 "$backup/$snippet" "$snippet_dir/$snippet"
        else
            rm -f "$snippet_dir/$snippet"
        fi
    done
    if [[ -d "$backup/vocab" ]]; then
        cp -a "$backup/vocab/." "$vocab_dir/"
    fi
    exit 1
}
trap rollback ERR

install -d -m 755 "$vocab_dir"
install -m 644 "$stage/vocab/"{index.html,jigdaw.ttl} "$vocab_dir/"
install -m 644 "$stage/"{jiggy.conf,jig-vocab.conf} "$snippet_dir/"
replace_include 'include /home/github/jigdaw/deploy/nginx/jigdaw.conf;' "include $snippet_dir/jiggy.conf;" "$jiggy_site"
replace_include 'include /home/github/jigdaw/deploy/nginx/vocab.conf;' "include $snippet_dir/jig-vocab.conf;" "$vocab_site"
nginx -t
systemctl reload nginx
trap - ERR

curl -fsS 'https://hyperdata.it/xmlns/jigdaw/' | cmp - "$vocab_dir/index.html"
curl -fsS -H 'Accept: text/turtle' 'https://hyperdata.it/xmlns/jigdaw/' | cmp - "$vocab_dir/jigdaw.ttl"
curl -fsS -o /dev/null 'https://strandz.it/jiggy/'
