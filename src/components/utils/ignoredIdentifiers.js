export function splitIgnoredIdentifiers(input) {
  return String(input || '').split(/[\s,;]+/).filter(Boolean);
}
