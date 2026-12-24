"""Build a repeatable, allowlisted manual installation ZIP."""
from pathlib import Path
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED
import json

root = Path(__file__).resolve().parents[1]
manifest = json.loads((root / 'manifest.json').read_text(encoding='utf-8'))
version = manifest['version']
assert version == json.loads((root / 'package.json').read_text(encoding='utf-8'))['version']
target = root / 'downloads' / f'studyflow-{version}.zip'
target.parent.mkdir(exist_ok=True)
with ZipFile(target, 'w') as archive:
    for name in ('manifest.json', 'main.js', 'styles.css', 'LICENSE'):
        info = ZipInfo(f'studyflow/{name}')
        info.external_attr = 0o100644 << 16
        archive.writestr(info, (root / name).read_bytes(), compress_type=ZIP_DEFLATED)
with ZipFile(target) as archive:
    assert archive.testzip() is None
print(target.name)
