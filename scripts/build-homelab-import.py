"""Build import-ready homelab workflows from the private cloud exports.

Reads   .private/workflows/<id>.json   full cloud exports (never the sanitized snapshots)
        .private/homelab.json          site values: relay webhook path, new credential and data-table IDs
Writes  .private/homelab-import/<id>.json, one workflow per file, for
        `n8n import:workflow --separate --input=<dir>`

Workflow IDs are kept, so Execute Workflow targets and errorWorkflow stay valid.
Every workflow is written unpublished. See docs/migration-to-homelab.md.

Usage: python scripts/build-homelab-import.py [--strict]
  --strict  fail when a credential or data table has no homelab ID yet (use for the real import)
"""
import json, pathlib, re, sys, uuid

ROOT = pathlib.Path(__file__).resolve().parents[1]
PRIVATE = ROOT / '.private'
OUT = PRIVATE / 'homelab-import'

ROUTER = 'MabSJBF0Vt6sMICp'
EXTRACT = 'y20ZZYzBVS6y8kC0'
CONSENSUS = 'VkgPostfkMxFPWj6'
HEALTH_SWEEP = 'oC1PuXuYb1pdeO0J'
ANALYSE = 'BvLnPFMwQ2vhPkgv'
CARD_CHECK = 'ID44VEOFRj2lKTuv'

LOCAL_MCP = 'http://localhost:5678/mcp-server/http'
CLOUD_MCP = re.compile(r'https://[A-Za-z0-9.-]+\.app\.n8n\.cloud/mcp-server/http')
QUOTA_NODES = {'Read Execution Usage', 'Prepare Usage Query', 'List Recent Executions',
               'Count Executions', 'Save Execution Usage', 'Quota Alert?', 'Send Quota Alert'}
# Signs that a file is a sanitized snapshot rather than a real export.
SANITIZED = re.compile(r'YOUR_[A-Z_]+|N8N_INSTANCE\.example|OWNER_EMAIL_REDACTED|"name": "\w+ credential"')
# Existing nodes with several credentials of one type: the role each one plays.
HEADER_AUTH_ROLE_BY_NAME = {'TLC | Exa': 'exa'}


def credential_key(cred_type, ref):
    if cred_type == 'httpHeaderAuth':
        return 'httpHeaderAuth:' + HEADER_AUTH_ROLE_BY_NAME.get(ref.get('name'), ref.get('name'))
    return cred_type


def replace_router_trigger(w, cfg):
    """Telegram Trigger -> relay Webhook + unwrap step that keeps the old node name."""
    trigger = next(n for n in w['nodes'] if n['type'] == 'n8n-nodes-base.telegramTrigger')
    x, y = trigger['position']
    webhook = {
        'id': str(uuid.uuid5(uuid.NAMESPACE_URL, 'ufc-relay-webhook')),
        'name': 'Relay Webhook',
        'type': 'n8n-nodes-base.webhook',
        'typeVersion': 2.1,
        'position': [x - 224, y],
        'webhookId': str(uuid.uuid5(uuid.NAMESPACE_URL, 'ufc-relay-webhook-id')),
        'parameters': {
            'httpMethod': 'POST',
            'path': cfg.get('relayWebhookPath') or 'RELAY_WEBHOOK_PATH',
            'authentication': 'headerAuth',
            'responseMode': 'onReceived',
            'options': {},
        },
        'credentials': {'httpHeaderAuth': {'role': 'relay'}},
    }
    # Same name as the old trigger, so connections and any $('Telegram Message') keep working.
    unwrap = {
        'id': trigger['id'],
        'name': trigger['name'],
        'type': 'n8n-nodes-base.code',
        'typeVersion': 2,
        'position': [x, y],
        'parameters': {
            'mode': 'runOnceForAllItems',
            'language': 'javaScript',
            'jsCode': '// The relay posts the raw Telegram update; downstream nodes read message and callback_query.\n'
                      'return $input.all().map((item) => ({ json: item.json.body ?? {} }));\n',
        },
    }
    w['nodes'] = [n for n in w['nodes'] if n is not trigger] + [webhook, unwrap]
    w['connections'][webhook['name']] = {'main': [[{'node': unwrap['name'], 'type': 'main', 'index': 0}]]}
    # /status went silent when the active event had no fight-card row yet (found 9 December):
    # the lookup returned nothing, so the status message never ran. The message code copes with no rows.
    next(n for n in w['nodes'] if n['name'] == 'Get UFC Fight Card Status')['alwaysOutputData'] = True


