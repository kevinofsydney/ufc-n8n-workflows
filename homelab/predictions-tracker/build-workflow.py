"""Assemble the homelab-only workflow `UFC | svc.analyse_predictions_tracker` from the Code files beside it.

The UFC Predictions Tracker channel is not a capper: it reports what the other YouTube prediction
channels pick. Every 2 hours (at :45, after capture at :00 and analysis at :30) this reads the active
event's newest tracker video with its own prompt and, for every bout, records which fighter is
favoured by all channels, by the best predictors, by the best favourite and underdog predictors, and
how the best method-of-victory predictors see it. It writes the `Predictions Tracker` tab of the
event spreadsheet (one row per bout, keyed by event and bout) and sends one Telegram summary.
Workflow 3 skips tracker videos; consensus, grading, the leaderboard and the expert-picks export
ignore the tracker's older capper-style rows (see scripts/build-homelab-import.py).

On demand: {"video_id": "..."} re-reads that video.

Usage: python homelab/predictions-tracker/build-workflow.py
Writes .private/homelab-extra/TrackerAnalyse01.json for `n8n import:workflow`. Credential IDs and the
Telegram chat come from .private/homelab.json (`credentials`, `telegramChatId`). Data table IDs are
the homelab's own.
"""
import json
import pathlib
import uuid

HERE = pathlib.Path(__file__).resolve().parent
ROOT = HERE.parents[1]
OUT = ROOT / '.private' / 'homelab-extra'
WORKFLOW_ID = 'TrackerAnalyse01'
ALERT_FAILURE = 'SrL8ScYMIBiJ9Gki'
EVENTS, VIDEOS = 'rqbNilBCGXGsYMnO', 'FJhiFmdV90KvcY3e'
TAB = 'Predictions Tracker'
SPREADSHEET = "={{ $('Get Active Event').first().json.spreadsheet_id }}"
VIDEO_ID = "={{ $('Select Tracker Video').first().json.video_id }}"


def code(name):
    return (HERE / name).read_text(encoding='utf-8')


def node(name, ntype, version, pos, params, **extra):
    n = {'parameters': params, 'id': str(uuid.uuid5(uuid.NAMESPACE_URL, f'{WORKFLOW_ID}/{name}')),
         'name': name, 'type': ntype if '.' in ntype else f'n8n-nodes-base.{ntype}', 'typeVersion': version,
         'position': pos}
    n.update(extra)
    return n


def table_ref(table_id, table_name):
    return {'__rl': True, 'value': table_id, 'mode': 'list', 'cachedResultName': table_name}


def update_video(values):
    return {'operation': 'update', 'dataTableId': table_ref(VIDEOS, 'ufc_videos'), 'matchType': 'allConditions',
            'filters': {'conditions': [{'keyName': 'video_id', 'keyValue': VIDEO_ID}]},
            'columns': {'mappingMode': 'defineBelow', 'value': values, 'matchingColumns': [], 'schema': [
                {'id': k, 'displayName': k, 'required': False, 'defaultMatch': False, 'display': True,
                 'type': 'number' if k.endswith('_count') else 'string', 'readOnly': False, 'removed': False}
                for k in values]}}


def sheet(tab, **params):
    p = {'documentId': {'__rl': True, 'value': SPREADSHEET, 'mode': 'id'},
         'sheetName': {'__rl': True, 'value': tab, 'mode': 'name'}}
    p.update(params)
    p.setdefault('options', {})
    return p


def write_rows(operation):
    columns = {'mappingMode': 'autoMapInputData', 'value': {}}
    if operation == 'appendOrUpdate':
        columns['matchingColumns'] = ['tracker_row_id']
    return sheet(TAB, operation=operation, columns=columns)


def flag(name, expr, pos):
    return node(name, 'if', 2.3, pos, {'conditions': {
        'options': {'caseSensitive': True, 'leftValue': '', 'typeValidation': 'loose', 'version': 3},
        'conditions': [{'id': str(uuid.uuid5(uuid.NAMESPACE_URL, f'{WORKFLOW_ID}/{name}/c')), 'leftValue': expr,
                        'rightValue': '', 'operator': {'type': 'boolean', 'operation': 'true', 'singleValue': True}}],
        'combinator': 'and'}, 'options': {}})


