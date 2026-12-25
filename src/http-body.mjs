const td = new TextDecoder('utf-8', {fatal: true});

export async function boundedText(request, limit) {
  if (Number(request.headers.get('Content-Length')) > limit) throw new RangeError();
  if (!request.body) throw new SyntaxError();
  const reader = request.body.getReader(), bytes = [];
  let count = 0;
  for (;;) {
    const {value, done} = await reader.read();
    if (done) break;
    count += value.byteLength;
    if (count > limit) { await reader.cancel(); throw new RangeError(); }
    bytes.push(value);
  }
  return td.decode(await new Blob(bytes).arrayBuffer());
}
