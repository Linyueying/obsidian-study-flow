"""Build a repeatable, allowlisted manual installation ZIP."""
from argparse import ArgumentParser
from pathlib import Path
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED
from hashlib import sha256
import json

root = Path(__file__).resolve().parents[1]
manifest = json.loads((root / 'manifest.json').read_text(encoding='utf-8'))
version = manifest['version']
assert version == json.loads((root / 'package.json').read_text(encoding='utf-8'))['version']
parser = ArgumentParser(description=__doc__)
parser.add_argument('--out-dir', type=Path, default=Path('downloads'))
target = root / parser.parse_args().out_dir / f'studyflow-{version}.zip'
target.parent.mkdir(parents=True, exist_ok=True)
with ZipFile(target, 'w') as archive:
    for name in ('manifest.json', 'main.js', 'styles.css', 'LICENSE'):
        info = ZipInfo(f'studyflow/{name}')
        info.external_attr = 0o100644 << 16
        archive.writestr(info, (root / name).read_bytes(), compress_type=ZIP_DEFLATED)
with ZipFile(target) as archive:
    assert archive.testzip() is None
# Publish this small file with the matching versioned ZIP. Clients never take a
# URL or an installation path from the network.
latest = {
    'id': manifest['id'],
    'version': version,
    'minAppVersion': manifest['minAppVersion'],
    'isDesktopOnly': manifest.get('isDesktopOnly', False),
    'sha256': sha256(target.read_bytes()).hexdigest(),
}
index = target.with_name('latest.json')
index.write_text(json.dumps(latest, indent=2) + '\n', encoding='utf-8')
print(target)
print(index)
