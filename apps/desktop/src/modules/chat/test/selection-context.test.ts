import { expect, it } from 'vitest';
import { selectionContext } from '@dela-agent/platform/protocol/selection';

it('limits each neighboring side to 1000 characters and the complete context to 2000', () => {
  const full = selectionContext('a'.repeat(8000), 'quote', 'b'.repeat(8000));
  expect(full).toEqual({
    before: 'a'.repeat(997),
    quote: 'quote',
    after: 'b'.repeat(998),
    truncated: false,
  });
  const long = selectionContext('a'.repeat(8000), 'q'.repeat(8000), 'b'.repeat(8000));
  expect(long.before.length + long.quote.length + long.after.length).toBe(2000);
  expect(long.quote.length).toBe(2000);
  expect(selectionContext('before', 'q'.repeat(2001), 'after')).toEqual({
    quote: 'q'.repeat(2000),
    before: '',
    after: '',
    truncated: true,
  });
});

it('keeps available neighboring text near the start or end of a document', () => {
  expect(selectionContext('', 'quote', 'after')).toEqual({
    before: '',
    quote: 'quote',
    after: 'after',
    truncated: false,
  });
  expect(selectionContext('before', 'q'.repeat(1999), '')).toEqual({
    before: 'e',
    quote: 'q'.repeat(1999),
    after: '',
    truncated: false,
  });
});
