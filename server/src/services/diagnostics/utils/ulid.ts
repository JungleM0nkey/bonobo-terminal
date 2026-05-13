// Monotonic ULID generator (Crockford base32, 26 chars).
// Same timestamp → increments the random suffix so IDs sort by call order.

const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

let lastTs = -1;
const lastRand = new Uint8Array(10);

function encode(num: bigint, length: number): string {
  let out = "";
  for (let i = length - 1; i >= 0; i--) {
    out = CROCKFORD[Number(num & 31n)] + out;
    num >>= 5n;
  }
  return out;
}

function incrementRand(): void {
  for (let i = 9; i >= 0; i--) {
    if (lastRand[i] < 0xff) {
      lastRand[i]++;
      return;
    }
    lastRand[i] = 0;
  }
}

export function ulid(now: number = Date.now()): string {
  const ts = BigInt(now);
  const tsPart = encode(ts, 10);

  if (now === lastTs) {
    incrementRand();
  } else {
    lastTs = now;
    crypto.getRandomValues(lastRand);
  }

  let rand = 0n;
  for (const b of lastRand) rand = (rand << 8n) | BigInt(b);
  const randPart = encode(rand, 16);

  return tsPart + randPart;
}
