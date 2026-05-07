// crypto.randomUUID is gated to Secure Contexts (HTTPS / localhost / 127.0.0.1).
// The dev server binds to a LAN IP for WireGuard access, which Chrome treats
// as insecure — so without this polyfill every UUID call (conversation + message
// ids) throws and chat sends silently vanish. crypto.getRandomValues is always
// available, so we use it to build an RFC 4122 v4 UUID.
if (typeof crypto !== "undefined" && typeof crypto.randomUUID !== "function") {
  const bytesToHex = (bytes: Uint8Array, start: number, end: number): string => {
    let out = "";
    for (let i = start; i < end; i++) out += bytes[i].toString(16).padStart(2, "0");
    return out;
  };
  (crypto as Crypto & { randomUUID: () => `${string}-${string}-${string}-${string}-${string}` }).randomUUID = () => {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    return `${bytesToHex(bytes, 0, 4)}-${bytesToHex(bytes, 4, 6)}-${bytesToHex(bytes, 6, 8)}-${bytesToHex(bytes, 8, 10)}-${bytesToHex(bytes, 10, 16)}` as `${string}-${string}-${string}-${string}-${string}`;
  };
}
