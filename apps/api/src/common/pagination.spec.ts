import { paginated, paginationQuery, toLimitOffset } from './pagination.js';

const schema = paginationQuery(['name', 'createdAt'], {
  field: 'createdAt',
  direction: 'desc',
});

describe('paginationQuery', () => {
  it('applies defaults', () => {
    expect(schema.parse({})).toEqual({
      page: 1,
      pageSize: 20,
      sort: { field: 'createdAt', direction: 'desc' },
    });
  });

  it('reads values from query strings', () => {
    expect(
      schema.parse({ page: '3', pageSize: '50', sort: 'name:asc' }),
    ).toEqual({
      page: 3,
      pageSize: 50,
      sort: { field: 'name', direction: 'asc' },
    });
    expect(schema.parse({ sort: 'name' }).sort).toEqual({
      field: 'name',
      direction: 'asc',
    });
  });

  it('rejects out-of-range pages and sizes', () => {
    expect(schema.safeParse({ page: '0' }).success).toBe(false);
    expect(schema.safeParse({ pageSize: '101' }).success).toBe(false);
    expect(schema.safeParse({ pageSize: 'abc' }).success).toBe(false);
  });

  it('rejects sort fields that are not on the allow-list', () => {
    expect(schema.safeParse({ sort: 'password:asc' }).success).toBe(false);
    expect(schema.safeParse({ sort: 'name:sideways' }).success).toBe(false);
    expect(schema.safeParse({ sort: 'name:asc:extra' }).success).toBe(false);
  });
});

describe('paginated', () => {
  it('builds the list response with total pages', () => {
    expect(paginated(['a', 'b'], 45, { page: 2, pageSize: 20 })).toEqual({
      data: ['a', 'b'],
      meta: { page: 2, pageSize: 20, total: 45, totalPages: 3 },
    });
    expect(paginated([], 0, { page: 1, pageSize: 20 }).meta.totalPages).toBe(0);
  });

  it('converts a page to limit and offset', () => {
    expect(toLimitOffset({ page: 3, pageSize: 20 })).toEqual({
      limit: 20,
      offset: 40,
    });
  });
});
