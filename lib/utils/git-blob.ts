export async function gitBlobSha(text: string): Promise<string> {
  const body = new TextEncoder().encode(text);
  const header = new TextEncoder().encode('blob ' + body.byteLength + '\0');
  const full = new Uint8Array(header.byteLength + body.byteLength);
  full.set(header, 0);
  full.set(body, header.byteLength);
  const digest = await crypto.subtle.digest('SHA-1', full);
  return Array.from(new Uint8Array(digest), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('');
}
