// Komari Service entry for Prisma Compute.
//
// The Komari backend is a Go program. When the build (scripts/build.mjs) could
// compile it, dist/komari exists and this entry starts it and reverse-proxies
// every request (HTTP and WebSocket) to it. The backend receives its listen
// address through KOMARI_LISTEN and runs with /tmp as its working directory,
// because the Service's own folder is read-only on Compute and the backend
// writes komari.db, ./data and ./cache relative to it.
//
// When no backend binary was built, this entry serves a small status document
// so the Service still comes up and reports why the backend is missing.

import { spawn } from 'node:child_process';
import { createServer, request as httpRequest } from 'node:http';
import { statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const serviceRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const port = Number(process.env.PORT) || 3000;
const host = '0.0.0.0';
const backendBinary = path.join(serviceRoot, 'dist', 'komari');
const backendPort = port + 1;

function backendBinaryPresent() {
  try {
    return statSync(backendBinary).isFile();
  } catch {
    return false;
  }
}

function startBackend() {
  if (!backendBinaryPresent()) return null;
  const child = spawn(backendBinary, ['server'], {
    cwd: '/tmp',
    env: { ...process.env, KOMARI_LISTEN: `127.0.0.1:${backendPort}` },
    stdio: 'inherit',
  });
  child.on('error', (error) => {
    console.error(`komari backend could not be started: ${error.message}`);
  });
  child.on('exit', (code, signal) => {
    if (signal) process.kill(process.pid, signal);
    else process.exit(code ?? 1);
  });
  return child;
}

const backend = startBackend();

function proxyRequest(req, res) {
  const upstream = httpRequest(
    {
      host: '127.0.0.1',
      port: backendPort,
      method: req.method,
      path: req.url,
      headers: { ...req.headers, host: `127.0.0.1:${backendPort}` },
    },
    (up) => {
      res.writeHead(up.statusCode, up.headers);
      up.pipe(res);
    },
  );
  upstream.on('error', () => {
    if (!res.headersSent) res.writeHead(502, { 'content-type': 'text/plain' });
    res.end('komari backend is not running');
  });
  req.pipe(upstream);
}

function proxyUpgrade(req, socket, head) {
  const upstream = httpRequest({
    host: '127.0.0.1',
    port: backendPort,
    method: req.method,
    path: req.url,
    headers: req.headers,
  });
  upstream.on('upgrade', (up, upSocket, upHead) => {
    const lines = [`HTTP/1.1 ${up.statusCode} ${up.statusMessage}`];
    const raw = up.rawHeaders;
    for (let i = 0; i < raw.length; i += 2) lines.push(`${raw[i]}: ${raw[i + 1]}`);
    socket.write(lines.join('\r\n') + '\r\n\r\n');
    if (upHead.length > 0) socket.write(upHead);
    upSocket.pipe(socket);
    socket.pipe(upSocket);
    const close = () => {
      socket.destroy();
      upSocket.destroy();
    };
    socket.on('error', close);
    upSocket.on('error', close);
  });
  upstream.on('response', (up) => {
    socket.end(`HTTP/1.1 ${up.statusCode} ${up.statusMessage}\r\n\r\n`);
  });
  upstream.on('error', () => socket.destroy());
  upstream.end(head);
}

function sendStatus(res) {
  const body = JSON.stringify(
    {
      app: 'komari',
      version: '0.0.1',
      status: 'running',
      backend: 'missing',
      message:
        'The Komari Go backend was not compiled into this deployment. ' +
        'Compute builds with a JS package manager and has no Go toolchain; see scripts/build.mjs.',
    },
    null,
    2,
  );
  res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
  res.end(body);
}

const server = createServer((req, res) => {
  if (backend) proxyRequest(req, res);
  else sendStatus(res);
});
server.on('upgrade', (req, socket, head) => {
  if (backend) proxyUpgrade(req, socket, head);
  else socket.destroy();
});

server.listen(port, host, () => {
  console.log(`komari service listening on ${host}:${port}`);
});
