const env = process.env;

export const config = {
  app: 'http://localhost:4010',
  api: 'http://localhost:4000',
  video: 'http://localhost:8889',
  operatorKey: env.OPERATOR_KEY ?? 'flytbase-ops',
  port: Number(env.QA_PORT ?? 4200),
  channel: env.QA_CHANNEL ?? 'chrome',
  steps: Number(env.QA_STEPS ?? 14),
  /** How long the screens are given to agree with what happened before it counts. */
  settleMs: Number(env.QA_SETTLE_MS ?? 9000),
  /** The drones the robots' incidents include. Only the second is ever flown. */
  drones: ['drone-1', 'drone-2'],
  flyer: 'drone-2',
};
