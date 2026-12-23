#!/usr/bin/env python3
"""Small dependency-free integrity checks for starter repository."""
from pathlib import Path
import json, sys
root = Path(__file__).resolve().parents[1]
required = [
    'README.md','AGENTS.md','.env.example','.gitignore','PLANS.md','PROMPTS.md',
    'docs/PRODUCT.md','docs/WORKFLOWS.md','docs/DOMAIN_MODEL.md',
    'apps/api/prisma/schema.prisma','apps/api/src/main.ts',
    'apps/api/src/domain/pricing.mjs','apps/api/src/domain/settlement.mjs',
    'docs/BRAND.md','docs/ADMIN_DASHBOARD.md','docs/SETTLEMENTS_AND_RETURNS.md',
    'apps/admin/src/app/page.tsx',
    'pnpm-lock.yaml', 'docs/DATABASE.md', 'docs/PHASE1_RESULTS.md',
    'apps/api/prisma/migrations/20261120000100_phase1_baseline/migration.sql',
    'apps/api/src/database/prisma.service.ts', 'apps/api/src/identity/identity.ts',
    'apps/api/src/management/management.ts', 'apps/api/test/phase1.test.mjs',
    'apps/api/src/commerce/commerce.module.ts', 'apps/api/test/phase2.test.mjs',
    'apps/api/prisma/migrations/20261121000100_catalog_master_orders/migration.sql',
    'docs/PHASE2.md', 'docs/PHASE2_RESULTS.md',
    'apps/api/src/management/order-discovery.ts', 'apps/api/test/order-discovery.test.mjs',
    'apps/api/src/logistics/logistics.module.ts', 'apps/api/src/logistics/routing.ts',
    'apps/api/test/phase3.test.mjs', 'docs/PHASE3.md', 'docs/PHASE3_RESULTS.md',
    'apps/api/prisma/migrations/20261121000200_pricing_hybrid_dispatch/migration.sql',
]
missing = [name for name in required if not (root / name).is_file()]
if missing:
    print('MISSING:', ', '.join(missing)); sys.exit(1)
for path in [root/'package.json', root/'apps/api/package.json', root/'apps/admin/package.json']:
    with path.open(encoding='utf-8') as f: json.load(f)
combined = ((root/'AGENTS.md').read_text(encoding='utf-8') +
            (root/'docs/WORKFLOWS.md').read_text(encoding='utf-8'))
for rule in ['TUKTUK','weekly','monthly','merchant','cancellation','refund','Tayarak']:
    if rule.lower() not in combined.lower():
        print('MISSING RULE:', rule); sys.exit(1)
print('PASS: required files, JSON and key domain rules')

# A renamed repo must not ship the old package namespace or old default DB.
for name in ["package.json", "apps/api/package.json", "apps/admin/package.json", ".env.example", "docker-compose.yml"]:
    text = (root / name).read_text(encoding="utf-8")
    if any(x in text for x in ("@markaz/", "markaz_dev", "markaz-multiservice")):
        print("OLD BRAND TOKEN:", name); sys.exit(1)
print("PASS: Tayarak package namespaces and local configuration")

# Every setting the code reads is named in docs/SERVICES_AND_ENV.md (V4 section 15), so the registry cannot fall behind.
import re
key_re = re.compile(r"(?:process\.env\.|env\.|env\[['\"]|[a-zA-Z]+\(env, *')([A-Z][A-Z0-9_]{2,})")
dart_re = re.compile(r"(?:String|bool|int)\.fromEnvironment\(\s*'([A-Z][A-Z0-9_]+)'")
found = set()
for pattern, rx in [('apps/api/src/**/*.ts', key_re), ('apps/api/scripts/*.mjs', key_re), ('apps/admin/src/**/*.ts', key_re),
                    ('apps/admin/src/**/*.tsx', key_re), ('apps/admin/src/**/*.mjs', key_re), ('apps/admin/next.config.mjs', key_re),
                    ('apps/**/*.dart', dart_re), ('packages/**/*.dart', dart_re)]:
    for f in root.glob(pattern):
        if any(part in ('node_modules', '.next', 'dist', '.dart_tool', 'build') for part in f.parts): continue
        found.update(rx.findall(f.read_text(encoding='utf-8', errors='ignore')))
registry = (root / 'docs/SERVICES_AND_ENV.md').read_text(encoding='utf-8')
unnamed = sorted(k for k in found - {'NODE_ENV', 'PHASE', 'PORT'} if f'`{k}`' not in registry)
if unnamed:
    print('SETTINGS MISSING FROM docs/SERVICES_AND_ENV.md:', ', '.join(unnamed)); sys.exit(1)
print(f'PASS: all {len(found)} settings read by the code are in docs/SERVICES_AND_ENV.md')


# Every setting the API reads reaches it in production: deploy/compose.prod.yml must pass it, or it must be named below
# with the reason it is never set there. A value that is only in deploy/.env.prod is otherwise silently ignored.
api_found = set()
for f in list(root.glob('apps/api/src/**/*.ts')):
    if any(part in ('node_modules', 'dist') for part in f.parts): continue
    api_found.update(key_re.findall(f.read_text(encoding='utf-8', errors='ignore')))
