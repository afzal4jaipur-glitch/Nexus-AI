import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { createApp } from './app.js';
import { getCredentialStatus } from './services/researchService.js';
import { getStorageStatus } from './services/leadStoreService.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Load .env from Backend/ directory or project root directory
dotenv.config({ path: path.resolve(__dirname, '../.env') });
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

const PORT = Number(process.env.PORT) || 3001;
const HOST = process.env.HOST || '0.0.0.0';
const app = createApp();

app.listen(PORT, HOST, () => {
  const status = getCredentialStatus(process.env);
  const storage = getStorageStatus(process.env);
  console.log(`\n[Nexus AI Backend] Listening on http://${HOST}:${PORT}`);
  console.log(`[Nexus AI Backend] Persistence: ${storage.statusLabel}`);
  if (status.liveReady) {
    console.log(`[Nexus AI Backend] Mode: LIVE READY (Gemini + Tavily keys detected)`);
  } else {
    console.log(
      `[Nexus AI Backend] Mode: DEMO READY (Missing live keys: ${status.missingKeys.join(', ')})`
    );
    console.log(
      `[Nexus AI Backend] Add keys to .env for live web research, or use Demo Mode in the UI.\n`
    );
  }
});
