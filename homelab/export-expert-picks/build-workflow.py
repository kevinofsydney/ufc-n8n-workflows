"""Assemble the homelab-only workflow `UFC | svc.export_expert_picks` from the Code files beside it.

It writes one file per event to the private GitHub repository ufc-expert-picks, which the Fight
Analyser reads. Every 30 minutes it exports the active event and events from the last 4 days;
on demand, pass {"event_key": "..."} or {"all": true}, and {"dry_run": true} to build without GitHub.

Usage: python homelab/export-expert-picks/build-workflow.py
Writes .private/homelab-extra/ExpPicksExport01.json for `n8n import:workflow`. Credential IDs come
from .private/homelab.json `credentials` (keys `googleSheetsOAuth2Api` and `githubApi`), as in
build-homelab-import.py; until `githubApi` is set, only dry runs work. Data table IDs are the
homelab's own.
"""
import json
import pathlib
import uuid

HERE = pathlib.Path(__file__).resolve().parent
ROOT = HERE.parents[1]
OUT = ROOT / '.private' / 'homelab-extra'
WORKFLOW_ID = 'ExpPicksExport01'
REPO = 'kevinofsydney/ufc-expert-picks'
ALERT_FAILURE = 'SrL8ScYMIBiJ9Gki'
EVENTS, PICK_GRADES, FIGHT_RESULTS = 'rqbNilBCGXGsYMnO', 'Ax0lO8ygcW5jOHTQ', 'vJBKT4v0kzlK2PNs'
SPREADSHEET = "={{ $('Loop Over Events').first().json.spreadsheet_id }}"
EVENT_KEY = "={{ $('Loop Over Events').first().json.event_key }}"


def code(name):
    return (HERE / name).read_text(encoding='utf-8')


def node(name, ntype, version, pos, params, **extra):
    n = {'parameters': params, 'id': str(uuid.uuid5(uuid.NAMESPACE_URL, f'{WORKFLOW_ID}/{name}')),
         'name': name, 'type': f'n8n-nodes-base.{ntype}', 'typeVersion': version, 'position': pos}
    n.update(extra)
    return n


def table(table_id, table_name, conditions=None):
    p = {'operation': 'get', 'dataTableId': {'__rl': True, 'value': table_id, 'mode': 'list', 'cachedResultName': table_name},
         'returnAll': True}
    if conditions:
        p.update({'matchType': 'allConditions', 'filters': {'conditions': conditions}})
    return p


def sheet(tab):
    return {'documentId': {'__rl': True, 'value': SPREADSHEET, 'mode': 'id'},
            'sheetName': {'__rl': True, 'value': tab, 'mode': 'name'}, 'options': {}}


def github(method, cred_id, body=None):
    p = {'method': method, 'url': f"=https://api.github.com/repos/{REPO}/contents/{{{{ $json.path }}}}",
         'authentication': 'predefinedCredentialType', 'nodeCredentialType': 'githubApi',
         'sendHeaders': True, 'headerParameters': {'parameters': [
             {'name': 'Accept', 'value': 'application/vnd.github+json'},
             {'name': 'X-GitHub-Api-Version', 'value': '2022-11-28'}]},
         'options': {}}
    if method == 'GET':
        p['options'] = {'response': {'response': {'fullResponse': True, 'neverError': True}}}
    if body:
        p.update({'sendBody': True, 'specifyBody': 'json', 'jsonBody': body})
    extra = {'credentials': {'githubApi': cred_id}} if cred_id else {}
    return p, extra


def flag(name, expr, pos):
    return node(name, 'if', 2.3, pos, {'conditions': {
        'options': {'caseSensitive': True, 'leftValue': '', 'typeValidation': 'loose', 'version': 3},
        'conditions': [{'id': str(uuid.uuid5(uuid.NAMESPACE_URL, f'{WORKFLOW_ID}/{name}/c')), 'leftValue': expr, 'rightValue': '',
                        'operator': {'type': 'boolean', 'operation': 'true', 'singleValue': True}}],
        'combinator': 'and'}, 'options': {}})


