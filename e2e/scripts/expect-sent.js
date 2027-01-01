// Compares what the fake server received with EXPECTED, a JSON list with the fields that matter.
// A missing and an extra message both fail.
const matches = (actual, wanted) => {
  if (typeof wanted !== 'object') return actual === wanted;
  if (Array.isArray(wanted) && actual.length !== wanted.length) return false;
  return Object.keys(wanted).every(key => matches(actual[key], wanted[key]));
};

const expected = JSON.parse(EXPECTED);
const sent = JSON.parse(http.get(`http://localhost:3998/sent?count=${expected.length}`).body);

if (!matches(sent, expected)) {
  throw new Error(`Expected ${EXPECTED} but the server received ${JSON.stringify(sent)}`);
}
