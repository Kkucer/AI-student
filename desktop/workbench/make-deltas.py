"""Build direct file deltas for the six most recent Whyboard releases."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import plistlib
import re
import shutil
import subprocess
import tempfile
import zlib


BUILD = Path(__file__).resolve().parents[1] / 'build'
RELEASE = BUILD / 'release'
VERSION = r'(?:0|[1-9][0-9]{0,5})(?:\.(?:0|[1-9][0-9]{0,5})){2}'


def number(version):
    if not re.fullmatch(VERSION, version):
        raise ValueError('Invalid version')
    return tuple(map(int, version.split('.')))


def asset(data):
    return {'bytes': len(data), 'sha256': hashlib.sha256(data).hexdigest()}


def inventory(app):
    subprocess.run(['codesign', '--verify', '--strict', '--deep', str(app)], check=True)
    info = plistlib.loads((app / 'Contents/Info.plist').read_bytes())
    version = info['CFBundleShortVersionString']
    number(version)
    if info['WhyboardArchitecture'] != 'arm64' or info['CFBundleIdentifier'] != 'app.whyboard.workbench':
        raise ValueError('Incompatible source')
    files, entries = {}, []
    contents = app / 'Contents'
    for path in [contents, *sorted(contents.rglob('*'))]:
        entry = {'path': str(path.relative_to(app)), 'mode': path.lstat().st_mode & 0o777}
        if path.is_symlink():
            path.resolve(strict=True).relative_to((app / 'Contents').resolve())
            entry['link'] = os.readlink(path)
        elif path.is_file():
            entry['hash'] = hashlib.sha256(path.read_bytes()).hexdigest()
            files[entry['hash']] = path
        elif not path.is_dir():
            raise ValueError('Unexpected file type')
        entries.append(entry)
    return version, files, entries


def bases(version, previous):
    # An inventory contains only content hashes. No old images need to be fetched.
    result = {}
    if previous:
        for app in previous:
            old, files, _ = inventory(app)
            if number(old) >= number(version):
                raise ValueError('Expected an older application')
            result[old] = set(files)
        return result
    refs = subprocess.check_output(['git', 'ls-remote', '--heads', 'origin', 'refs/heads/delta-arm64-*'], text=True)
    versions = re.findall(r'refs/heads/delta-arm64-(' + VERSION + r')$', refs, re.M)
    for old in sorted((v for v in versions if number(v) < number(version)), key=number, reverse=True)[:6]:
        url = f'https://raw.githubusercontent.com/Kkucer/AI-student/delta-arm64-{old}/hashes.txt'
        data = subprocess.check_output(['curl', '-qfsSL', '--proto', '=https', '--max-time', '30',
                                        '--max-filesize', '1048576', url], text=True)
        if not re.fullmatch(r'(?:[a-f0-9]{64}\n)+', data):
            raise ValueError('Invalid base inventory')
        result[old] = set(data.splitlines())
    return result


def encode(entries, files, known, limit):
    # A complete directory description makes deletions implicit. Payload bytes
    # follow the JSON line in entry order, once per missing content hash.
    manifest, payload = [], bytearray()
    for original in entries:
        item = original.copy()
        key = item.get('hash')
        if key and key not in known:
            path = files[key]
            if len(payload) + path.stat().st_size > limit:
                return None
            data = path.read_bytes()
            item['length'] = len(data)
            payload.extend(data)
            known.add(key)
        manifest.append(item)
    header = json.dumps(manifest, separators=(',', ':')).encode() + b'\n'
    if len(header) >= 4*1024*1024 or len(header) + len(payload) > limit:
        return None
    compressor = zlib.compressobj(9, zlib.DEFLATED, -15)
    packed = compressor.compress(header) + compressor.compress(payload) + compressor.flush()
    return packed, len(header) + len(payload)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('previous', nargs='*', type=Path, help='Signed base apps for bootstrapping, otherwise use GitHub inventories')
    args = parser.parse_args()
    version, files, entries = inventory(BUILD / 'Whyboard.app')
    image = RELEASE / f'Whyboard-{version}-arm64.dmg'
    full = asset(image.read_bytes())
    index = {'format': 1, 'architecture': 'arm64', 'version': version, 'full': full, 'patches': {}}
    output = RELEASE / f'delta-arm64-{version}'
    with tempfile.TemporaryDirectory(dir=BUILD) as temp:
        stage = Path(temp) / 'delta'
        stage.mkdir()
        (stage / 'hashes.txt').write_text(''.join(h + '\n' for h in sorted(files)))
        for old, known in bases(version, args.previous).items():
            result = encode(entries, files, known, 96*1024*1024)
            if not result or len(result[0]) >= full['bytes']:
                print(f'{old} → {version}: use full image')
                continue
            data, expanded = result
            (stage / f'from-{old}.delta').write_bytes(data)
            index['patches'][old] = {'asset': asset(data), 'expanded': expanded}
            print(f"{old} → {version}: {len(data)} / {full['bytes']} bytes, saved {1-len(data)/full['bytes']:.1%}")
        (stage / 'index.json').write_text(json.dumps(index, indent=2) + '\n')
        if output.exists():
            shutil.rmtree(output)
        stage.rename(output)


if __name__ == '__main__':
    main()