def build():
    cfg_path = ROOT / '.private' / 'homelab.json'
    cfg = json.loads(cfg_path.read_text(encoding='utf-8')) if cfg_path.exists() else {}
    creds = cfg.get('credentials', {})
    cred = creds.get('githubApi')
    sheets_cred = {'googleSheetsOAuth2Api': creds['googleSheetsOAuth2Api']}
    read_opts = {'alwaysOutputData': True, 'executeOnce': True, 'onError': 'continueRegularOutput'}
    # Google Sheets allows about 60 reads a minute; a full backfill reads 4 per event.
    sheet_opts = {**read_opts, 'retryOnFail': True, 'maxTries': 5, 'waitBetweenTries': 5000}
    get_params, get_extra = github('GET', cred)
    put_body = ("={{ JSON.stringify(Object.assign({ message: 'Update ' + $json.event_key + ' (' + $json.picker_entries + ' picker entries)', "
                "content: $json.content_b64, branch: 'main' }, $json.sha ? { sha: $json.sha } : {})) }}")
    put_params, put_extra = github('PUT', cred, put_body)
    nodes = [
        node('Every 30 Minutes', 'scheduleTrigger', 1.3, [0, 0], {'rule': {'interval': [{'field': 'minutes', 'minutesInterval': 30}]}}),
        node('Run On Demand', 'executeWorkflowTrigger', 1.2, [0, 200], {'inputSource': 'passthrough'}),
        node('Get Events', 'dataTable', 1.1, [220, 100], table(EVENTS, 'ufc_events'), executeOnce=True),
        node('Choose Events', 'code', 2, [440, 100], {'jsCode': code('choose-events.js')}),
        node('Loop Over Events', 'splitInBatches', 3, [660, 100], {'options': {}}),
        node('Read Picks', 'googleSheets', 4.7, [880, 200], sheet('Picks'), credentials=sheets_cred, **sheet_opts),
        node('Read Fight Analysis', 'googleSheets', 4.7, [1100, 200], sheet('Fight Analysis'), credentials=sheets_cred, **sheet_opts),
        node('Read Props', 'googleSheets', 4.7, [1320, 200], sheet('Props'), credentials=sheets_cred, **sheet_opts),
        node('Read Fight Card', 'googleSheets', 4.7, [1540, 200], sheet('Fight Card'), credentials=sheets_cred, **sheet_opts),
        node('Get Pick Grades', 'dataTable', 1.1, [1760, 200], table(PICK_GRADES, 'ufc_pick_grades', [
            {'keyName': 'event_key', 'condition': 'eq', 'keyValue': EVENT_KEY}]), **read_opts),
        node('Get Fight Results', 'dataTable', 1.1, [1980, 200], table(FIGHT_RESULTS, 'ufc_fight_results', [
            {'keyName': 'event_key', 'condition': 'eq', 'keyValue': EVENT_KEY}]), **read_opts),
        node('Build Event File', 'code', 2, [2200, 200], {'jsCode': code('build-event-file.js')}),
        flag('Dry Run Or Skipped?', '={{ $json.dry_run || $json.skip === true }}', [2420, 200]),
        node('Get File From GitHub', 'httpRequest', 4.4, [2640, 300], get_params, **get_extra),
        node('Compare With GitHub', 'code', 2, [2860, 300], {'jsCode': code('compare-with-github.js')}),
        flag('Changed?', '={{ $json.changed }}', [3080, 300]),
        node('Commit File', 'httpRequest', 4.4, [3300, 300], put_params, **put_extra),
        node('Export Summary', 'code', 2, [880, -100], {'jsCode': (
            "// One line per run for the execution list. A skipped event fails the run, so the error workflow\n"
            "// records an incident; its existing file on GitHub is left as it was.\n"
            "const items = $input.all().map((i) => i.json);\n"
            "const skipped = items.filter((i) => i.skip);\n"
            "if (skipped.length > 0) throw new Error('Expert picks export skipped ' + "
            "skipped.map((i) => i.event_key + ' (' + i.skip_reason + ')').join('; '));\n"
            "return [{ json: { events: items.length, committed: items.filter((i) => i.commit?.sha || i.content?.sha).length } }];")}),
    ]
    c = lambda *targets: {'main': [[{'node': t, 'type': 'main', 'index': 0} for t in out] for out in targets]}
    connections = {
        'Every 30 Minutes': c(['Get Events']),
        'Run On Demand': c(['Get Events']),
        'Get Events': c(['Choose Events']),
        'Choose Events': c(['Loop Over Events']),
        'Loop Over Events': c(['Export Summary'], ['Read Picks']),
        'Read Picks': c(['Read Fight Analysis']),
        'Read Fight Analysis': c(['Read Props']),
        'Read Props': c(['Read Fight Card']),
        'Read Fight Card': c(['Get Pick Grades']),
        'Get Pick Grades': c(['Get Fight Results']),
        'Get Fight Results': c(['Build Event File']),
        'Build Event File': c(['Dry Run Or Skipped?']),
        'Dry Run Or Skipped?': c(['Loop Over Events'], ['Get File From GitHub']),
        'Get File From GitHub': c(['Compare With GitHub']),
        'Compare With GitHub': c(['Changed?']),
        'Changed?': c(['Commit File'], ['Loop Over Events']),
        'Commit File': c(['Loop Over Events']),
    }
    workflow = {
        'id': WORKFLOW_ID, 'name': 'UFC | svc.export_expert_picks',
        'description': 'Homelab only. Every 30 minutes, writes expert picks and picker summaries per event to the private '
                       'GitHub repository ufc-expert-picks for the Fight Analyser. Commits only when content changes.',
        'nodes': nodes, 'connections': connections,
        'settings': {'executionOrder': 'v1', 'availableInMCP': True, 'errorWorkflow': ALERT_FAILURE, 'timezone': 'Australia/Sydney'},
        'pinData': {}, 'staticData': None, 'tags': [], 'active': False,
        'versionId': str(uuid.uuid4()),
    }
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / f'{WORKFLOW_ID}.json').write_text(json.dumps(workflow, indent=1, ensure_ascii=False), encoding='utf-8')
    print(f'Wrote {OUT / (WORKFLOW_ID + ".json")}' + ('' if cred else ' (no GitHub credential yet: dry runs only)'))


if __name__ == '__main__':
    build()
