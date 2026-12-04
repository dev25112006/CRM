import { spawn } from 'node:child_process';
import { createConnection } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { resolve } from 'node:path';

const apiPort = Number(process.env.API_PORT || 4000);
const notificationPort = Number(process.env.NOTIFICATION_SERVICE_PORT || 4100);
const gatewayPort = Number(process.env.GATEWAY_PORT || 8080);
const webPort = process.env.PORT || process.env.WEB_PORT || '3000';
const localHost = '127.0.0.1';
const apiEntry = resolve('server/services/core-api/dist/src/main.js');
const notificationEntry = resolve('server/services/notification-service/dist/src/main.js');
const gatewayEntry = resolve('server/gateway/dist/src/main.js');
const nextCli = resolve('node_modules/next/dist/bin/next');
let stopping = false;
const children = new Set();

function start(name, command, args, env = process.env, cwd = process.cwd()) {
  const child = spawn(command, args, { stdio: 'inherit', env, cwd });
  children.add(child);
  child.once('error', (error) => {
    console.error(`[${name}] failed to start: ${error.message}`);
    shutdown(1);
  });
  child.once('exit', (code) => {
    children.delete(child);
    if (!stopping) {
      console.error(`[${name}] exited (${code ?? 'signal'}); stopping the service.`);
      shutdown(code ?? 1);
    }
  });
  return child;
}

function canConnect(port) {
  return new Promise((resolveResult) => {
    const socket = createConnection({ host: localHost, port });
    socket.once('connect', () => { socket.destroy(); resolveResult(true); });
    socket.once('error', () => resolveResult(false));
  });
}

async function waitForPort(name, child, port) {
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`The ${name} stopped before it began listening.`);
    if (await canConnect(port)) return;
    await delay(500);
  }
  throw new Error(`The ${name} did not listen on port ${port} within 90 seconds.`);
}

function shutdown(code = 0) {
  if (stopping) return;
  stopping = true;
  for (const child of children) child.kill('SIGTERM');
  const forceStop = setTimeout(() => {
    for (const child of children) child.kill('SIGKILL');
  }, 8_000);
  forceStop.unref();
  Promise.all([...children].map((child) => new Promise((resolveExit) => {
    if (child.exitCode !== null) return resolveExit();
    child.once('exit', resolveExit);
  }))).finally(() => {
    clearTimeout(forceStop);
    process.exit(code);
  });
}

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

try {
  const api = start('API', process.execPath, [apiEntry], {
    ...process.env,
    API_PORT: String(apiPort),
    API_HOST: localHost,
  });
  await waitForPort('API', api, apiPort);
  const notifications = start('Notifications', process.execPath, [notificationEntry], {
    ...process.env,
    NOTIFICATION_SERVICE_PORT: String(notificationPort),
    NOTIFICATION_SERVICE_HOST: localHost,
    CORE_API_URL: process.env.CORE_API_URL || `http://${localHost}:${apiPort}/api/v1`,
  });
  await waitForPort('notification service', notifications, notificationPort);
  const gateway = start('Gateway', process.execPath, [gatewayEntry], {
    ...process.env,
    GATEWAY_PORT: String(gatewayPort),
    GATEWAY_HOST: localHost,
    CORE_API_ORIGIN: process.env.CORE_API_ORIGIN || `http://${localHost}:${apiPort}`,
    NOTIFICATION_SERVICE_ORIGIN: process.env.NOTIFICATION_SERVICE_ORIGIN || `http://${localHost}:${notificationPort}`,
  });
  await waitForPort('gateway', gateway, gatewayPort);
  start('Web', process.execPath, [nextCli, 'start', '--hostname', '0.0.0.0'], {
    ...process.env,
    PORT: String(webPort),
    API_PROXY_URL: process.env.API_PROXY_URL || `http://${localHost}:${gatewayPort}/api/v1`,
  }, resolve('frontend'));
} catch (error) {
  console.error(`[startup] ${error instanceof Error ? error.message : 'Unable to start the CRM.'}`);
  shutdown(1);
}
