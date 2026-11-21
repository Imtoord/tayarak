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
