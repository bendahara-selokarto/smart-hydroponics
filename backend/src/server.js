// Titik masuk backend: `npm start`
import { loadConfig, loadDotEnv } from './config.js';
import { createApp } from './app.js';

loadDotEnv();
const config = loadConfig();
const app = createApp(config);

const addr = await app.start();
console.log(`Smart Hydroponics backend: http://${addr.address}:${addr.port}  (MQTT ${config.mqttUrl}, DB ${config.dbPath})`);
if (!config.apiToken) console.warn('PERINGATAN: API_TOKEN kosong - kontrol dari dashboard tidak memakai otentikasi.');

const shutdown = async (sig) => {
  console.log(`${sig}: menutup...`);
  await app.stop();
  process.exit(0);
};
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
