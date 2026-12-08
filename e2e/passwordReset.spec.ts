import {expect, test} from '@playwright/test';
import {mockSupabase, signIn} from './fixtures/supabaseMock.ts';

/**
 * An admin can send a locked-out user a password-recovery email from that user's page.
 * The two things that matter are who it goes to (the user on the page, not the admin
 * clicking) and where the link lands (this app, so the recovery fragment reaches
 * /changePassword).
 */
test('admin sends a password reset email from the user page', async ({
  page,
}) => {
  const mock = await mockSupabase(page, {accessLevel: 'admin'});
  const userId = '44444444-4444-4444-8444-444444444444';
  mock.users.push({
    id: userId,
    email: 'volunteer@example.org',
    user_metadata: {name: 'Pat Volunteer'},
    app_metadata: {access_level: 'readWrite'},
  });

  await signIn(page);
  await expect(page.getByText('Manage Users')).toBeVisible();
  await page.goto(`/oasis/#/user/${userId}`);

  await page.getByRole('button', {name: 'Send password reset email'}).click();
  // Nothing is sent until the confirm dialog says so.
  expect(mock.passwordResets).toEqual([]);
  await page.getByRole('button', {name: 'Send', exact: true}).click();

  await expect(
    page.getByText('Password reset email sent to volunteer@example.org'),
  ).toBeVisible();
  expect(mock.passwordResets).toEqual([
    {
      email: 'volunteer@example.org',
      redirectTo: 'http://localhost:5174/oasis/',
    },
  ]);
});
