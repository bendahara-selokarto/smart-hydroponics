#!/usr/bin/env node
// Broker MQTT ringan untuk PENGEMBANGAN/DEMO saja (tanpa otentikasi).
// Produksi WAJIB memakai Mosquitto dengan konfigurasi di folder broker/.
//   node tools/dev-broker.js [port]
import net from 'node:net';
import { Aedes } from 'aedes';

const port = Number(process.argv[2] || 1883);
const broker = await Aedes.createBroker();
net.createServer(broker.handle).listen(port, () => console.log(`Dev broker MQTT di port ${port} (JANGAN untuk produksi)`));
broker.on('client', (c) => console.log(`+ ${c.id}`));
broker.on('clientDisconnect', (c) => console.log(`- ${c.id}`));
