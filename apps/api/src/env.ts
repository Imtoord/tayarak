import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { mayLoadEnvFile } from './config';

// Local convenience only. Staging and production take their settings from the server's environment.
const envFile = resolve(__dirname, '../../..', '.env');
if (mayLoadEnvFile() && existsSync(envFile)) process.loadEnvFile(envFile);
