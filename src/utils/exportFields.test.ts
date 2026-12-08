import {describe, expect, it} from 'vitest';
import {exportFields} from './exportFields.ts';

const columns = [{field: 'is_active'}, {field: 'name'}, {field: 'zip'}];

describe('exportFields', () => {
  it('keeps every column, in order, when nothing is hidden', () => {
    expect(exportFields(columns, {})).toEqual(['is_active', 'name', 'zip']);
  });

  it('drops only the columns the user switched off', () => {
    expect(exportFields(columns, {zip: false, name: true})).toEqual([
      'is_active',
      'name',
    ]);
  });
});