def replace_supadata(w):
    """Community Supadata node -> HTTP Request to the same API, same name and error handling."""
    node = next(n for n in w['nodes'] if n['type'] == 'n8n-nodes-supadata.supadata')
    p = node['parameters']
    node.update({
        'type': 'n8n-nodes-base.httpRequest',
        'typeVersion': 4.3,
        'parameters': {
            'method': 'GET',
            'url': 'https://api.supadata.ai/v1/transcript',
            'authentication': 'genericCredentialType',
            'genericAuthType': 'httpHeaderAuth',
            'sendQuery': True,
            'queryParameters': {'parameters': [
                {'name': 'url', 'value': p['videoUrl']},
                {'name': 'lang', 'value': p.get('lang', 'en')},
                {'name': 'text', 'value': str(p.get('text', True)).lower()},
                {'name': 'mode', 'value': p.get('mode', 'native')},
            ]},
            # One request at a time, like the community node: sent together, Supadata
            # answered 429 for 8 of 9 videos on the first homelab capture (9 December).
            'options': {'timeout': 120000, 'batching': {'batch': {'batchSize': 1, 'batchInterval': 1500}}},
        },
        'credentials': {'httpHeaderAuth': {'role': 'supadata'}},
        'retryOnFail': True, 'maxTries': 3, 'waitBetweenTries': 5000,
    })


def fix_consensus_retry(w):
    """Live puts the retry settings inside parameters, where n8n ignores them."""
    node = next(n for n in w['nodes'] if n['name'] == 'Send Consensus')
    for key in ('retryOnFail', 'maxTries', 'waitBetweenTries'):
        if key in node['parameters']:
            node[key] = node['parameters'].pop(key)


EXCLUDED_OLD = """  const hasExcludedTerm = excludedTerms.some((term) =>
    lowerTitle.includes(term)
  );"""
EXCLUDED_NEW = """  // Whole words only: 'live' as a substring dropped every title naming Oliveira (found 9 December).
  const wordTitle = ufcText(title);
  const hasExcludedTerm = excludedTerms.some((term) => ufcHas(wordTitle, ufcText(term)));"""


def fix_capture_exclusions(w):
    """Match the capture filter's excluded terms as whole words, not substrings."""
    node = next(n for n in w['nodes'] if n['name'] == 'Normalise and Filter Videos')
    code = node['parameters']['jsCode']
    if EXCLUDED_NEW not in code:
        if code.count(EXCLUDED_OLD) != 1:
            sys.exit('Capture filter changed upstream; review fix_capture_exclusions.')
        node['parameters']['jsCode'] = code.replace(EXCLUDED_OLD, EXCLUDED_NEW).replace(
            "  'live',\n", "  'live',\n  'livestream',\n", 1)


def swap(text, old, new):
    """Replace exactly one occurrence, or stop: upstream code changed and the patch needs review."""
    if new in text and (old not in text or old in new):
        return text
    if text.count(old) != 1:
        sys.exit('Homelab patch no longer matches upstream code: ' + old[:60])
    return text.replace(old, new)


def node(w, name):
    return next(n for n in w['nodes'] if n['name'] == name)


