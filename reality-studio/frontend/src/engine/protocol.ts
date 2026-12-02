/** Binary framing shared with backend/app/protocol.py: uint32 LE header length | JSON header | payload. */
const enc = new TextEncoder()
const dec = new TextDecoder()

export function pack(header: object, payload?: Uint8Array): ArrayBuffer {
  const h = enc.encode(JSON.stringify(header))
  const out = new Uint8Array(4 + h.length + (payload?.length ?? 0))
  new DataView(out.buffer).setUint32(0, h.length, true)
  out.set(h, 4)
  if (payload) out.set(payload, 4 + h.length)
  return out.buffer
}

export function unpack<T = Record<string, unknown>>(buf: ArrayBuffer): { header: T; payload: Uint8Array } {
  const n = new DataView(buf).getUint32(0, true)
  const header = JSON.parse(dec.decode(new Uint8Array(buf, 4, n))) as T
  return { header, payload: new Uint8Array(buf, 4 + n) }
}
