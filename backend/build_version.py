"""Release identity stamped at image build, never inferred from machine version."""
import json
import re
from pathlib import Path


def build_version():
    root = Path(__file__).resolve().parent
    for path in (root / 'buildInfo.json', root.parent / 'frontend' / 'src' / 'buildInfo.json'):
        if path.is_file():
            version = json.loads(path.read_text(encoding='utf-8'))['version']
            break
    else:
        version = 'unknown'
    stamp = root / 'build_sha.txt'
    commit = stamp.read_text(encoding='utf-8').strip() if stamp.is_file() else 'unknown'
    if not re.fullmatch(r'[0-9a-f]{40,64}', commit):
        commit = 'unknown'
    return {'version': version, 'commit': commit}