# Homelab cadence (owner decisions, 9 December 2026). Executions are free here, so the jobs the cloud
# quota had slowed down run more often. None of these add model calls except the diagnosis wait.
def faster_health_sweep(w):
    """Sweep every 15 min; card check and grading every sweep; credits twice a day; diagnosis after 30 min."""
    text = json.dumps(w, ensure_ascii=False).replace('Every Hour', 'Every 15 Minutes')
    w.clear(); w.update(json.loads(text))
    node(w, 'Every 15 Minutes')['parameters']['rule'] = {'interval': [{'field': 'minutes', 'minutesInterval': 15}]}
    node(w, 'Card Check and Grading Due')['parameters']['jsCode'] = (
        '// Homelab: every sweep (15 min). The card check decides its own pace (every sweep in the 72 hours\n'
        '// before the event, hourly otherwise). Grading stays silent until every bout is final on ESPN.\n'
        '// An empty item makes 7. Grade Picks behave as a scheduled run, not a /grade request.\n'
        'return [{ json: {} }];')
    credit = node(w, 'Credit Check Due')['parameters']
    credit['jsCode'] = swap(credit['jsCode'], 'const hour = $now.setZone(\'Australia/Sydney\').hour;',
                            "const hour = $now.setZone('Australia/Sydney').hour;\n"
                            "if ($now.minute >= 15) return []; // the sweep runs every 15 minutes; check once")
    diag = node(w, 'Diagnose Unhandled Incidents')['parameters']['workflowInputs']['value']
    if diag.get('older_than_minutes') in (210, 30):
        diag['older_than_minutes'] = 30
    else:
        sys.exit('Diagnosis wait changed upstream; review faster_health_sweep.')


def card_check_any_time(w):
    """Check the card hourly at any time, and every sweep in the 72 hours before the event."""
    p = node(w, 'Fight Week Only')['parameters']
    p['jsCode'] = swap(p['jsCode'],
        'if(!Number.isFinite(start)||start<=now||start-now>72*3600e3)return [];',
        'if(!Number.isFinite(start)||start<=now)return [];\n'
        '// Homelab: card changes can come any time. Outside the 72 hours before the event, check once an hour\n'
        '// (the sweep runs every 15 minutes); inside them, every sweep.\n'
        'if(start-now>72*3600e3&&new Date().getUTCMinutes()>=15)return [];')


def every_two_hours(w, minute):
    trig = next(n for n in w['nodes'] if n['type'] == 'n8n-nodes-base.scheduleTrigger')
    trig['parameters']['rule'] = {'interval': [{'field': 'hours', 'hoursInterval': 2, 'triggerAtMinute': minute}]}


DIGEST_RETURN = """return [
  {
    json: {
      chat_id: chatId,"""


def consensus_resend_on_flip(w):
    """Check every 2 hours; send the digest once per event, then again only when a bout's leader changes."""
    every_two_hours(w, 50)
    p = node(w, 'Build Weighted Consensus')['parameters']
    code = p['jsCode']
    code = swap(code, DIGEST_RETURN, """// Homelab: the digest is checked every 2 hours. Send it once per event, then again only when the
// favoured fighter changes in any bout. The last sent state is kept in this workflow's static data.
let digestUpdate = false;
if (isDigest) {
  const signature = fights.map((f) => `${f.winner}>${f.loser}`).sort().join('|');
  const store = $getWorkflowStaticData('global');
  store.digests = store.digests || {};
  const last = store.digests[eventKey];
  if (last && last.signature === signature) return [];
  digestUpdate = Boolean(last);
  store.digests[eventKey] = { signature, sent_at: new Date().toISOString() };
}

return [
  {
    json: {
      digest_update: digestUpdate,
      chat_id: chatId,""")
    p['jsCode'] = code
    fmt = node(w, 'Format Consensus')['parameters']
    fmt['jsCode'] = swap(fmt['jsCode'], "? '<b>Pre-event digest — weighted consensus</b>'",
                         "? (base.digest_update ? '<b>Updated pre-event digest — a consensus pick changed</b>' : '<b>Pre-event digest — weighted consensus</b>')")


