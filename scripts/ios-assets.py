"""Draws the iOS app icons and the launch-screen mark of both apps from the same mark as Android.

    python scripts/ios-assets.py

Reuses the drawing code in scripts/app-icons.py, so the iPhone icons and the start-up screen keep
the Android colours and mark. Writes apps/<app>/ios/Runner/Assets.xcassets/AppIcon.appiconset and
LaunchImage.imageset. Needs Pillow only.
"""
import importlib.util
import json
from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
_spec = importlib.util.spec_from_file_location('app_icons', ROOT / 'scripts/app-icons.py')
app_icons = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(app_icons)

LAUNCH_POINTS = 120  # the mark on the start-up screen, in points


def hex_rgb(value):
    value = value.lstrip('#')
    return tuple(int(value[i:i + 2], 16) for i in (0, 2, 4))


def master_icon(colors, size=1024):
    """The full-bleed icon: brand colour behind the mark, no transparency (App Store rule)."""
    image = Image.new('RGB', (size, size), hex_rgb(colors[0]))
    draw = ImageDraw.Draw(image)
    scale = size / 64 * 0.92
    app_icons.draw_mark(draw, scale, size * 0.08 + scale * 4 - size * 0.04, size * 0.06, colors)
    return image


def launch_mark(colors, size):
    """The mark alone on a transparent field, centred on the brand colour by LaunchScreen.storyboard."""
    image = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    draw = ImageDraw.Draw(image)
    scale = size / 64 * 0.92
    app_icons.draw_mark(draw, scale, size * 0.08 + scale * 4 - size * 0.04, size * 0.06, colors)
    return image


def main():
    for app, colors in app_icons.APPS.items():
        assets = ROOT / 'apps' / app / 'ios/Runner/Assets.xcassets'
        icon_set = assets / 'AppIcon.appiconset'
        contents = json.loads((icon_set / 'Contents.json').read_text(encoding='utf-8'))
        master = master_icon(colors)
        for entry in contents['images']:
            points = float(entry['size'].split('x')[0])
            scale = int(entry['scale'].rstrip('x'))
            pixels = round(points * scale)
            master.resize((pixels, pixels), Image.LANCZOS).save(icon_set / entry['filename'], optimize=True)
        launch = assets / 'LaunchImage.imageset'
        for scale, name in ((1, 'LaunchImage.png'), (2, 'LaunchImage@2x.png'), (3, 'LaunchImage@3x.png')):
            launch_mark(colors, LAUNCH_POINTS * scale).save(launch / name, optimize=True)
        print(f'{app}: iOS icons ({len(contents["images"])}) and launch mark written')


if __name__ == '__main__':
    main()
