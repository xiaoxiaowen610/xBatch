// An encoder can also supply a precomputed embedding per document, in input order.
// No text leaves the device in the default implementation.
export type TextVector = ReadonlyMap<string, number>;
export type Vectorizer = (documents: readonly string[]) => TextVector[];

function tokens(document: string) {
  const terms: string[] = [];
  for (const part of document.match(/[a-z][a-z0-9+#]*|[\p{Script=Han}]+/gu) ?? []) {
    if (part.length < 2 || /^(the|with|of|how|to|an|and|for|from|by|you|in|new|is|on|it|or|as|we|can|are)$/.test(part)) continue;
    if (/^[a-z]/.test(part)) terms.push(part);
    else {
      // Overlapping bigrams work on Chinese headlines without a segmentation library.
      for (let i = 1; i < part.length; i++) terms.push(part.slice(i - 1, i + 1));
    }
  }
  return terms;
}

export const tfIdf: Vectorizer = documents => {
  const frequency = new Map<string, number>();
  const vectors = documents.map(text => {
    const counts = new Map<string, number>();
    for (const term of tokens(text)) counts.set(term, (counts.get(term) || 0) + 1);
    for (const term of counts.keys()) frequency.set(term, (frequency.get(term) || 0) + 1);
    return counts;
  });
  for (const vector of vectors) {
    for (const [term, count] of vector) {
      const idf = 1 + Math.log((documents.length + 1) / (frequency.get(term)! + 1));
      vector.set(term, (1 + Math.log(count)) * idf);
    }
  }
  return vectors;
};

export function similarityIndex(texts: string[], encode: Vectorizer = tfIdf) {
  const vectors = encode(texts);
  const lengths = vectors.map(vector => {
    let sum = 0;
    for (const n of vector.values()) sum += n * n;
    return Math.sqrt(sum);
  });
  return (i: number, j: number) => {
    if (!lengths[i] || !lengths[j]) return 0;
    let a = vectors[i], b = vectors[j];
    if (a.size > b.size) [a, b] = [b, a];
    let dot = 0;
    for (const [term, n] of a) dot += n * (b.get(term) || 0);
    return Math.max(0, Math.min(1, dot / (lengths[i] * lengths[j])));
  };
}
