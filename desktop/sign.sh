#!/bin/bash
# Local builds only. The certificate identifies successive builds, without
# adding a trusted root or granting the app any privacy permissions.
set -euo pipefail
set +x
umask 077
dir="$HOME/Library/Application Support/Whyboard Signing"
chain="$dir/local.keychain-db"
service=app.whyboard.local-signing
identity='Whyboard Local Code Signing'
case "$chain" in *\"*|*\\*|*$'\n'*|*$'\r'*) exit 1;; esac

# Keep the random keychain password off the command line and out of the build.
keychain() { printf '%s\n' "$1" | /usr/bin/security -i >/dev/null; }
if [[ $1 == --setup ]]; then
  if [[ -e "$dir" ]] || /usr/bin/security find-generic-password -s "$service" -a build >/dev/null 2>&1; then
    echo '已有本机签名配置，不会覆盖。' >&2; exit 1
  fi
  mkdir -m 700 "$dir"
  temp=$(mktemp -d "$dir/issue.XXXXXXXX")
  trap 'rm -rf "$temp"' EXIT
  printf '[req]\ndistinguished_name=dn\n[dn]\n' > "$temp/req.cnf"
  /usr/bin/openssl req -new -x509 -newkey rsa:3072 -sha256 -days 3650 -nodes \
    -config "$temp/req.cnf" -subj "/CN=$identity" -addext basicConstraints=critical,CA:FALSE \
    -addext keyUsage=critical,digitalSignature -addext extendedKeyUsage=critical,codeSigning \
    -keyout "$temp/key.pem" -out "$temp/cert.pem"
  pass=$(/usr/bin/openssl rand -hex 32)
  keychain "create-keychain -p $pass \"$chain\""
  trap 'rm -rf "$temp"; /usr/bin/security lock-keychain "$chain"' EXIT
  keychain "add-generic-password -s $service -a build -l \"$identity\" -w $pass"
  /usr/bin/security import "$temp/cert.pem" -k "$chain"
  /usr/bin/security import "$temp/key.pem" -k "$chain" -x -T /usr/bin/codesign
  keychain "set-key-partition-list -S apple-tool:,apple: -s -k $pass \"$chain\""
  exit 0
fi

if [[ ! -e "$dir" ]] && ! /usr/bin/security find-generic-password -s "$service" -a build >/dev/null 2>&1; then
  # Unconfigured machines can still build the test apps.
  exec /usr/bin/codesign --force --sign - "$1"
fi
[[ -f "$chain" ]] || { echo '找不到原来的 Whyboard 签名钥匙串，已停止打包。' >&2; exit 1; }
pass=$(/usr/bin/security find-generic-password -s "$service" -a build -w)
[[ $pass =~ ^[0-9a-f]{64}$ ]] || exit 1
keychain "unlock-keychain -p $pass \"$chain\""
trap '/usr/bin/security lock-keychain "$chain"' EXIT
unset pass
/usr/bin/codesign --force --keychain "$chain" --sign "$identity" --timestamp=none "$1"
/usr/bin/codesign --verify --strict "$1"
