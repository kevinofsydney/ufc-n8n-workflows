"""Create the UFC data tables on the homelab and load the rows exported by export-cloud.py.

Reads   .private/homelab-mcp-token, .private/tables.json, .private/table-rows/<cloud id>.json
Writes  dataTables {cloud id: homelab id} into .private/homelab.json (used by build-homelab-import.py)

Talks to the homelab's instance MCP endpoint. Safe to rerun: an existing table is reused, and rows
are loaded only into an empty table. Row IDs and createdAt/updatedAt are assigned anew.

Usage: python scripts/load-homelab-tables.py   (mcpUrl and projectId come from .private/homelab.json)
"""
import json, pathlib, re, sys, urllib.request

ROOT = pathlib.Path(__file__).resolve().parents[1]
PRIVATE = ROOT / '.private'
SITE = json.loads((PRIVATE / 'homelab.json').read_text(encoding='utf-8'))
URL = SITE['mcpUrl']
PROJECT = SITE['projectId']
TOKEN = (PRIVATE / 'homelab-mcp-token').read_text(encoding='ascii').strip()
SYSTEM_COLUMNS = {'id', 'createdAt', 'updatedAt'}


def tool(name, arguments):
    body = json.dumps({'jsonrpc': '2.0', 'id': 1, 'method': 'tools/call',
                       'params': {'name': name, 'arguments': arguments}}).encode()
    req = urllib.request.Request(URL, data=body, headers={
        'Authorization': 'Bearer ' + TOKEN, 'Content-Type': 'application/json',
        'Accept': 'application/json, text/event-stream'})
    text = urllib.request.urlopen(req, timeout=300).read().decode('utf-8')
    match = re.search(r'^data: (.*)$', text, re.M)
    result = json.loads(match.group(1) if match else text)['result']
    if result.get('isError'):
        raise RuntimeError(f'{name}: {result["content"][0]["text"][:500]}')
    return result.get('structuredContent') or json.loads(result['content'][0]['text'])


cfg_path = PRIVATE / 'homelab.json'
cfg = json.loads(cfg_path.read_text(encoding='utf-8')) if cfg_path.exists() else {}
mapping = cfg.setdefault('dataTables', {})
existing = {t['name']: t for t in tool('search_data_tables', {'projectId': PROJECT, 'limit': 100})['data']}

for table in json.loads((PRIVATE / 'tables.json').read_text(encoding='utf-8')):
    columns = [{'name': c['name'], 'type': c['type']}
               for c in sorted(table['columns'], key=lambda c: c['index']) if c['name'] not in SYSTEM_COLUMNS]
    if table['name'] in existing:
        new_id = existing[table['name']]['id']
        present = tool('get_data_table_rows', {'dataTableId': new_id, 'projectId': PROJECT, 'limit': 1})
        if present.get('count', len(present.get('rows', []))):
            mapping[table['id']] = new_id
            print(f"{table['name']}: exists with rows, left alone ({new_id})")
            continue
    else:
        new_id = tool('create_data_table', {'projectId': PROJECT, 'name': table['name'], 'columns': columns})['id']
    mapping[table['id']] = new_id
    rows = [{k: v for k, v in r.items() if k not in SYSTEM_COLUMNS}
            for r in json.loads((PRIVATE / 'table-rows' / f"{table['id']}.json").read_text(encoding='utf-8'))]
    for start in range(0, len(rows), 500):
        tool('add_data_table_rows', {'dataTableId': new_id, 'projectId': PROJECT, 'rows': rows[start:start + 500]})
    print(f"{table['name']}: {len(rows)} rows loaded ({new_id})")
    cfg_path.write_text(json.dumps(cfg, indent=1), encoding='utf-8')

cfg_path.write_text(json.dumps(cfg, indent=1), encoding='utf-8')
