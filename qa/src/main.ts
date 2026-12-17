import { config } from './config.js';
import { startProxy } from './proxy.js';
import { Runner } from './runner.js';
import { startServer } from './server.js';

if (process.env.QA_PROXY === '1') {
  const at = (value: string): [string, number] => {
    const [host, port] = value.split(':');
    return [host, Number(port)];
  };
  startProxy({ frontend: at(process.env.QA_FRONTEND ?? 'frontend:80'), backend: ['backend', 4000], video: 'video' });
}

const runner = new Runner();
startServer(runner, config.port);
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => void runner.landDrone().finally(() => process.exit(0)));
}
await runner.start();
