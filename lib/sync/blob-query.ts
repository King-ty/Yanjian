// Only the number of aliases affects the document. Repository names and
// immutable object IDs are variables, never user input in GraphQL syntax.
export const MAX_BLOBS = 80;
export function blobQuery(size: number) {
  if (!Number.isInteger(size) || size < 1 || size > MAX_BLOBS)
    throw new RangeError('blob count');
  const positions = Array.from({ length: size }, (_, idx) => idx);
  const variables = positions.map((i) => '$oid' + i + ':GitObjectID!').join(',');
  const fields = positions
    .map(
      (i) =>
        'b' +
        i +
        ':object(oid:$oid' +
        i +
        '){...on Blob{oid byteSize isTruncated text}}',
    )
    .join(' ');
  return (
    'query ReadBlobs($owner:String!,$name:String!,' +
    variables +
    '){repository(owner:$owner,name:$name){' +
    fields +
    '}}'
  );
}
