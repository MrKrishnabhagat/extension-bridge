// Native messaging frames: 4-byte little-endian length, then JSON.
export function encode(msg) {
  const body = Buffer.from(JSON.stringify(msg));
  const head = Buffer.alloc(4);
  head.writeUInt32LE(body.length);
  return Buffer.concat([head, body]);
}
export function frameReader(onMessage, max = 64 * 1024 * 1024) {
  let chunks = [], size = 0;
  return (chunk) => {
    chunks.push(chunk); size += chunk.length;
    while (size >= 4) {
      if (chunks[0].length < 4) chunks = [Buffer.concat(chunks)];
      const len = chunks[0].readUInt32LE(0);
      if (len > max) throw new Error('frame too large');
      if (size < len + 4) return;
      const buf = chunks.length > 1 ? Buffer.concat(chunks) : chunks[0];
      const rest = buf.subarray(len + 4);
      chunks = rest.length ? [rest] : []; size = rest.length;
      onMessage(JSON.parse(buf.subarray(4, len + 4).toString()));
    }
  };
}
/** Newline-delimited JSON. */
export function lineReader(onMessage, onBad = () => {}, max = 64 * 1024 * 1024) {
  let parts = [], size = 0;
  return (chunk) => {
    let s = chunk.toString();
    let i;
    while ((i = s.indexOf('\n')) >= 0) {
      const line = parts.join('') + s.slice(0, i);
      parts = []; size = 0; s = s.slice(i + 1);
      if (!line.trim()) continue;
      let m; try { m = JSON.parse(line); } catch (e) { onBad(e); continue; }
      onMessage(m);
    }
    if (s) { parts.push(s); size += s.length; if (size > max) { parts = []; size = 0; onBad(new Error('line too long')); } }
  };
}
