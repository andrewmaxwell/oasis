import {readFile} from 'node:fs/promises';
import {expect, test, type Page} from '@playwright/test';
import {mockSupabase, signIn} from './fixtures/supabaseMock.ts';
import {DELIVERER_ID} from './fixtures/database.ts';

/**
 * Export hands staff a CSV that Excel opens as-is. What has to hold for that, and what
 * these pin: a UTF-8 BOM (or Excel mangles every non-Latin name), CRLF rows, quoting
 * around commas and quotes, formula-looking cells neutralised, readable text where the
 * page shows a chip, and the rows the user is looking at — filtered and in order.
 */

const BOM = '﻿';

const exportCsv = async (page: Page, button = 'Export') => {
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', {name: button}).click(),
  ]);
  const text = (await readFile((await download.path())!)).toString('utf8');
  return {name: download.suggestedFilename(), text};
};

const lines = (text: string) => text.slice(BOM.length).split('\r\n');

test('the families export is what the table shows, safe for Excel', async ({
  page,
}) => {
  const {db} = await mockSupabase(page);
  db.parent.push({
    id: 'parent-tricky',
    first_name: 'Zoë',
    last_name: 'Nguyễn',
    address: '9 "Old" Mill Rd, Apt 2',
    city: '=HYPERLINK("http://evil.example")',
    zip: '62701',
    phone_number: '555-0122',
    country_of_origin: 'Vietnam',
    rough_family_income: 18000,
    deliverer_id: DELIVERER_ID,
    is_active: false,
    is_deleted: false,
    notes: null,
  });
  await signIn(page);
  await page.goto('/oasis/#/parents');
  await expect(page.getByRole('link', {name: 'Zoë Nguyễn'})).toBeVisible();

  const {name, text} = await exportCsv(page);
  expect(name).toMatch(/^Parents \d{4}-\d{2}-\d{2}\.csv$/);
  expect(text.startsWith(BOM)).toBe(true);
  expect(text).not.toMatch(/[^\r]\n/);
  expect(lines(text)).toEqual([
    'Active,Name,Address,City,Zip,Phone,Kids,Deliverer,Quantities',
    'Active,Amara Okafor,120 Maple St,Springfield,62704,555-0111,1,Rosa Delgado,50 of size 3',
    // Inactive sorts last; the address is quoted with its quotes doubled; the formula
    // is prefixed with an apostrophe so Excel shows it as text instead of running it.
    `Inactive,Zoë Nguyễn,"9 ""Old"" Mill Rd, Apt 2","'=HYPERLINK(""http://evil.example"")",62701,555-0122,0,Rosa Delgado,None`,
  ]);

  // The search box narrows the export the same way it narrows the table.
  await page.getByPlaceholder('Search...').fill('Nguyễn');
  await expect(page.getByRole('link', {name: 'Amara Okafor'})).toBeHidden();
  const filtered = lines((await exportCsv(page)).text);
  expect(filtered).toHaveLength(2);
  expect(filtered[1]).toMatch(/^Inactive,Zoë Nguyễn,/);
});

test('kids, deliverers, and orders export with their own columns', async ({
  page,
}) => {
  const {db} = await mockSupabase(page);
  db.order_record.push({
    id: 'order-1',
    date_of_order: '2026-11-01',
    date_of_pickup: '2026-11-05',
    notes: 'Pickup at, the church',
    is_deleted: false,
  });
  await signIn(page);

  await page.goto('/oasis/#/kids');
  await expect(page.getByRole('link', {name: 'Chidi Okafor'})).toBeVisible();
  expect(lines((await exportCsv(page)).text)).toEqual([
    'Active,Name,Gender,Birth Date,Diaper Size,Parent,Notes',
    'Active,Chidi Okafor,M,2024-03-02,3,Amara Okafor,',
  ]);

  await page.goto('/oasis/#/deliverers');
  await expect(page.getByRole('link', {name: 'Rosa Delgado'})).toBeVisible();
  expect(lines((await exportCsv(page)).text)).toEqual([
    'Active,Name,Email,Phone Number',
    'Active,Rosa Delgado,rosa@example.org,555-0100',
  ]);

  await page.goto('/oasis/#/orders');
  await expect(page.getByRole('link', {name: '2026-11-01'})).toBeVisible();
  expect(lines((await exportCsv(page)).text)).toEqual([
    'Date of Order,Pickup,Notes',
    '2026-11-01,2026-11-05,"Pickup at, the church"',
  ]);
});

test('admins can export the users list', async ({page}) => {
  const mock = await mockSupabase(page, {accessLevel: 'admin'});
  mock.users.push({
    id: '44444444-4444-4444-8444-444444444444',
    email: 'volunteer@example.org',
    user_metadata: {name: 'Pat Volunteer'},
    app_metadata: {access_level: 'readWrite'},
  });
  await signIn(page);
  await expect(page.getByText('Manage Users')).toBeVisible();
  await page.goto('/oasis/#/users');
  await expect(page.getByRole('link', {name: 'Pat Volunteer'})).toBeVisible();

  const exported = lines((await exportCsv(page)).text);
  expect(exported[0]).toBe('Name,Email,Access Level,Notes');
  expect(exported).toContain('Pat Volunteer,volunteer@example.org,Read+Write,');
});

test('read-only accounts get no Export button', async ({page}) => {
  await mockSupabase(page, {accessLevel: 'readOnly'});
  await signIn(page);
  await page.goto('/oasis/#/parents');
  await expect(page.getByRole('link', {name: 'Amara Okafor'})).toBeVisible();
  await expect(page.getByRole('button', {name: 'Export'})).toHaveCount(0);
});

test.describe('on a phone', () => {
  test.use({
    viewport: {width: 390, height: 844},
    isMobile: true,
    hasTouch: true,
  });

  test('the export still has every column, not just the two on screen', async ({
    page,
  }) => {
    await mockSupabase(page);
    await signIn(page);
    await page.goto('/oasis/#/parents');
    await expect(page.getByRole('link', {name: 'Amara Okafor'})).toBeVisible();
    await expect(page.getByText('City', {exact: true})).toBeHidden();

    const exported = lines((await exportCsv(page)).text);
    expect(exported[0]).toBe(
      'Active,Name,Address,City,Zip,Phone,Kids,Deliverer,Quantities',
    );
    // The icon-only button still fits beside the search box.
    const box = (await page
      .getByRole('button', {name: 'Export'})
      .boundingBox())!;
    expect(box.x + box.width).toBeLessThanOrEqual(390);
  });
});
