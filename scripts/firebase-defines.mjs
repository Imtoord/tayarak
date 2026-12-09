#!/usr/bin/env node
// Prints the Flutter build flags that turn on push for one app (docs/production/PUSH.md), read from that app's
// google-services.json, which stays outside Git:
//
//   node scripts/firebase-defines.mjs <google-services.json> <com.tayarak.customer|com.tayarak.rider>
//   flutter build apk --release --dart-define=API_BASE_URL=https://…/api/ $(node scripts/firebase-defines.mjs …)
//
// These four values identify the Firebase app; they are not the server's service-account key, which never goes into
// an app. Without the flags the app builds with push off.
import { readFileSync } from 'node:fs';

const [file, packageName] = process.argv.slice(2);
if (!file || !/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/.test(packageName ?? '')) {
  console.error('usage: firebase-defines.mjs <google-services.json> <android package name>');
  process.exit(2);
}
const config = JSON.parse(readFileSync(file, 'utf8'));
const client = (config.client ?? []).find(c => c.client_info?.android_client_info?.package_name === packageName);
if (!client) {
  console.error(`${packageName} is not in ${file}: add the Android app in Firebase and download the file again`);
  process.exit(1);
}
const values = {
  FIREBASE_API_KEY: client.api_key?.[0]?.current_key,
  FIREBASE_APP_ID: client.client_info?.mobilesdk_app_id,
  FIREBASE_SENDER_ID: config.project_info?.project_number,
  FIREBASE_PROJECT_ID: config.project_info?.project_id,
};
for (const [name, value] of Object.entries(values)) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9:_.-]{4,200}$/.test(value)) {
    console.error(`${file} has no usable ${name}`);
    process.exit(1);
  }
}
console.log(Object.entries(values).map(([name, value]) => `--dart-define=${name}=${value}`).join(' '));
