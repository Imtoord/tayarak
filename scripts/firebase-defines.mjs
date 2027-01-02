#!/usr/bin/env node
// Prints the Flutter build flags that turn on push for one app (docs/production/PUSH.md), read from that app's
// google-services.json, which stays outside Git:
//
//   node scripts/firebase-defines.mjs <google-services.json> <com.tayarak.customer|com.tayarak.rider>
//   flutter build apk --release --dart-define=API_BASE_URL=https://…/api/ $(node scripts/firebase-defines.mjs …)
//
// For an iPhone build give the iOS app's GoogleService-Info.plist instead: its values are not the Android ones.
//
// These four values identify the Firebase app; they are not the server's service-account key, which never goes into
// an app. Without the flags the app builds with push off.
import { readFileSync } from 'node:fs';

const [file, packageName] = process.argv.slice(2);
if (!file || !/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/.test(packageName ?? '')) {
  console.error('usage: firebase-defines.mjs <google-services.json | GoogleService-Info.plist> <package name or bundle id>');
  process.exit(2);
}
const source = readFileSync(file, 'utf8');
const missing = system => {
  console.error(`${packageName} is not in ${file}: add the ${system} app in Firebase and download the file again`);
  process.exit(1);
};
function android() {
  const config = JSON.parse(source);
  const client = (config.client ?? []).find(c => c.client_info?.android_client_info?.package_name === packageName) ?? missing('Android');
  return {
    FIREBASE_API_KEY: client.api_key?.[0]?.current_key,
    FIREBASE_APP_ID: client.client_info?.mobilesdk_app_id,
    FIREBASE_SENDER_ID: config.project_info?.project_number,
    FIREBASE_PROJECT_ID: config.project_info?.project_id,
  };
}
function iphone() {
  const read = key => source.match(new RegExp(`<key>${key}</key>\\s*<string>([^<]*)</string>`))?.[1];
  if (read('BUNDLE_ID') !== packageName) missing('iOS');
  return { FIREBASE_API_KEY: read('API_KEY'), FIREBASE_APP_ID: read('GOOGLE_APP_ID'), FIREBASE_SENDER_ID: read('GCM_SENDER_ID'), FIREBASE_PROJECT_ID: read('PROJECT_ID') };
}
const values = file.endsWith('.plist') ? iphone() : android();
for (const [name, value] of Object.entries(values)) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9:_.-]{4,200}$/.test(value)) {
    console.error(`${file} has no usable ${name}`);
    process.exit(1);
  }
}
console.log(Object.entries(values).map(([name, value]) => `--dart-define=${name}=${value}`).join(' '));
