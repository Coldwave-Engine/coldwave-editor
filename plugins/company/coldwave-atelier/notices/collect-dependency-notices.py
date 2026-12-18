"""Collect exact notices for version-pinned emitted dependency gaps; never infer missing grants."""
import concurrent.futures
import hashlib
import json
import pathlib
import re
import urllib.parse
import urllib.request

HERE = pathlib.Path(__file__).resolve().parent
BASE = HERE.parent
inventory = json.loads((BASE / 'web/notices/dependencies.json').read_text())
wanted = {(p['name'], p['version']) for p in inventory if not p['notices'] or not p.get('license') or any(n.startswith('upstream-') for n in p['notices']) or p['name'] in ['elkjs', 'dompurify', 'pako', 'tslib', 'fractional-indexing']}
installed = {}
for metadata in (BASE / 'web-src/node_modules/.pnpm').glob('*/node_modules/**/package.json'):
    package = json.loads(metadata.read_text())
    if (package.get('name'), package.get('version')) in wanted:
        installed[(package['name'], package['version'])] = (metadata.parent, package)


def fetch(url):
    request = urllib.request.Request(url, headers={'User-Agent': 'Atelier-notice-audit'})
    with urllib.request.urlopen(request, timeout=30) as response:
        return response.read()


def collect(item):
    (name, version), (root, package) = item
    registry = 'https://registry.npmjs.org/' + urllib.parse.quote(name, safe='') + '/' + version
    published = json.loads(fetch(registry))
    commit = published.get('gitHead')
    row = {'name': name, 'version': version, 'license': package.get('license'), 'registry': registry,
           'sourceCommit': commit, 'npmIntegrity': published.get('dist', {}).get('integrity'), 'files': []}
    candidates = []
    if name.startswith('@radix-ui/'):
        if not commit:
            commit = '21a7c97dc8efa79fecca36428eec49f187294085' if name in ['@radix-ui/react-tabs', '@radix-ui/react-roving-focus'] else '6343181bd1fb9c0962bb1190dadd1e5e10b32fd4'
            folder = 'core/primitive' if name == '@radix-ui/primitive' else 'react/' + name.split('/')[1][6:]
            source_package = f'https://raw.githubusercontent.com/radix-ui/primitives/{commit}/packages/{folder}/package.json'
            metadata_bytes = fetch(source_package)
            metadata = json.loads(metadata_bytes)
            if metadata['name'] != name or metadata['version'] != version:
                raise ValueError(f'Historical source package mismatch: {name}@{version}')
            row['sourceCommit'] = commit
            row['sourcePackage'] = {'source': source_package, 'sha256': hashlib.sha256(metadata_bytes).hexdigest()}
            row['notes'] = 'npm metadata omits gitHead; official historical release package.json name and version matched before preserving its root MIT license.'
        candidates = [('radix-ui/primitives', 'LICENSE')]
    elif name.startswith('micromark'):
        candidates = [('micromark/micromark', 'license')]
    elif name == 'react-remove-scroll-bar':
        row['publishedSourceCommit'] = commit
        row['sourceCommit'] = None
        commit = '7301c160fda44cb8cf2b9fdfde61efad35736196'
        row['licenseSourceCommit'] = commit
        row['notes'] = 'Exact MIT notice added by the official author in this commit. Published 2.3.8 gitHead b3b1287aad81def2e2ae707274b74531b61ddbaf is not available from the official repository, whose package.json remains 2.3.7. This preserves author attribution but does not assert an exact 2.3.8 source-code match or release clearance.'
        candidates = [('theKashey/react-remove-scroll-bar', 'LICENSE')]
    elif name == '@excalidraw/excalidraw':
        row['files'] = [{'path': 'Excalidraw-MIT.txt', 'sha256': hashlib.sha256((HERE / 'Excalidraw-MIT.txt').read_bytes()).hexdigest(),
                         'source': 'https://raw.githubusercontent.com/excalidraw/excalidraw/817d8c553c3389650f8b4503984a6d4a5d2f0c11/LICENSE'}]
    elif name == 'dagre-d3-es':
        row['unresolved'] = 'No LICENSE/NOTICE/COPYING file in published npm package or recursively inspected pinned upstream source tree; package.json MIT label alone does not preserve original attribution.'
        row['sourceTree'] = f'https://api.github.com/repos/tbo47/dagre-es/git/trees/{commit}?recursive=1'
    else:
        local = [p for p in root.iterdir() if p.is_file() and re.match(r'^(license|licence|notice|copying)([.\-_]|$)', p.name, re.I)]
        for path in local:
            raw = path.read_bytes()
            destination = 'dependencies/' + re.sub(r'[^a-zA-Z0-9.-]', '_', name + '@' + version) + '-' + path.name
            (HERE / destination).parent.mkdir(exist_ok=True)
            (HERE / destination).write_bytes(raw)
            row['files'].append({'path': destination, 'sha256': hashlib.sha256(raw).hexdigest(), 'source': published['dist']['tarball'] + '#package/' + path.name})
        if not row['license'] and local and 'Permission is hereby granted, free of charge' in local[0].read_text():
            row['license'] = 'MIT'
            row['notes'] = 'SPDX identifier read from exact shipped MIT notice; package.json license field is absent.'
        if name == 'elkjs':
            row['sourceTree'] = f'https://github.com/kieler/elkjs/tree/{commit}'
            row['notes'] = 'EPL-2.0 notice preserved. Source availability and bundled GWT/ELK third-party provenance need release review; this inventory does not assert distribution clearance.'
        elif name == 'dompurify':
            row['notes'] = 'Dual Apache-2.0 OR MPL-2.0 text preserved without stripping either option.'
    for repo, file in candidates:
        if not commit:
            row['unresolved'] = 'Published npm metadata has no source commit'
            break
        url = f'https://raw.githubusercontent.com/{repo}/{commit}/{file}'
        try:
            raw = fetch(url)
        except Exception as error:
            row['unresolved'] = f'Pinned upstream notice fetch failed: {error}'
            break
        destination = 'dependencies/' + re.sub(r'[^a-zA-Z0-9.-]', '_', name + '@' + version) + '-' + file + '.txt'
        (HERE / destination).parent.mkdir(exist_ok=True)
        (HERE / destination).write_bytes(raw)
        row['files'].append({'path': destination, 'sha256': hashlib.sha256(raw).hexdigest(), 'source': url})
    return row

rows = []
with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
    for future in concurrent.futures.as_completed([pool.submit(collect, item) for item in installed.items()]):
        row = future.result()
        rows.append(row)
        print(row['name'], row['version'], 'UNRESOLVED' if row.get('unresolved') else 'notice preserved', flush=True)
rows.sort(key=lambda p: (p['name'], p['version']))
report = {'schemaVersion': 1, 'packages': rows, 'unresolved': [{'name': row['name'], 'version': row['version'], 'reason': row['unresolved']} for row in rows if row.get('unresolved')]}
(HERE / 'dependency-sources.json').write_text(json.dumps(report, indent=2) + '\n')
print(f'{len(rows)} versioned source records, {len(report["unresolved"])} unresolved')
