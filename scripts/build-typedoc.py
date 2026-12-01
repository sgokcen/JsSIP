#!/usr/bin/env python3
"""Reproducible TypeDoc public partial-match patch; no install-time mutation."""
import base64
import gzip
import hashlib
import io
import json
import sys
from pathlib import Path, PurePosixPath
import tarfile
import urllib.request

ROOT = Path(__file__).resolve().parents[1]
URL = 'https://registry.npmjs.org/typedoc/-/typedoc-0.28.16.tgz'
INTEGRITY = 'x4xW77QC3i5DUFMBp0qjukOTnr/sSg+oEs86nB3LjDslvAmwe/PUGDWbe3GrIqt59oTqoXK5GRK9tAa0sYMiog=='
OLD = 'return mini.set.some((row) => mini.matchOne(childPath, row, /* partial */ true));'
NEW = 'return mini.match(childPath.join("/"), true) !== mini.negate;'


def main():
    if '--check' in sys.argv:
        output = ROOT / 'vendor/typedoc-0.28.16+comunify.mm11.2.tgz'
        lock = json.loads((ROOT / 'package-lock.json').read_text())
        expected = lock['packages']['node_modules/typedoc']['integrity']
        actual = 'sha512-' + base64.b64encode(hashlib.sha512(output.read_bytes()).digest()).decode()
        if actual != expected:
            raise ValueError('TypeDoc artifact integrity mismatch')
        with tarfile.open(output) as archive:
            for member in archive:
                if member.isfile():
                    installed = ROOT / 'node_modules/typedoc' / member.name.removeprefix('package/')
                    if installed.read_bytes() != archive.extractfile(member).read():
                        raise ValueError(f'TypeDoc installed payload mismatch: {member.name}')
        print('TypeDoc installed bytes match locked archive')
        return
    with urllib.request.urlopen(URL, timeout=60) as response:
        data = response.read()
    if base64.b64encode(hashlib.sha512(data).digest()).decode() != INTEGRITY:
        raise ValueError('input integrity')
    files = {}
    with tarfile.open(fileobj=io.BytesIO(data)) as source:
        for member in source:
            p = PurePosixPath(member.name)
            if p.is_absolute() or '..' in p.parts or p.parts[0] != 'package':
                raise ValueError('unsafe archive path')
            if member.isdir():
                continue
            if not member.isfile() or member.name in files:
                raise ValueError('unsupported or duplicate archive member')
            files[member.name] = (source.extractfile(member).read(), member.mode)
    name = 'package/dist/lib/utils/fs.js'
    body, mode = files[name]
    if body.count(OLD.encode()) != 1 or b'sourceMappingURL' in body:
        raise ValueError('patch anchor or source-map drift')
    files[name] = (body.replace(OLD.encode(), NEW.encode()), mode)
    name = 'package/package.json'
    package = json.loads(files[name][0])
    if package['name'] != 'typedoc' or package['version'] != '0.28.16':
        raise ValueError('input identity mismatch')
    package['version'] = '0.28.16+comunify.mm11.2'
    package['dependencies']['minimatch'] = '11.0.10'
    package['comunifyBuild'] = {'upstream': URL, 'integrity': 'sha512-' + INTEGRITY,
        'patch': {'from': OLD, 'to': NEW},
        'builderSha256': hashlib.sha256(Path(__file__).read_bytes()).hexdigest()}
    files[name] = ((json.dumps(package, indent=2) + '\n').encode(), 0o644)
    output = ROOT / 'vendor/typedoc-0.28.16+comunify.mm11.2.tgz'
    with output.open('wb') as raw, gzip.GzipFile(filename='', fileobj=raw, mode='wb', mtime=0) as gz:
        with tarfile.open(fileobj=gz, mode='w') as dest:
            for name, (body, mode) in sorted(files.items()):
                member = tarfile.TarInfo(name)
                member.size, member.mode = len(body), mode
                dest.addfile(member, io.BytesIO(body))
    print(output)


if __name__ == '__main__':
    main()
