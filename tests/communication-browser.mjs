import assert from 'node:assert/strict';
import {mkdir, readFile} from 'node:fs/promises';
import {chromium} from 'playwright';

const url = process.env.BUIC_TEST_URL || 'http://127.0.0.1:8123/';
const workbook = JSON.parse(await readFile(new URL('../data/reference-snapshot.json', import.meta.url), 'utf8'));
const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.CHROMIUM_EXECUTABLE_PATH,
  args: ['--no-sandbox', '--disable-dev-shm-usage']
});
const errors = [];
async function openPage(width = 1400, legacy = false) {
  const context = await browser.newContext({viewport:{width, height:950}, permissions:['clipboard-read','clipboard-write']});
  await context.addInitScript(() => sessionStorage.setItem('buic-student-memory-staff-token-v1', 'communication-test-only'));
  if (legacy) {
    await context.addInitScript(rows => {
      const key = 'bu-international-workspace-data-v4_6_12';
      if (localStorage.getItem(key)) return;
      const email = rows['Email Library'];
      email[1][2] = 'Staff-edited subject';
      email.push(['EUSR001','Appointments — Pickup','Your appointment','','For [Student Name]','','','YES']);
      localStorage.setItem(key, JSON.stringify(rows));
      localStorage.setItem('bu-ic-communication-recent-v2', JSON.stringify([{channel:'chat', id:'CHT003'}, {channel:'email', id:'EML002'}]));
    }, workbook);
  }
  await context.route('https://buic-central-hub.vercel.app/**', route => {
    const path = new URL(route.request().url()).pathname;
    return route.fulfill({contentType:'application/json', headers:{'access-control-allow-origin':'*'}, body:JSON.stringify(
      path === '/api/staff/session' ? {ok:true, staff:{id:'test', username:'test'}} : {available:false}
    )});
  });
  const page = await context.newPage();
  page.on('pageerror', e => errors.push(e.message));
  page.setDefaultTimeout(8000);
  await page.goto(url);
  await page.locator('#buicWorkspaceAuth').waitFor({state:'hidden'});
  await page.getByRole('button', {name:'Communication', exact:true}).click();
  await page.locator('#commBody').waitFor();
  return page;
}
const labels = (page, id) => page.locator('#' + id + ' option').allTextContents();
async function verifyCopy(page, id, value) {
  await page.locator('#' + id).click();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), value);
}
async function addMessage(page, name, subject, body) {
  await page.getByRole('button', {name:'Add message', exact:false}).first().click();
  await page.locator('#workspaceCommunication').getByLabel('Message name', {exact:true}).fill(name);
  await page.locator('#workspaceCommunication').getByLabel('Email subject', {exact:true}).fill(subject);
  await page.locator('#workspaceCommunication').getByLabel('Message text', {exact:true}).fill(body);
  await page.getByRole('button', {name:'Save message', exact:true}).click();
  await page.locator('#commEditor').waitFor({state:'hidden'});
  assert.equal(await page.locator('#commMessage option:checked').textContent(), name);
}
try {
  await mkdir('test-results', {recursive:true});
  const page = await openPage();
  assert.deepEqual(await labels(page, 'commTopic'), ['Documents']);
  assert.deepEqual(await labels(page, 'commMessage'), ['Additional supporting documents required']);
  assert.equal(await page.getByText(/^(Chat Reply|Copy body|Copy all)$/i).count(), 0);
  assert.equal(await page.locator('#casePassportNo').isVisible(), false);
  await page.locator('#workspaceCommunication').getByLabel('Student name', {exact:true}).fill('Sample Student');
  await page.locator('#workspaceCommunication').getByLabel('Find a document').fill('passport bio');
  await page.getByRole('checkbox', {name:/^Passport Bio Page\b/}).check();
  await page.locator('#workspaceCommunication').getByLabel('Find a document').fill('entry stamp');
  await page.getByRole('checkbox', {name:/^Latest Entry Stamp\b/}).check();
  const body = page.locator('#commBody'), subject = page.locator('#commSubject');
  assert.match(await body.inputValue(), /Dear Sample Student,[\s\S]*• Passport Bio Page\n• Latest Entry Stamp/);
  const signature = 'Best regards,\nInternational Center\nBangkok University';
  assert.equal((await body.inputValue()).split(signature).length, 2);
  await verifyCopy(page, 'copyCommSignature', signature);
  await verifyCopy(page, 'copyCommMessage', await body.inputValue());
  await page.locator('#workspaceCommunication').getByLabel('Find a document').fill('');
  await page.screenshot({path:'test-results/communication-desktop.png'});
  await subject.fill('Edited subject');
  await body.fill('Edited paragraph.\n\nSecond paragraph.');
  await verifyCopy(page, 'copyCommSubject', 'Edited subject');
  await verifyCopy(page, 'copyCommMessage', 'Edited paragraph.\n\nSecond paragraph.');
  await page.locator('#commSignatureSelect').selectOption('none');
  assert.equal(await page.locator('#copyCommSignature').isDisabled(), true);
  await page.locator('#regenerateCommDraft').click();
  await page.locator('#clearCommDocuments').click();
  assert.equal(await page.locator('#commDocumentOptions :checked').count(), 0);
  assert.match(await body.inputValue(), /\[Selected Documents\]/);

  await page.locator('#commAddTopic').click();
  await page.locator('#workspaceCommunication').getByLabel('Topic name').fill('Appointments');
  await page.getByRole('button', {name:'Save topic'}).click();
  await page.locator('#commEmpty').waitFor();
  assert.deepEqual(await labels(page, 'commMessage'), ['No messages in this topic']);
  await addMessage(page, 'Pickup', 'Pickup on [Pickup Date]', 'Dear [Student Name], please visit [Office].');
  await page.locator('#workspaceCommunication').getByLabel('Pickup Date', {exact:true}).fill('2026-12-09');
  await page.locator('#workspaceCommunication').getByLabel('Office', {exact:true}).fill('Room B');
  assert.equal(await subject.inputValue(), 'Pickup on December 9, 2026');
  assert.equal(await body.inputValue(), 'Dear Sample Student, please visit Room B.');
  await addMessage(page, 'Reminder', 'Reminder', 'Please confirm your visit.');
  const reminder = await page.locator('#commMessage').inputValue();
  await page.locator('#commEditMessage').click();
  await page.locator('#workspaceCommunication').getByLabel('Message text', {exact:true}).fill('Please confirm the appointment.');
  await page.getByRole('button', {name:'Save message', exact:true}).click();
  await page.locator('#commEditor').waitFor({state:'hidden'});
  assert.equal(await body.inputValue(), 'Please confirm the appointment.');
  await page.reload();
  await page.getByRole('button', {name:'Communication',exact:true}).click();
  await page.locator('#commTopic').selectOption('Appointments');
  assert.deepEqual(await labels(page, 'commMessage'), ['Pickup','Reminder']);
  await page.locator('#commMessage').selectOption(reminder);
  assert.equal(await body.inputValue(), 'Please confirm the appointment.');

  await page.getByRole('button', {name:'Manage library',exact:true}).click();
  assert.equal(await page.locator('#commLibraryList section').count(), 2);
  const appointments = page.locator('#commLibraryList section').filter({has:page.getByRole('heading',{name:'Appointments'})});
  await appointments.getByRole('button', {name:'Rename',exact:true}).click();
  await page.locator('#workspaceCommunication').getByLabel('Topic name').fill('Visits');
  await page.getByRole('button', {name:'Save topic'}).click();
  await page.locator('#commEditor').waitFor({state:'hidden'});
  await page.locator('#workspaceCommunication').getByLabel('Show archived').check();
  assert.equal(await page.locator('#commLibraryList section').count(), 2);
  const reminderRow = page.locator('#commLibraryList li').filter({hasText:'Reminder'});
  page.once('dialog', dialog => dialog.accept());
  await reminderRow.getByRole('button', {name:'Archive',exact:true}).click();
  await reminderRow.getByRole('button', {name:'Restore',exact:true}).click();
  await page.getByRole('button',{name:'Close library'}).click();
  const exported = await page.evaluate(() => window.BUICCommunication.exportRows(window.REFERENCE_SNAPSHOT));
  assert(exported['Communication Topics'].some(row => row.includes('Visits')));
  assert(exported['Email Library'].some(row => row.includes('Visits — Reminder') && row.includes('Please confirm the appointment.')));

  const mobile = await openPage(390, true);
  assert.equal(await mobile.locator('#commSubject').inputValue(), 'Staff-edited subject');
  assert.deepEqual(await labels(mobile, 'commTopic'), ['Documents','Appointments']);
  await mobile.getByRole('button', {name:'Manage library',exact:true}).click();
  await mobile.locator('#workspaceCommunication').getByLabel('Show archived').check();
  assert.equal(await mobile.locator('#commLibraryList li').count(), 2, 'Old factory topics must stay out of the manager and archive.');
  await mobile.getByRole('button', {name:'Close library'}).click();
  await mobile.locator('#commTopic').selectOption('Appointments');
  assert.deepEqual(await labels(mobile, 'commMessage'), ['Pickup']);
  await mobile.locator('#commTopic').selectOption('Documents');
  assert(await mobile.locator('#workspaceCommunication').evaluate(el => el.scrollWidth <= el.clientWidth + 1));
  await mobile.screenshot({path:'test-results/communication-mobile.png', fullPage:true});
  assert.deepEqual(errors, []);
  console.log('PASS default and legacy libraries, checklist, all three clipboards, template fields, authoring, persistence, archive, export and mobile layout');
} finally {
  await browser.close();
}
