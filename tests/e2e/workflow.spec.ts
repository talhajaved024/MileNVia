import { type Browser, expect, type Page, test } from '@playwright/test';
import { apiAs, type RoleName, stateFile, uniqueKey } from './fixtures';

/*
 * Spec §01 essential scenario, through the real UI and API:
 * CEO creates a project and a task (assignee Junior, reviewer Senior) -> Junior moves it to review ->
 * Senior approves -> progress and history reflect the committed change -> CEO archives the project.
 */
test.describe.configure({ mode: 'serial' });

const key = uniqueKey('WF');
const projectName = `Workflow ${key}`;
let projectId = '';
let taskId = '';

async function pageAs(browser: Browser, role: RoleName): Promise<Page> {
  const context = await browser.newContext({ storageState: stateFile(role) });
  return context.newPage();
}

test('CEO creates a project through the UI', async ({ browser }) => {
  const page = await pageAs(browser, 'ceo');
  await page.goto('/projects');
  await page.getByRole('button', { name: 'New project' }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Create project' });
  await dialog.getByRole('button', { name: 'Create project' }).click();
  await expect(dialog.getByText('Enter a project name.')).toBeVisible();
  await dialog.getByLabel('Name').fill(projectName);
  await dialog.getByLabel('Key').fill(key.toLowerCase());
  await expect(dialog.getByLabel('Key')).toHaveValue(key);
  await dialog.getByRole('button', { name: 'Create project' }).click();
  await expect(page.getByRole('heading', { level: 1, name: projectName })).toBeVisible();
  projectId = page.url().split('/projects/')[1]!.split(/[/?]/)[0]!;
  await expect(page.getByText('N/A complete').or(page.getByText('0% complete'))).toBeVisible();

  // Duplicate key is rejected by the server and shown inline.
  await page.goto('/projects?new=1');
  const again = page.getByRole('dialog', { name: 'Create project' });
  await again.getByLabel('Name').fill('Duplicate');
  await again.getByLabel('Key').fill(key);
  await again.getByRole('button', { name: 'Create project' }).click();
  await expect(again.getByText('This key is already used by another project.')).toBeVisible();
  await page.context().close();
});

test('CEO adds members and creates an assigned task in the UI', async ({ browser }) => {
  const page = await pageAs(browser, 'ceo');
  await page.goto(`/projects/${projectId}`);
  const addButton = page.getByRole('button', { name: 'Add member' });
  await addButton.click();
  const dialog = page.getByRole('dialog', { name: 'Add member' });
  for (const name of ['senior', 'junior']) {
    await dialog.getByLabel('Search people').fill(name);
    await dialog.getByRole('button', { name: `Add ${name}` }).click();
    // Contract 0.8.0: someone already staffed elsewhere (features.spec staffs the Junior) is added as a confirmed
    // shared assignment; the CEO has canShareStaff. Staffing itself is covered in staffing.spec.ts.
    const share = dialog.getByRole('button', { name: 'Confirm shared assignment' });
    const added = page.getByText(`${name} added to ${projectName}`, { exact: true }).or(page.getByText(`${name} added as a shared assignment`, { exact: true }));
    await expect(share.or(added)).toBeVisible();
    if (await share.isVisible()) await share.click();
    await expect(added).toBeVisible();
  }
  await expect(dialog.getByLabel('Search people')).toBeFocused(); // focus kept after the row disappears
  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(addButton).toBeFocused();
  await expect(page.getByRole('group', { name: '3 project members' })).toBeVisible();
  await page.getByRole('navigation', { name: 'Project views' }).getByRole('link', { name: 'List' }).click();
  await expect(page.getByText('No tasks yet')).toBeVisible();
  await page.getByRole('button', { name: 'New task' }).first().click();
  const taskDialog = page.getByRole('dialog', { name: 'New task' });
  await taskDialog.getByLabel('Title').fill('Implement login audit trail');
  await taskDialog.getByLabel('Assignee').selectOption({ label: 'junior · Junior Developer' });
  await taskDialog.getByLabel('Reviewer').selectOption({ label: 'senior · Senior Developer' });
  await taskDialog.getByRole('button', { name: 'Create task' }).click();

  // The new task opens in the deep-linkable drawer with a server-assigned number.
  const drawer = page.getByRole('dialog', { name: 'Task details' });
  await expect(drawer.getByRole('heading', { name: 'Implement login audit trail' })).toBeVisible();
  await expect(drawer.getByText(`${key}-1`)).toBeVisible();
  taskId = new URL(page.url()).searchParams.get('task')!;
  expect(taskId).toBeTruthy();
  // The modal drawer hides the page from assistive tech; close it to check the list.
  await page.keyboard.press('Escape');
  await expect(page.getByRole('table', { name: `Tasks in ${projectName}` }).getByRole('link', { name: 'Implement login audit trail' })).toBeVisible();
  await page.context().close();
});

test('Junior progresses their assigned task to review using only allowed moves', async ({ browser }) => {
  const page = await pageAs(browser, 'junior');
  await page.goto(`/projects/${projectId}/board?task=${taskId}`);
  const drawer = page.getByRole('dialog', { name: 'Task details' });
  for (const [from, to] of [['Backlog', 'To Do'], ['To Do', 'In Progress'], ['In Progress', 'In Review']] as const) {
    await drawer.getByRole('button', { name: `Status: ${from}. Change status` }).click();
    const menu = page.getByRole('menu');
    await expect(menu.getByRole('menuitem', { name: to })).toBeVisible();
    await menu.getByRole('menuitem', { name: to }).click();
    if (to !== 'In Review') await expect(drawer.getByRole('button', { name: `Status: ${to}. Change status` })).toBeVisible();
  }
  // In review only the reviewer may decide: the server returns no allowed moves for the assignee,
  // so the status is shown as a read-only chip and no review actions are offered.
  await expect(drawer.getByText('In Review', { exact: true })).toBeVisible();
  await expect(drawer.getByRole('button', { name: /Change status/ })).toHaveCount(0);
  await expect(drawer.getByRole('button', { name: 'Approve' })).toHaveCount(0);
  // Persisted: reload and the board column reflects the committed state.
  await page.keyboard.press('Escape');
  await page.reload();
  await expect(page.getByRole('region', { name: 'In Review' }).or(page.locator('section[aria-labelledby="col-review"]')).getByText('Implement login audit trail')).toBeVisible();
  await page.context().close();
});

test('Senior reviewer approves; history and progress reflect it', async ({ browser }) => {
  const page = await pageAs(browser, 'senior');
  await page.goto('/my-work');
  const reviews = page.locator('section', { has: page.getByRole('heading', { name: /^Review requests/ }) });
  await expect(reviews.getByText(`${key}-1`).filter({ visible: true })).toBeVisible();
  await reviews.locator(`a[href*="task=${taskId}"]`).click(); // earlier runs may leave same-titled tasks
  const drawer = page.getByRole('dialog', { name: 'Task details' });
  await expect(drawer.getByText('This task is waiting for your review.')).toBeVisible();
  await drawer.getByRole('button', { name: 'Approve' }).click();
  await expect(drawer.getByText('Done', { exact: true })).toBeVisible();
  await drawer.getByLabel('Add a comment').fill('Approved — nice work.');
  await drawer.getByRole('button', { name: 'Comment' }).click();
  await expect(drawer.getByText('Approved — nice work.')).toBeVisible();
  await page.context().close();

  const ceo = await apiAs('ceo');
  const task = (await ceo.call('GET', `/tasks/${taskId}`)).json;
  expect(task.state).toBe('done');
  const report = (await ceo.call('GET', `/projects/${projectId}/reports/progress`)).json;
  expect(report).toMatchObject({ total: 1, done: 1 });
});

test('stale edit shows a conflict and keeps the user text', async ({ browser }) => {
  const page = await pageAs(browser, 'ceo');
  await page.goto(`/tasks/${taskId}`);
  await page.getByRole('button', { name: 'Edit title' }).click();
  // Someone else commits a change after the user opened the editor.
  const ceo = await apiAs('ceo');
  const current = (await ceo.call('GET', `/tasks/${taskId}`)).json;
  expect((await ceo.call('PATCH', `/tasks/${taskId}`, { expectedVersion: current.version, title: 'Renamed elsewhere' })).status).toBe(200);
  await page.getByLabel('Task title', { exact: true }).fill('My concurrent rename');
  await page.getByRole('button', { name: 'Save title' }).click();
  await expect(page.getByText('Task changed by someone else', { exact: true })).toBeVisible();
  await expect(page.getByLabel('Task title', { exact: true })).toHaveValue('My concurrent rename');
  await page.context().close();
});

test('search is server-side and scoped to what the user can see', async ({ browser }) => {
  const openPalette = async (page: Page, text: string) => {
    await page.goto('/');
    await expect(page.locator('main h1')).toBeVisible();
    await page.keyboard.press('Control+k');
    const palette = page.getByRole('dialog', { name: 'Command palette' });
    await palette.getByRole('combobox').fill(text);
    return palette;
  };
  const ceo = await pageAs(browser, 'ceo');
  const palette = await openPalette(ceo, 'Renamed elsewhere');
  const hit = palette.getByRole('option', { name: new RegExp(`Renamed elsewhere.*${key}-1`) });
  await expect(hit).toBeVisible();
  await expect(palette.getByRole('status').filter({ hasText: /result/ })).toBeVisible();
  await ceo.keyboard.press('ArrowDown'); // results are keyboard navigable…
  await ceo.keyboard.press('Home');
  await hit.click(); // …and open the task in its project with the drawer
  await expect(ceo).toHaveURL(`/projects/${projectId}/list?task=${taskId}`);
  await expect(ceo.getByRole('dialog', { name: 'Task details' }).getByRole('heading', { name: 'Renamed elsewhere' })).toBeVisible();
  await ceo.context().close();

  const trainee = await pageAs(browser, 'trainee');
  const traineePalette = await openPalette(trainee, 'Renamed elsewhere');
  await expect(traineePalette.getByText('No matching commands, projects or tasks.')).toBeVisible();
  await expect(traineePalette.getByRole('option', { name: new RegExp(`${key}`) })).toHaveCount(0);
  await trainee.context().close();
});

test('Trainee cannot see the project; CEO archives it with confirmation', async ({ browser }) => {
  const trainee = await pageAs(browser, 'trainee');
  await trainee.goto(`/projects/${projectId}`);
  await expect(trainee.getByRole('heading', { name: 'Not available' })).toBeVisible();
  await expect(trainee.getByText(projectName)).toHaveCount(0);
  await trainee.goto('/projects');
  await expect(trainee.getByRole('button', { name: 'New project' })).toHaveCount(0);
  await trainee.context().close();

  const page = await pageAs(browser, 'ceo');
  await page.goto(`/projects/${projectId}`);
  const actions = page.getByRole('button', { name: 'Project actions' });
  await actions.click();
  await page.getByRole('menuitem', { name: 'Archive project' }).click();
  const confirm = page.getByRole('alertdialog', { name: `Archive ${projectName}?` });
  await confirm.getByRole('button', { name: 'Cancel' }).click();
  await expect(confirm).toHaveCount(0);
  await expect(actions).toBeFocused(); // focus restored to the menu trigger
  await actions.click();
  await page.getByRole('menuitem', { name: 'Archive project' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Archive project' }).click();
  await expect(page.getByRole('heading', { level: 1 }).getByText('Archived')).toBeVisible();
  // History is kept: the archived project's task is still readable.
  await page.goto(`/tasks/${taskId}`);
  await expect(page.getByRole('heading', { name: 'Renamed elsewhere' })).toBeVisible();
  await page.context().close();
});
