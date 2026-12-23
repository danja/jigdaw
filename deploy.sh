#!/usr/bin/env bash
# deploy.sh
# Deploy Jiggy to strandz.it, following docs/deployment.md ("Update Jiggy").
#
#   ./deploy.sh              build, test, check everything is pushed, update the server
#   ./deploy.sh --server     skip the local build and tests, only update the server
#   ./deploy.sh --nginx      also install the nginx snippets and vocabulary
#                            ("Update the vocabulary and nginx snippets")
#
# It never commits or pushes. If the build changes files, or main is not pushed,
# it stops and says so. The server is asked for sudo once per step.
set -euo pipefail

host=hyperdata
remote_repo=/home/github/jiggy
origin_url=https://github.com/danja/jiggy.git

cd "$(dirname "$(realpath "$0")")"

build=true
nginx=false
for arg in "$@"; do
    case $arg in
        --server) build=false ;;
        --nginx) nginx=true ;;
        *) echo "Unknown option $arg" >&2; exit 2 ;;
    esac
done

step() { printf '\n== %s\n' "$*"; }
fail() { echo "deploy: $*" >&2; exit 1; }

check_pushed() {
    local dir=$1
    test "$(git -C "$dir" branch --show-current)" = main || fail "$dir is not on main"
    test -z "$(git -C "$dir" status --porcelain)" || {
        git -C "$dir" status --short
        fail "$dir has uncommitted changes: commit and push them, then rerun"
    }
    git -C "$dir" fetch --quiet origin main
    test "$(git -C "$dir" rev-parse HEAD)" = "$(git -C "$dir" rev-parse origin/main)" ||
        fail "$dir main differs from origin/main: push (or pull) first"
}

if $build; then
    step "Build and test locally"
    npm ci
    npm run build
    npm test
fi

step "Check the working tree is committed and pushed"
check_pushed .
local_head=$(git rev-parse HEAD)

step "Update the server checkout on $host"
# One ssh session, so sudo asks for the password once.
remote=$(cat <<EOF
set -euo pipefail
repo=$remote_repo
dirty=\$(git -C "\$repo" status --short)
if [ -n "\$dirty" ]; then
    echo "\$dirty"
    echo "Server checkout has local edits. Review them before pulling." >&2
    exit 1
fi
if [ "\$(git -C "\$repo" remote get-url origin)" != "$origin_url" ]; then
    git -C "\$repo" remote set-url origin "$origin_url"
fi
old=\$(git -C "\$repo" rev-parse HEAD)
git -C "\$repo" pull --ff-only origin main
new=\$(git -C "\$repo" rev-parse HEAD)
test "\$new" = "$local_head" || { echo "Server is at \$new, expected $local_head" >&2; exit 1; }
# bin/serve.js imports from bin/ and src/, so a change there needs a restart.
if [ "\$old" != "\$new" ] && git -C "\$repo" diff --name-only "\$old" "\$new" -- bin src | grep -q .; then
    echo "Server code changed: restarting jigdaw"
    systemctl restart jigdaw
    sleep 2
else
    echo "No server code changed: no restart"
fi
systemctl is-active jigdaw
EOF
)
ssh -t "$host" "sudo bash -c $(printf '%q' "$remote")"

step "Check the live site"
curl -fsS -o /dev/null https://strandz.it/jiggy/sw.js
curl -fsS -o /dev/null -H 'Accept: text/turtle' https://strandz.it/jigdaw/plugins/pulse/
echo "strandz.it/jiggy/ answers"

if $nginx; then
    step "Install nginx snippets and vocabulary"
    npm run build:vocab
    cmp deploy/vocab/jigdaw.ttl ../jig-spec/vocabs/jigdaw.ttl ||
        fail "deploy/vocab/jigdaw.ttl differs from ../jig-spec/vocabs/jigdaw.ttl: update Jiggy's copy first"
    stage=$(mktemp -d /tmp/jig-nginx.XXXXXXXX)
    trap 'rm -rf "$stage"' EXIT
    mkdir "$stage/vocab"
    cp deploy/install-nginx-snippets.sh "$stage/"
    cp deploy/nginx/jigdaw.conf "$stage/jiggy.conf"
    sed 's@/home/github/jigdaw/deploy/vocab@/var/www/jig-vocab@g' \
        deploy/nginx/vocab.conf > "$stage/jig-vocab.conf"
    cp deploy/vocab/index.html deploy/vocab/jigdaw.ttl "$stage/vocab/"
    (
        cd "$stage"
        sha256sum install-nginx-snippets.sh jiggy.conf jig-vocab.conf vocab/index.html vocab/jigdaw.ttl > SHA256SUMS
    )
    release=${stage##*/}
    rsync -a "$stage/" "$host:$release/"
    ssh -t "$host" "sudo bash './$release/install-nginx-snippets.sh' './$release'"
fi

step "Done"
echo "GitHub Pages documentation is built by the Publish documentation workflow on main."
