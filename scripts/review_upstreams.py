"""Read-only upstream evidence. No dependencies installed by this script."""
import concurrent.futures
import json
import urllib.request
from pathlib import Path

repos = ['fleaflet/flutter_map', 'maplibre/maplibre-gl-js', 'graphhopper/graphhopper', 'gskinnerTeam/flutter-wonderous-app', 'shadcn-ui/ui', 'motiondivision/motion', 'socketio/socket.io', 'flutter/packages', 'rive-app/rive-flutter']
def get(url):
    req = urllib.request.Request(url, headers={'User-Agent': 'Tayarak-upstream-review', 'Accept': 'application/vnd.github+json'})
    with urllib.request.urlopen(req, timeout=30) as response:
        return json.load(response)
def review(repo):
    try:
        meta = get(f'https://api.github.com/repos/{repo}')
        try: release = get(f'https://api.github.com/repos/{repo}/releases/latest')
        except Exception: release = {'tag_name': 'No latest GitHub release'}
        readme = get(f'https://api.github.com/repos/{repo}/readme')
        import base64
        text = base64.b64decode(readme['content']).decode('utf-8')
        return {'repo': repo, 'sha': get(f'https://api.github.com/repos/{repo}/commits/{meta["default_branch"]}')['sha'], 'archived': meta['archived'], 'license': meta.get('license'), 'release': release['tag_name'], 'readme': text}
    except Exception as error: return {'repo': repo, 'error': str(error)}
output = list(concurrent.futures.ThreadPoolExecutor(max_workers=4).map(review, repos))
path = Path(__file__).resolve().parents[1] / '.local/upstreams.json'
path.parent.mkdir(exist_ok=True)
path.write_text(json.dumps(output, ensure_ascii=False, indent=2), encoding='utf-8')
for item in output:
    print(item['repo'], item.get('release'), (item.get('license') or {}).get('spdx_id'), 'archived=', item.get('archived'), item.get('error', ''))
    print(item.get('readme', '')[:1500])
