/**
 * The columns an export should carry: every column, in table order, except the ones the
 * user hid by hand. Deliberately *not* the grid's notion of visible — below `sm` a table
 * hides all but a couple of columns to fit a phone, and an export made there should be
 * the same file as one made on a laptop, not a two-column stub.
 */
export const exportFields = (
  columns: readonly {field: string}[],
  hiddenByUser: Readonly<Record<string, boolean>>,
) => columns.map((c) => c.field).filter((f) => hiddenByUser[f] !== false);
