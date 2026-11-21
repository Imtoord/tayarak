"""Reproducible, synthetic map fixture and owner-supplied design asset placement."""
import json
import shutil
from pathlib import Path

root = Path(__file__).resolve().parents[1]
stops = [
    {'id': 'pickup-a', 'label': 'استلام • مخبز تجريبي', 'kind': 'pickup', 'order': 'DEMO-A', 'point': [31.002, 27.002]},
    {'id': 'pickup-b', 'label': 'استلام • متجر تجريبي', 'kind': 'pickup', 'order': 'DEMO-B', 'point': [31.006, 27.004]},
    {'id': 'drop-a', 'label': 'تسليم • طلب أ', 'kind': 'dropoff', 'order': 'DEMO-A', 'point': [31.008, 27.008]},
    {'id': 'drop-b', 'label': 'تسليم • طلب ب', 'kind': 'dropoff', 'order': 'DEMO-B', 'point': [31.004, 27.01]},
]
route = [[31.0, 27.0], [31.002, 27.0], [31.002, 27.002], [31.006, 27.002], [31.006, 27.004], [31.008, 27.004], [31.008, 27.008], [31.004, 27.008], [31.004, 27.01]]
roads = []
for i in range(9):
    value = i * .002
    roads += [ [[30.998, 26.998 + value], [31.014, 26.998 + value]], [[30.998 + value, 26.998], [30.998 + value, 27.014]] ]
fixture = {'id': 'tayarak-synthetic-v1', 'mode': 'DEMO', 'license': 'CC0-1.0', 'description': 'Invented streets, not real roads or billing geometry', 'stops': stops, 'route': route, 'roads': roads,
    'offer': {'id': 'DEMO-C', 'label': 'طلب إضافي تجريبي', 'pickup': [31.006, 27.01], 'dropoff': [31.008, 27.012], 'routeExtension': [[31.006, 27.01], [31.008, 27.01], [31.008, 27.012]]}}
for folder in ['design-references', 'apps/admin/public/demo', 'apps/customer/assets', 'apps/rider/assets']:
    target = root / folder
    target.mkdir(parents=True, exist_ok=True)
    if folder != 'design-references':
        (target / 'dispatch.json').write_text(json.dumps(fixture, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
for n, time in [(1, '2.08.39'), (2, '2.08.47')]:
    source = Path('C:/Users/Tarek-3ziz/Desktop') / f'WhatsApp Image 2026-11-17 at {time} AM.jpeg'
    destination = root / 'design-references' / f'customer-home-reference-{n}.jpg'
    if source.exists():
        shutil.copyfile(source, destination)
    if not destination.exists():
        raise FileNotFoundError(f'Owner reference required: {destination}')
    shutil.copyfile(destination, root / 'apps/customer/assets' / f'reference-{n}.jpg')
print('Prepared identical synthetic fixtures and owner reference assets; no live data.')
