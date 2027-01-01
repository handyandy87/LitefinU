// serve.py on a free port, for the test files: Litefin's built page with the overrides.
import { spawn } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

export function freePort() {
    return new Promise((resolve) => {
        const s = net.createServer().listen(0, '127.0.0.1', () => {
            const port = s.address().port;
            s.close(() => resolve(port));
        });
    });
}

// The server's process, for the caller to kill, and its address once it answers. Throws when it
// hasn't answered in 50 tries.
export async function startPageServer(dist) {
    const port = await freePort();
    const serve = spawn('python3', [path.join(here, '..', 'serve.py'), '--dist', dist, '--port', String(port), '--host', '127.0.0.1'], { stdio: 'ignore' });
    const url = 'http://127.0.0.1:' + port + '/';
    for (let i = 0; i < 50; i++) {
        try {
            const res = await fetch(url, { signal: AbortSignal.timeout(2000) });
            await res.arrayBuffer();
            if (res.ok) {
                return { serve, url };
            }
        } catch (e) {}
        await new Promise((r) => setTimeout(r, 200));
    }
    serve.kill();
    throw new Error('serve.py did not answer at ' + url);
}
