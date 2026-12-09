"""Export the UFC workflows and data tables from the cloud instance through its public API.

Reads   .private/cloud-api-key   (never printed)
Writes  .private/workflows/<id>.json         {"workflow": <workflow>}, the input of build-homelab-import.py
        .private/tables.json                 data-table schemas
        .private/table-rows/<table id>.json  every row of each UFC data table

Usage: python scripts/export-cloud.py   (cloudBaseUrl comes from .private/homelab.json)
"""
import json, pathlib, sys, urllib.parse, urllib.request

ROOT = pathlib.Path(__file__).resolve().parents[1]
PRIVATE = ROOT / '.private'
BASE = json.loads((PRIVATE / 'homelab.json').read_text(encoding='utf-8'))['cloudBaseUrl']
KEY = (PRIVATE / 'cloud-api-key').read_text(encoding='ascii').strip()


def get(path, **params):
    url = f'{BASE}/api/v1/{path}' + ('?' + urllib.parse.urlencode(params) if params else '')
    req = urllib.request.Request(url, headers={'X-N8N-API-KEY': KEY, 'Accept': 'application/json'})
    with urllib.request.urlopen(req, timeout=60) as resp:
        return json.loads(resp.read().decode('utf-8'))


def paged(path, limit=250, **params):
    cursor = None
    while True:
        page = get(path, limit=limit, **params, **({'cursor': cursor} if cursor else {}))
        yield from page.get('data', [])
        cursor = page.get('nextCursor')
        if not cursor:
            return


def save(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, ensure_ascii=False, indent=1), encoding='utf-8')


workflows = [w for w in paged('workflows') if w['name'].startswith('UFC | ') and not w.get('isArchived')]
for w in workflows:
    save(PRIVATE / 'workflows' / f"{w['id']}.json", {'workflow': get(f"workflows/{w['id']}")})
print(f'{len(workflows)} UFC workflows exported')

tables = [t for t in paged('data-tables') if t['name'].startswith('ufc_')]
save(PRIVATE / 'tables.json', tables)
for t in tables:
    rows = list(paged(f"data-tables/{t['id']}/rows"))
    save(PRIVATE / 'table-rows' / f"{t['id']}.json", rows)
    print(f"{t['name']}: {len(rows)} rows")
