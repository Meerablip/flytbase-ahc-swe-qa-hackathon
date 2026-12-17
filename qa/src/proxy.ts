// The app is addressed as localhost, both by its own settings and by the video
// server's media address. These forwards give the robots' browsers the same
// addresses a person on this computer uses.
import dgram from 'node:dgram';
import net from 'node:net';

function tcp(port: number, host: string, targetPort: number): void {
  for (const listen of ['127.0.0.1', '::1']) {
    const server = net.createServer((client) => {
      const upstream = net.connect(targetPort, host);
      client.pipe(upstream).pipe(client);
      client.on('error', () => upstream.destroy());
      upstream.on('error', () => client.destroy());
    });
    server.on('error', (e) => console.warn(`[proxy] ${listen}:${port} ${e.message}`));
    server.listen(port, listen);
  }
}

function udp(port: number, host: string, targetPort: number): void {
  const server = dgram.createSocket('udp4');
  const clients = new Map<string, dgram.Socket>();
  server.on('message', (message, from) => {
    const key = `${from.address}:${from.port}`;
    let upstream = clients.get(key);
    if (!upstream) {
      upstream = dgram.createSocket('udp4');
      upstream.on('message', (reply) => server.send(reply, from.port, from.address));
      upstream.on('error', () => clients.delete(key));
      clients.set(key, upstream);
      // Forget a media path that has gone quiet.
      let idle = setTimeout(() => undefined, 0);
      const touch = () => {
        clearTimeout(idle);
        idle = setTimeout(() => {
          upstream?.close();
          clients.delete(key);
        }, 30_000);
      };
      upstream.on('message', touch);
      touch();
    }
    upstream.send(message, targetPort, host);
  });
  server.bind(port, '127.0.0.1');
}

export interface Targets {
  frontend: [string, number];
  backend: [string, number];
  video: string;
}

/** Outside Docker the app is already on localhost and nothing needs forwarding. */
export function startProxy(targets: Targets | null): void {
  if (!targets) return;
  tcp(4010, ...targets.frontend);
  tcp(4000, ...targets.backend);
  tcp(8889, targets.video, 8889);
  tcp(8189, targets.video, 8189);
  udp(8189, targets.video, 8189);
}