compose_text = ''.join((root / p).read_text(encoding='utf-8') for p in ('deploy/compose.prod.yml', 'deploy/routing/compose.routing.yml', 'apps/api/Dockerfile'))
not_in_production = {
    'ADMIN_ORIGIN': 'older name of CLIENT_ORIGINS, which compose sets',
    'DB_SESSION_ROLE': 'test harness only: compose signs in as tayarak_app directly',
    'IDENTITY_STAFF_MFA_REQUIRED': 'production refuses false; required is the default',
    'IDENTITY_SANDBOX_SMS_ENABLED': 'sandbox', 'CHAT_SANDBOX_ENABLED': 'sandbox', 'PHASE2_TEST_CHECKOUT': 'test only',
    'PROTOMAPS_TEST_ORIGIN': 'test only',
    'FCM_TEST_ORIGIN': 'test only',
    'WEB_PUSH_TEST_ORIGIN': 'test only',
    'GOOGLE_TEST_KEYS_URL': 'test only',
    'GRAPHHOPPER_API_KEY': 'D2 alternative; the deployed provider is self-hosted OSRM (deploy/routing)',
    'GRAPHHOPPER_MATRIX_BLOCK': 'as above', 'GRAPHHOPPER_ROUTE_BLOCK': 'as above', 'GRAPHHOPPER_VERIFIED_PROFILES': 'as above',
}
missing_in_compose = sorted(k for k in api_found - {'NODE_ENV', 'PHASE', 'PORT'}
                            if f'{k}:' not in compose_text and f'{k}=' not in compose_text and k not in not_in_production
                            and not k.startswith(('SANDBOX_', 'FINANCE_SANDBOX_', 'CUSTOMER_SANDBOX_')))
if missing_in_compose:
    print('API SETTINGS NOT PASSED BY deploy/compose.prod.yml:', ', '.join(missing_in_compose)); sys.exit(1)
print(f'PASS: every production setting the API reads is passed by deploy/compose.prod.yml')

# A merge conflict left in a tracked text file (seen once in a test file that then failed to load).
import subprocess
marked = subprocess.run(['git', 'grep', '-l', '-E', '^(<<<<<<<|>>>>>>>) ', '--', '.', ':!*.png', ':!*.jpg'], cwd=root, capture_output=True, text=True).stdout.split()
if marked:
    print('MERGE CONFLICT MARKERS IN:', ', '.join(marked)); sys.exit(1)
print('PASS: no merge conflict markers')

# `prisma migrate diff` drops what schema.prisma does not describe (a generated column, a partial index, a trigger
# table). That once removed Product.searchName in a new migration. A migration newer than this check that drops
# anything must say why, on a line starting with "-- DROP reviewed:".
import re as _re
dropped = []
for f in sorted((root / 'apps/api/prisma/migrations').glob('*/migration.sql')):
    if f.parent.name < '20261209': continue
    sql = f.read_text(encoding='utf-8')
    if _re.search(r'\bDROP\s+(COLUMN|TABLE|INDEX|CONSTRAINT|TRIGGER|FUNCTION|TYPE)\b', sql, _re.I) and '-- DROP reviewed:' not in sql:
        dropped.append(f.parent.name)
if dropped:
    print('MIGRATIONS DROP SOMETHING WITHOUT "-- DROP reviewed:":', ', '.join(dropped)); sys.exit(1)
print('PASS: no unreviewed drop in new migrations')
# Every JavaScript test and script parses (a broken quote once hid a whole test file until the full run).
import shutil, subprocess
node = shutil.which('node')
if node:
    unparsed = [str(f.relative_to(root)) for pattern in ('apps/api/test/*.mjs', 'apps/api/scripts/*.mjs', 'apps/admin/test/*.mjs', 'scripts/*.mjs')
                for f in sorted(root.glob(pattern)) if subprocess.run([node, '--check', str(f)], capture_output=True).returncode != 0]
    if unparsed:
        print('JAVASCRIPT FILES THAT DO NOT PARSE:', ', '.join(unparsed)); sys.exit(1)
    print('PASS: every test and script file parses')
else:
    print('SKIP: node not found, script syntax not checked')
# Next resolves '../x' to x.mjs before x.tsx, so a helper with a component's name hides the component: the
# returns pages once imported live-returns.mjs (no default export) and rendered nothing.
clashes = [str(f.relative_to(root)) for f in sorted((root / 'apps/admin/src').rglob('*.mjs'))
           if any(f.with_suffix(ext).exists() for ext in ('.tsx', '.ts', '.jsx', '.js'))]
if clashes:
    print('PORTAL HELPERS NAMED LIKE A COMPONENT (rename the .mjs):', ', '.join(clashes)); sys.exit(1)
print('PASS: no portal helper hides a component of the same name')
