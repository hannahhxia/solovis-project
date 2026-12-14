// One initializer in its own process. It builds its database, reports ready, and
// waits for the go file before publishing.
import { existsSync, writeFileSync } from 'node:fs';
import { initializeDatabase } from '../../apps/api/src/persistence/initialize.ts';
import { generateSeed } from '../../apps/api/src/persistence/seed/generate.ts';

const [target = '', ready = '', go = ''] = process.argv.slice(2);
const pause = new Int32Array(new SharedArrayBuffer(4));
try {
  initializeDatabase({
    target,
    manifest: generateSeed('demo').manifest,
    hooks: {
      beforePublish: () => {
        writeFileSync(ready, '');
        const deadline = performance.now() + 20_000;
        while (!existsSync(go)) {
          if (performance.now() >= deadline) throw new Error('publication barrier timed out');
          Atomics.wait(pause, 0, 0, 10);
        }
      },
    },
  });
  process.stdout.write('published');
} catch (error) {
  process.stdout.write(error instanceof Error ? `${error.name}: ${error.message}` : 'unknown');
  process.exitCode = 1;
}
