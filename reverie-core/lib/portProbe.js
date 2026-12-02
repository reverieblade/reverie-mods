"use strict";
// Whether something listens on a local TCP port. Run as its own process (the launcher helper is
// synchronous): `node portProbe.js <port>` exits 0 when a connection is accepted, 1 when not.
// `listening(port)` runs it and returns true or false.

const path = require("path");

function listening(port) {
  const number = Number(port);
  if (!Number.isInteger(number) || number < 1 || number > 65535) return false;
  const { spawnSync } = require("child_process");
  const out = spawnSync(process.execPath, [path.join(__dirname, "portProbe.js"), String(number)], { timeout: 5000, windowsHide: true });
  return out.status === 0;
}

module.exports = { listening };

if (require.main === module) {
  const net = require("net");
  const socket = net.connect({ host: "127.0.0.1", port: Number(process.argv[2]) });
  const done = (code) => { socket.destroy(); process.exit(code); };
  socket.setTimeout(1500, () => done(1));
  socket.on("connect", () => done(0));
  socket.on("error", () => done(1));
}
