#!/bin/bash
# Keep the large image out of the source history. Each release has a separate shallow feed branch.
set -euo pipefail
cd "$(dirname "$0")/../.."
version=$(plutil -extract CFBundleShortVersionString raw desktop/workbench/Info.plist)
arch=$(uname -m)
[[ $version =~ ^[0-9]+\.[0-9]+\.[0-9]+$ && $arch == arm64 ]]
branch="macos-$arch-$version"
name="Whyboard-$version-$arch.dmg"
source=$(git rev-parse HEAD)
[[ $(git ls-remote origin refs/heads/main | cut -f1) == "$source" ]]
[[ -z $(git ls-remote origin "refs/heads/$branch" "refs/tags/v$version") ]]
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
git push origin "$commit:refs/heads/$branch"
