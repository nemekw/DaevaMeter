'use strict';

function pidFromNetstat(text, c) {
  let loose = 0;
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*TCP\s+(\S+)\s+(\S+)\s+\S+\s+(\d+)\s*$/i.exec(line);
    if (!m) continue;
    const local = endpoint(m[1]);
    const remote = endpoint(m[2]);
    if (!local || !remote || local.port !== c.clientPort || remote.port !== c.serverPort) continue;
    const pid = Number(m[3]);
    if (!pid) continue;
    if (remote.ip === c.serverIp && (local.ip === c.clientIp || local.ip === '0.0.0.0')) return pid;
    loose = loose || pid;
  }
  return loose;
}

function endpoint(s) {
  const i = s.lastIndexOf(':');
  if (i < 0) return null;
  const port = Number(s.slice(i + 1));
  if (!Number.isInteger(port)) return null;
  return { ip: s.slice(0, i).replace(/^\[|\]$/g, ''), port };
}

module.exports = { pidFromNetstat };
