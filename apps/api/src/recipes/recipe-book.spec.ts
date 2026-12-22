import {
  type BookItem,
  RecipeBook,
  type RecipeLineRow,
  type RecipeRow,
} from './recipe-book.js';

const recipe = (id: string, over: Partial<RecipeRow>): RecipeRow =>
  ({
    id,
    tenant_id: 't',
    lineage_id: `lineage-${id}`,
    version: 1,
    kind: 'dish',
    menu_item_id: null,
    variant_id: null,
    modifier_option_id: null,
    item_id: null,
    name: id,
    status: 'active',
    multiplier: null,
    yield_quantity: '1.000',
    yield_entered: null,
    yield_unit: null,
    loss_pct: '0.00',
    made_to_order: false,
    note: null,
    created_by: null,
    created_at: new Date(),
    updated_by: null,
    updated_at: new Date(),
    ...over,
  }) as RecipeRow;

let position = 0;
const line = (
  recipeId: string,
  itemId: string,
  quantity: number,
  over: Partial<RecipeLineRow> = {},
): RecipeLineRow => ({
  id: `${recipeId}-${itemId}`,
  tenant_id: 't',
  recipe_id: recipeId,
  position: position++,
  item_id: itemId,
  quantity: quantity.toFixed(3),
  entered_quantity: quantity.toFixed(3),
  entered_unit: 'g',
  wastage_pct: '0.00',
  optional: false,
  ...over,
});

const items = new Map<string, BookItem>(
  ['onion', 'oil', 'bran', 'paneer', 'gravy', 'paste'].map((id) => [
    id,
    { id, name: id, baseUnit: 'g', type: 'raw', status: 'active' },
  ]),
);
const prices = new Map([
  ['onion', 3],
  ['oil', 15],
  ['bran', 20],
  ['paneer', 40],
]);
const needsOf = (book: RecipeBook, id: string, wanted: number) =>
  Object.fromEntries(
    book
      .explode(book.byId.get(id)!, wanted)
      .needs.map((n) => [n.itemId, n.milli / 1000]),
  );

describe('RecipeBook', () => {
  const curry = recipe('curry', {
    menu_item_id: 'm1',
    yield_quantity: '4.000',
  });
  const half = recipe('half', {
    menu_item_id: 'm1',
    variant_id: 'v-half',
    multiplier: '0.500',
  });
  const gravy = recipe('gravy', {
    kind: 'preparation',
    item_id: 'gravy',
    yield_quantity: '1000.000',
    loss_pct: '20.00',
  });
  const lines = [
    line('curry', 'paneer', 800),
    line('curry', 'onion', 400, { wastage_pct: '20.00' }),
    line('curry', 'gravy', 400),
    line('curry', 'oil', 5, { optional: true }),
    line('gravy', 'onion', 1000),
    line('gravy', 'oil', 100),
  ];

  it('takes one portion of a recipe that makes several, with trim loss', () => {
    const book = new RecipeBook([curry, gravy], lines, items);
    expect(needsOf(book, 'curry', 1)).toEqual({
      paneer: 200,
      onion: 125,
      gravy: 100,
    });
    expect(needsOf(book, 'curry', 3).paneer).toBe(600);
  });

  it('uses the recipe of the item for a size, and a multiple of it', () => {
    const book = new RecipeBook([curry, half, gravy], lines, items);
    expect(book.dish('m1', 'v-full')).toBe(curry);
    expect(book.dish('m1', 'v-half')).toBe(half);
    expect(book.dish('m2', null)).toBeUndefined();
    expect(needsOf(book, 'half', 2)).toEqual({
      paneer: 200,
      onion: 125,
      gravy: 100,
    });
  });

  it('breaks a preparation made to order into its raw ingredients', () => {
    const book = new RecipeBook(
      [curry, { ...gravy, made_to_order: true }],
      lines,
      items,
    );
    // 100 g of gravy is an eighth of a batch that gives 800 g.
    expect(needsOf(book, 'curry', 1)).toEqual({
      paneer: 200,
      onion: 250,
      oil: 12.5,
    });
  });

  it('takes the substitute in its ratio and says what it replaces', () => {
    const book = new RecipeBook(
      [{ ...gravy, made_to_order: false }],
      lines,
      items,
      new Map([['oil', { substituteItemId: 'bran', ratio: 1.1 }]]),
    );
    const { needs } = book.explode(book.byId.get('gravy')!, 800);
    expect(needs).toEqual([
      { itemId: 'onion', milli: 1_000_000, insteadOf: undefined },
      { itemId: 'bran', milli: 110_000, insteadOf: 'oil' },
    ]);
  });

  it('costs a portion from the batch, the yield and the cooking loss', () => {
    const book = new RecipeBook(
      [curry, half, gravy],
      lines,
      items,
      undefined,
      prices,
    );
    const made = book.cost(gravy);
    // Rs 30 of onion and Rs 15 of oil give 800 g.
    expect(made.batch).toBe(4500);
    expect(made.perUnit).toBeCloseTo(5.625);
    const cost = book.cost(curry);
    // 800 g paneer + 500 g onion + 400 g gravy, for 4 portions.
    expect(cost.batch).toBeCloseTo(32000 + 1500 + 2250);
    expect(cost.perUnit).toBeCloseTo(8937.5);
    expect(cost.complete).toBe(true);
    expect([...cost.items].sort()).toEqual(['oil', 'onion', 'paneer']);
    expect(book.cost(half).perUnit).toBeCloseTo(4468.75);
  });

  it('marks a cost incomplete when an ingredient has no price', () => {
    const book = new RecipeBook(
      [curry, gravy],
      lines,
      items,
      undefined,
      new Map([['onion', 3]]),
    );
    const cost = book.cost(curry);
    expect(cost.complete).toBe(false);
    expect(cost.lines.find((l) => l.itemId === 'paneer')?.cost).toBeNull();
  });

  it('finds a preparation that would be made of itself', () => {
    const paste = recipe('paste', { kind: 'preparation', item_id: 'paste' });
    const book = new RecipeBook(
      [gravy, paste],
      [...lines, line('paste', 'gravy', 100)],
      items,
    );
    expect(book.circle('gravy', ['onion', 'paste'])).toEqual([
      'paste',
      'gravy',
    ]);
    expect(book.circle('gravy', ['onion', 'oil'])).toBeUndefined();
  });
});
