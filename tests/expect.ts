import assert from 'node:assert/strict';

/** Mini "expect" sobre node:assert para que las pruebas se lean de forma natural. */
export function expect(actual: unknown) {
  const matchers = {
    toBe: (expected: unknown) => assert.equal(actual, expected),
    toEqual: (expected: unknown) => assert.deepEqual(actual, expected),
    toContain: (item: unknown) => assert.ok((actual as string | unknown[]).includes(item as never), `Se esperaba que ${JSON.stringify(actual)} contenga ${JSON.stringify(item)}`),
    toBeGreaterThan: (n: number) => assert.ok((actual as number) > n, `${String(actual)} > ${n}`),
    toBeGreaterThanOrEqual: (n: number) => assert.ok((actual as number) >= n, `${String(actual)} >= ${n}`),
    toBeLessThanOrEqual: (n: number) => assert.ok((actual as number) <= n, `${String(actual)} <= ${n}`),
    toBeNull: () => assert.equal(actual, null),
    toHaveLength: (n: number) => assert.equal((actual as unknown[]).length, n),
    toMatchObject: (subset: Record<string, unknown>) => {
      for (const [k, v] of Object.entries(subset)) assert.deepEqual((actual as Record<string, unknown>)[k], v);
    },
  };
  return {
    ...matchers,
    not: {
      toContain: (item: unknown) => assert.ok(!(actual as string | unknown[]).includes(item as never), `No se esperaba ${JSON.stringify(item)}`),
      toBe: (expected: unknown) => assert.notEqual(actual, expected),
    },
  };
}
