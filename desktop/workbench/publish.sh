#!/bin/bash
# Keep the large image out of the source history. Each release has a separate shallow feed branch.
set -euo pipefail
cd "$(dirname "$0")/../.."
version=$(plutil -extract CFBundleShortVersionString raw desktop/workbench/Info.plist)
arch=$(uname -m)
[[ $version =~ ^[0-9]+\.[0-9]+\.[0-9]+$ && $arch == arm64 ]]
branch="macos-$arch-$version"
delta="delta-$arch-$version"
name="Whyboard-$version-$arch.dmg"
source=$(git rev-parse HEAD)
[[ $(git ls-remote origin refs/heads/main | cut -f1) == "$source" ]]
[[ -z $(git ls-remote origin "refs/heads/$branch" "refs/heads/$delta" "refs/tags/v$version") ]]
dir=desktop/build/release
[[ $(shasum -a 256 "$dir/$name" | cut -d' ' -f1)"  $name" == "$(cat "$dir/SHA256SUMS")" ]]
stage=$(mktemp -d "$PWD/desktop/build/publish.XXXXXXXX")
trap 'rm -rf "$stage"' EXIT
export GIT_INDEX_FILE="$stage/index"
git read-tree --empty
add() { git update-index --add --cacheinfo "100644,$(git hash-object -w "$1"),$2"; }
add "$dir/$name" "$name"
add "$dir/SHA256SUMS" SHA256SUMS
notes="desktop/releases/$version.md"
if git cat-file -e "HEAD:$notes" 2>/dev/null; then
  git show "HEAD:$notes" > "$stage/notes.md"
  add "$stage/notes.md" NOTES.md
fi
workflow=.github/workflows/macos-release.yml
git show "HEAD:$workflow" > "$stage/workflow.yml"
add "$stage/workflow.yml" "$workflow"
echo "$source" > "$stage/source"
add "$stage/source" SOURCE
commit=$(git commit-tree "$(git write-tree)" -m "Whyboard $version · macOS $arch ($source)")
# Older clients clone the entire image branch. Keep all patch bytes separate.
python3 - "$dir/$delta" "$dir/$name" "$version" <<'PY'
from pathlib import Path
import hashlib,json,re,sys
root,image,version=Path(sys.argv[1]),Path(sys.argv[2]),sys.argv[3]
index=json.loads((root/'index.json').read_bytes())
def verify(path,asset):
    if path.stat().st_size!=asset['bytes'] or hashlib.sha256(path.read_bytes()).hexdigest()!=asset['sha256']:
        raise SystemExit('Mismatched update asset')
if index['format']!=1 or index['version']!=version or index['architecture']!='arm64': raise SystemExit('Invalid update index')
verify(image,index['full'])
for base,patch in index['patches'].items():
    if not re.fullmatch(r'[0-9]+\.[0-9]+\.[0-9]+',base): raise SystemExit('Invalid base version')
    verify(root/f'from-{base}.delta',patch['asset'])
PY
git read-tree --empty
add "$dir/$delta/index.json" index.json
add "$dir/$delta/hashes.txt" hashes.txt
add "$stage/source" SOURCE
for patch in "$dir/$delta"/from-*.delta; do
  if [[ -f $patch ]]; then add "$patch" "${patch##*/}"; fi
done
delta_commit=$(git commit-tree "$(git write-tree)" -m "Whyboard $version · incremental updates ($source)")
git push --atomic origin "$delta_commit:refs/heads/$delta" "$commit:refs/heads/$branch"
