/**
 * Local Playwright server helper.
 *
 * The config asks the OS for a free port (port 0) instead of using a fixed
 * port. A fixed port could already hold `wrangler pages dev .` from the source
 * tree, and the suite would then test source files instead of the built site.
 */

import net from 'node:net';

/** Ask the OS for a free port on the loopback interface. */
export function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close((error) => (error ? reject(error) : resolve(port)));
    });
  });
}
