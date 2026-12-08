export function generateNineDigitNumericId() {
  const max = 0x100000000;
  const range = 900000000;
  const ceiling = Math.floor(max / range) * range;
  let value;
  do {
    value = crypto.getRandomValues(new Uint32Array(1))[0];
  } while (value >= ceiling);
  return String(100000000 + (value % range));
}
