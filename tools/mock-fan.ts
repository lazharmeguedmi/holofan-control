/// <reference types="node" />
// Run a fake hologram fan on this PC so the phone app can be tested without hardware.
//
//   npm run mock-fan -- legacy          (or: f1http, sseries, circle)
//
// Then, in the app: Settings -> Fan address = this PC's IP address.
// The F1 family normally uses port 80; the mock uses 8080 so it needs no admin rights.

import os from 'node:os';
import { FanSimulator } from '../src/sim/simulator';
import { FamilyId } from '../src/protocols/types';
import { serveSimulator } from './nodeTransport';

const family = (process.argv[2] ?? 'legacy') as FamilyId;
if (!['legacy', 'f1http', 'sseries', 'circle'].includes(family)) {
  console.error('Usage: npm run mock-fan -- <legacy|f1http|sseries|circle>');
  process.exit(1);
}

const sim = new FanSimulator(family, { f1http: 8080 });
let seen = 0;
sim.subscribe(() => {
  for (; seen < sim.state.log.length; seen++) console.log(`  fan <- ${sim.state.log[seen]}`);
});

serveSimulator(sim).then(
  () => {
    const ips = Object.values(os.networkInterfaces())
      .flat()
      .filter((i) => i && i.family === 'IPv4' && !i.internal)
      .map((i) => i!.address);
    console.log(`Mock ${family} fan listening on port(s) ${sim.listenPorts().join(', ')}`);
    console.log(`Point the app at one of: ${ips.join(', ') || '127.0.0.1'}  (Ctrl+C to stop)`);
  },
  (e) => {
    console.error(`Could not start: ${e.message}`);
    process.exit(1);
  },
);
