#!/usr/bin/env bash
set -euo pipefail
root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
version=$(node -p 'require(process.argv[1]).version' "$root/package.json")
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+([+-][0-9A-Za-z.+-]+)?$ ]]
deb=${1:-"$root/dist/TableFree-$version-linux-amd64.deb"}
test -s "$deb"
dpkg-deb -I "$deb"
test "$(dpkg-deb -f "$deb" Package)" = tablefree
test "$(dpkg-deb -f "$deb" Version)" = "${version//-/\~}"
test "$(dpkg-deb -f "$deb" Architecture)" = amd64
out=$(mktemp -d)
trap 'rm -rf -- "$out"' EXIT
dpkg-deb -x "$deb" "$out"
test -x "$out/opt/TableFree/tablefree"
test -x "$out/opt/TableFree/chrome-sandbox"
test -s "$out/opt/TableFree/resources/app.asar"
test -s "$out/opt/TableFree/resources/apparmor-profile"
test -s "$out/usr/share/applications/tablefree.desktop"
grep -Fq 'Exec=/opt/TableFree/tablefree' "$out/usr/share/applications/tablefree.desktop"
printf 'Paket TableFree AMD64 dan entri desktop valid.\n'