def build():
    cfg = json.loads((ROOT / '.private' / 'homelab.json').read_text(encoding='utf-8'))
    creds = cfg['credentials']
    sheets = {'googleSheetsOAuth2Api': creds['googleSheetsOAuth2Api']}
    chat_id = cfg['telegramChatId']
    retry = {'retryOnFail': True, 'maxTries': 3, 'waitBetweenTries': 5000}
    nodes = [
        node('Every 2 Hours', 'scheduleTrigger', 1.3, [0, 0],
             {'rule': {'interval': [{'field': 'hours', 'hoursInterval': 2, 'triggerAtMinute': 45}]}}),
        node('Run On Demand', 'executeWorkflowTrigger', 1.2, [0, 200], {'inputSource': 'passthrough'}),
        node('Get Active Event', 'dataTable', 1.1, [220, 100], {
            'operation': 'get', 'dataTableId': table_ref(EVENTS, 'ufc_events'), 'matchType': 'allConditions',
            'filters': {'conditions': [{'keyName': 'active', 'condition': 'isTrue'}]}}, executeOnce=True),
        node('Get Event Videos', 'dataTable', 1.1, [440, 100], {
            'operation': 'get', 'dataTableId': table_ref(VIDEOS, 'ufc_videos'), 'matchType': 'allConditions',
            'filters': {'conditions': [
                {'keyName': 'event_key', 'keyValue': "={{ $('Get Active Event').first().json.event_key }}"},
                {'keyName': 'transcript_appended', 'condition': 'isTrue'}]},
            'returnAll': True}, alwaysOutputData=True, executeOnce=True),
        node('Select Tracker Video', 'code', 2, [660, 100], {'jsCode': code('select-video.js')}),
        node('Mark Tracker Processing', 'dataTable', 1.1, [880, 100], update_video({
            'analysis_status': 'PROCESSING',
            'analysis_prompt_version': "={{ $('Select Tracker Video').first().json.prompt_version }}",
            'analysis_attempt_count': "={{ $('Select Tracker Video').first().json.next_attempt_count }}",
            'last_attempt_at': '={{ $now.toISO() }}',
            'analysis_execution_id': '={{ String($execution.id) }}'}), executeOnce=True),
        node('Read Transcript Rows', 'googleSheets', 4.7, [1100, 100], sheet('Transcripts'),
             credentials=sheets, executeOnce=True, **retry),
        node('Read Fight Card', 'googleSheets', 4.7, [1320, 100], sheet('Fight Card'),
             credentials=sheets, executeOnce=True, **retry),
        node('Build Tracker Request', 'code', 2, [1540, 100], {'jsCode': code('build-request.js')}),
        node('Call OpenRouter', 'httpRequest', 4.4, [1760, 100], {
            'method': 'POST', 'url': 'https://openrouter.ai/api/v1/chat/completions',
            'authentication': 'predefinedCredentialType', 'nodeCredentialType': 'openRouterApi',
            'sendHeaders': True, 'headerParameters': {'parameters': [{'name': 'Content-Type', 'value': 'application/json'}]},
            'sendBody': True, 'specifyBody': 'json', 'jsonBody': '={{ $json.openrouter_payload }}',
            'options': {'response': {'response': {'responseFormat': 'json'}}, 'timeout': 240000}},
            credentials={'openRouterApi': creds['openRouterApi']}, retryOnFail=True, maxTries=2, waitBetweenTries=10000),
        node('Parse Tracker Extraction', 'code', 2, [1980, 100], {'jsCode': code('parse-extraction.js')}),
        # A new tab is empty, so it takes a plain append (which writes the header row); an existing tab
        # is updated in place by tracker_row_id. Creating a tab that exists fails harmlessly.
        node('Create Tracker Tab', 'googleSheets', 4.7, [2200, 100], {
            'resource': 'sheet', 'operation': 'create', 'title': TAB,
            'documentId': {'__rl': True, 'value': SPREADSHEET, 'mode': 'id'}, 'options': {}},
            credentials=sheets, executeOnce=True, onError='continueRegularOutput', alwaysOutputData=True),
        node('Tracker Rows', 'code', 2, [2420, 100], {'jsCode': (
            "// One item per bout for the sheet write.\n"
            "return $('Parse Tracker Extraction').first().json.rows.map((row) => ({ json: row }));")}),
        flag('New Tab?', "={{ !$('Create Tracker Tab').first().json.error }}", [2640, 100]),
        node('Append Rows', 'googleSheets', 4.7, [2860, 0], write_rows('append'), credentials=sheets, **retry),
        node('Update Rows', 'googleSheets', 4.7, [2860, 200], write_rows('appendOrUpdate'), credentials=sheets, **retry),
        node('Record Tracker Complete', 'dataTable', 1.1, [3080, 100], update_video({
            'analysis_status': 'COMPLETED',
            'analysis_model': "={{ $('Parse Tracker Extraction').first().json.model_name }}",
            'analysis_prompt_version': "={{ $('Parse Tracker Extraction').first().json.prompt_version }}",
            'analysed_at': '={{ $now.toISO() }}',
            'analysis_error': '={{ null }}'}), executeOnce=True),
        node('Telegram Messages', 'code', 2, [3300, 100], {'jsCode': (
            "return $('Parse Tracker Extraction').first().json.messages.map((text) => ({ json: { text } }));")}),
        node('Send Tracker Summary', 'telegram', 1.2, [3520, 100], {
            'chatId': chat_id, 'text': '={{ $json.text }}',
            'additionalFields': {'disable_web_page_preview': True, 'parse_mode': 'HTML'}},
            credentials={'telegramApi': creds['telegramApi']}, retryOnFail=True, maxTries=2, waitBetweenTries=3000,
            webhookId=str(uuid.uuid5(uuid.NAMESPACE_URL, f'{WORKFLOW_ID}/telegram'))),
    ]
    c = lambda *targets: {'main': [[{'node': t, 'type': 'main', 'index': 0} for t in out] for out in targets]}
    connections = {
        'Every 2 Hours': c(['Get Active Event']),
        'Run On Demand': c(['Get Active Event']),
        'Get Active Event': c(['Get Event Videos']),
        'Get Event Videos': c(['Select Tracker Video']),
        'Select Tracker Video': c(['Mark Tracker Processing']),
        'Mark Tracker Processing': c(['Read Transcript Rows']),
        'Read Transcript Rows': c(['Read Fight Card']),
        'Read Fight Card': c(['Build Tracker Request']),
        'Build Tracker Request': c(['Call OpenRouter']),
        'Call OpenRouter': c(['Parse Tracker Extraction']),
        'Parse Tracker Extraction': c(['Create Tracker Tab']),
        'Create Tracker Tab': c(['Tracker Rows']),
        'Tracker Rows': c(['New Tab?']),
        'New Tab?': c(['Append Rows'], ['Update Rows']),
        'Append Rows': c(['Record Tracker Complete']),
        'Update Rows': c(['Record Tracker Complete']),
        'Record Tracker Complete': c(['Telegram Messages']),
        'Telegram Messages': c(['Send Tracker Summary']),
    }
    workflow = {
        'id': WORKFLOW_ID, 'name': 'UFC | svc.analyse_predictions_tracker',
        'description': 'Homelab only. Reads the UFC Predictions Tracker video (not a capper) with its own prompt: per bout, '
                       'the pick of all YouTube channels, the best, best favourite and best underdog predictors, and the best '
                       'method-of-victory predictors. Writes the Predictions Tracker tab and sends one Telegram summary.',
        'nodes': nodes, 'connections': connections,
        'settings': {'executionOrder': 'v1', 'availableInMCP': True, 'errorWorkflow': ALERT_FAILURE,
                     'timezone': 'Australia/Sydney', 'binaryMode': 'separate'},
        'pinData': {}, 'staticData': None, 'tags': [], 'active': False,
        'versionId': str(uuid.uuid4()),
    }
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / f'{WORKFLOW_ID}.json').write_text(json.dumps(workflow, indent=1, ensure_ascii=False), encoding='utf-8')
    print(f'Wrote {OUT / (WORKFLOW_ID + ".json")}')


if __name__ == '__main__':
    build()