QUIET_JS = (ROOT / 'homelab' / 'capture-quiet' / 'quiet.js').read_text(encoding='utf-8')
QUIET_GATE = 'Send This Summary?'
SUMMARY_FINISH = """const plan=homelabQuietFinish(quiet,{results,captured:captured.length,gaveUp:gaveUp.length,failed:scan.failed_count,unverified,shortsExcluded,scan,eventName});
if(plan.rollupOnly){lines.length=0;lines.push(...plan.rollupLines,'');}else if(plan.rollupLines.length)lines.push(...plan.rollupLines,'');
"""
IDLE_FINISH = """const plan=homelabQuietFinish(quiet,{results:[],captured:0,gaveUp:0,failed:scan.failed_count,unverified,shortsExcluded:source.shorts_excluded_count,scan,eventName:source.event_name});
if(plan.rollupOnly){lines.length=0;lines.push(...plan.rollupLines);}else if(plan.rollupLines.length)lines.push('',...plan.rollupLines);
"""


def quiet_capture_notifications(w):
    """Scheduled capture runs message only on change; the 18:00 run adds a silent daily roll-up."""
    s = node(w, 'Build Telegram Summary')['parameters']
    code = s['jsCode']
    if QUIET_JS not in code:
        code = QUIET_JS + '\n' + code
    code = swap(code, 'if(shortsExcluded)lines.push(', 'if(shortsExcluded&&!quiet.scheduled)lines.push(')
    code = swap(code, "if (spreadsheetUrl) {\n  lines.push(\n    `<a href=",
                SUMMARY_FINISH + "if (spreadsheetUrl) {\n  lines.push(\n    `<a href=")
    code = swap(code, "      telegram_message: lines.join('\\n'),\n      event_name: eventName,",
                "      telegram_message: lines.join('\\n'),\n      notify: plan.notify,\n      silent: plan.silent,\n      event_name: eventName,")
    s['jsCode'] = code
    i = node(w, 'Build Capture Idle Summary')['parameters']
    code = i['jsCode']
    if QUIET_JS not in code:
        code = QUIET_JS + '\n' + code
    code = swap(code, 'if(source.shorts_excluded_count)lines.push(', 'if(source.shorts_excluded_count&&!quiet.scheduled)lines.push(')
    code = swap(code, "if(source.spreadsheet_url)lines.push('','<a href=",
                IDLE_FINISH + "if(source.spreadsheet_url)lines.push('','<a href=")
    code = swap(code, "return [{json:{telegram_message:lines.join('\\n'),event_name:",
                "return [{json:{telegram_message:lines.join('\\n'),notify:plan.notify,silent:plan.silent,event_name:")
    i['jsCode'] = code
    send = node(w, 'Send Telegram Summary')
    send['parameters']['additionalFields']['disable_notification'] = '={{ $json.silent === true }}'
    if not any(n['name'] == QUIET_GATE for n in w['nodes']):
        x, y = send['position']
        w['nodes'].append({
            'id': str(uuid.uuid5(uuid.NAMESPACE_URL, 'ufc-capture-quiet-gate')),
            'name': QUIET_GATE, 'type': 'n8n-nodes-base.if', 'typeVersion': 2.3, 'position': [x, y - 192],
            'parameters': {'conditions': {
                'options': {'caseSensitive': True, 'leftValue': '', 'typeValidation': 'strict', 'version': 3},
                'conditions': [{'leftValue': '={{ $json.notify !== false }}', 'rightValue': True,
                                'operator': {'type': 'boolean', 'operation': 'true', 'singleValue': True}}],
                'combinator': 'and'}, 'options': {}},
        })
    for src in ('Build Telegram Summary', 'Build Capture Idle Summary'):
        for out in w['connections'][src]['main']:
            for edge in out:
                if edge['node'] == send['name']:
                    edge['node'] = QUIET_GATE
    w['connections'][QUIET_GATE] = {'main': [[{'node': send['name'], 'type': 'main', 'index': 0}]]}


