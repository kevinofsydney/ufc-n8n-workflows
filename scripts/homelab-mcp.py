"""Call one tool on the homelab n8n's instance MCP endpoint from the command line.

Reads mcpUrl from .private/homelab.json and the token from .private/homelab-mcp-token (never printed).

Usage:
  python scripts/homelab-mcp.py --list                      # tool names
  python scripts/homelab-mcp.py --schema <tool>             # a tool's input schema
  python scripts/homelab-mcp.py <tool> '<json arguments>'   # call it; prints the JSON result
Example:
  python scripts/homelab-mcp.py search_workflow_executions '{"limit": 10, "status": ["error"]}'
"""
import json, pathlib, re, sys, urllib.request

PRIVATE = pathlib.Path(__file__).resolve().parents[1] / '.private'
URL = json.loads((PRIVATE / 'homelab.json').read_text(encoding='utf-8'))['mcpUrl']
TOKEN = (PRIVATE / 'homelab-mcp-token').read_text(encoding='ascii').strip()


def rpc(method, params):
    body = json.dumps({'jsonrpc': '2.0', 'id': 1, 'method': method, 'params': params}).encode()
    req = urllib.request.Request(URL, data=body, headers={
        'Authorization': 'Bearer ' + TOKEN, 'Content-Type': 'application/json',
        'Accept': 'application/json, text/event-stream'})
    text = urllib.request.urlopen(req, timeout=300).read().decode('utf-8')
    match = re.search(r'^data: (.*)$', text, re.M)
    return json.loads(match.group(1) if match else text)['result']


if __name__ == '__main__':
    sys.stdout.reconfigure(encoding='utf-8')
    if sys.argv[1:2] == ['--list']:
        print('\n'.join(sorted(t['name'] for t in rpc('tools/list', {})['tools'])))
    elif sys.argv[1:2] == ['--schema']:
        tool = next(t for t in rpc('tools/list', {})['tools'] if t['name'] == sys.argv[2])
        print(tool['description'], json.dumps(tool['inputSchema'], indent=1), sep='\n\n')
    else:
        result = rpc('tools/call', {'name': sys.argv[1], 'arguments': json.loads(sys.argv[2]) if len(sys.argv) > 2 else {}})
        print(json.dumps(result.get('structuredContent') or result, indent=1, ensure_ascii=False))
        sys.exit(1 if result.get('isError') else 0)