def drop_quota_branch(w):
    """The homelab has no execution quota, so the count would alert against a limit that does not apply."""
    w['nodes'] = [n for n in w['nodes'] if n['name'] not in QUOTA_NODES]
    for src in list(w['connections']):
        if src in QUOTA_NODES:
            del w['connections'][src]
            continue
        for kind, outputs in w['connections'][src].items():
            w['connections'][src][kind] = [[e for e in out or [] if e['node'] not in QUOTA_NODES] for out in outputs]


def rebind(w, cfg, missing):
    creds = cfg.get('credentials', {})
    tables = cfg.get('dataTables', {})
    for node in w['nodes']:
        for cred_type, ref in node.get('credentials', {}).items():
            key = 'httpHeaderAuth:' + ref['role'] if 'role' in ref else credential_key(cred_type, ref)
            target = creds.get(key)
            if target:
                node['credentials'][cred_type] = {'id': target['id'], 'name': target['name']}
            else:
                missing.add('credential ' + key)
                node['credentials'][cred_type] = {k: v for k, v in ref.items() if k != 'role'}
    text = json.dumps(w, ensure_ascii=False)
    text = CLOUD_MCP.sub(LOCAL_MCP, text)
    for old in set(re.findall(r'"dataTableId": \{[^}]*"value": "([A-Za-z0-9]{16})"', text)):
        if old in tables:
            text = text.replace(old, tables[old])
        else:
            missing.add('data table ' + old)
    return json.loads(text)


def build():
    strict = '--strict' in sys.argv
    cfg_path = PRIVATE / 'homelab.json'
    cfg = json.loads(cfg_path.read_text(encoding='utf-8')) if cfg_path.exists() else {}
    exports = sorted((PRIVATE / 'workflows').glob('*.json'))
    sanitized = [p.stem for p in exports if SANITIZED.search(p.read_text(encoding='utf-8'))]
    if sanitized:
        sys.exit('Sanitized snapshots in .private/workflows, re-export them from the cloud first: ' + ', '.join(sanitized))
    OUT.mkdir(exist_ok=True)
    missing = set()
    for path in exports:
        w = json.loads(path.read_text(encoding='utf-8'))['workflow']
        if w['id'] == ROUTER:
            replace_router_trigger(w, cfg)
        if w['id'] == EXTRACT:
            replace_supadata(w)
            fix_capture_exclusions(w)
            every_two_hours(w, 0)
            quiet_capture_notifications(w)
        if w['id'] == ANALYSE:
            every_two_hours(w, 30)
        if w['id'] == CARD_CHECK:
            card_check_any_time(w)
        if w['id'] == CONSENSUS:
            fix_consensus_retry(w)
            consensus_resend_on_flip(w)
        if w['id'] == HEALTH_SWEEP:
            drop_quota_branch(w)
            faster_health_sweep(w)
        w = rebind(w, cfg, missing)
        out = {
            'id': w['id'], 'name': w['name'], 'description': w.get('description'),
            'nodes': w['nodes'], 'connections': w['connections'], 'settings': w.get('settings', {}),
            'pinData': {}, 'staticData': None, 'tags': [], 'active': False,
            'versionId': str(uuid.uuid4()),
        }
        (OUT / f"{w['id']}.json").write_text(json.dumps(out, ensure_ascii=False, indent=1), encoding='utf-8')
    if not cfg.get('relayWebhookPath'):
        missing.add('relayWebhookPath')
    print(f'Wrote {len(exports)} workflows to {OUT}')
    for item in sorted(missing):
        print('  not yet mapped:', item)
    if strict and missing:
        sys.exit('Strict mode: map every item above in .private/homelab.json before importing.')


if __name__ == '__main__':
    build()
