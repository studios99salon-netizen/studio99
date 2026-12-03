import { pbkdf2Sync, randomBytes, randomUUID } from 'node:crypto';
import { TEAM_VERSION, TERMS_VERSION } from '../src/consent.ts';
import { DEMO_DATABASE, DEMO_EMAIL } from '../worker/demo.ts';
import { connect } from './lib/mongo.mjs';

const timezone = 'Asia/Kolkata';
const now = Math.floor(Date.now() / 1000);
const today = new Intl.DateTimeFormat('sv-SE', { timeZone: timezone, dateStyle: 'short' }).format();
const todayUtc = Date.parse(today + 'T00:00:00Z');
const date = (offset) => new Date(todayUtc + offset * 86_400_000).toISOString().slice(0, 10);
const at = (day, minutes) => Date.parse(day + 'T00:00:00+05:30') / 1000 + minutes * 60;
const month = (day) => day.slice(0, 7);
const monthName = new Intl.DateTimeFormat('en-IN', { timeZone: timezone, month: 'long' });
const thisMonthName = monthName.format(new Date(todayUtc));
const lastMonthName = monthName.format(new Date(Date.parse(month(today) + '-01') - 86_400_000));

const branches = [
  { _id: 1, name: 'Indiranagar · Bengaluru', lat: 12.9784, lng: 77.6408, radius_m: 120 },
  { _id: 2, name: 'Jayanagar · Bengaluru', lat: 12.9299, lng: 77.5838, radius_m: 100 },
  { _id: 3, name: 'Whitefield · Bengaluru', lat: 12.9698, lng: 77.7499, radius_m: 125 },
  { _id: 4, name: 'Gokulam · Mysuru', lat: 12.3288, lng: 76.6306, radius_m: 100 },
];
const roster = [
  ['Ananya Rao', 1], ['Rohan Shetty', 1], ['Meera Kulkarni', 2], ['Kavya Reddy', 3], ['Arjun Hegde', 4],
  ['Priya Nair', 1], ['Nikhil Joshi', 2], ['Farah Siddiqui', 3], ['Devika Menon', 4], ['Aditi Deshpande', 1],
  ['Aditya Bhat', 2], ['Sana Khan', 3], ['Vikram Gowda', 4], ['Neha Iyer', 1], ['Rahul Suresh', 2],
  ['Ishita Patel', 3], ['Srinidhi Prasad', 4], ['Zoya Shaikh', 1], ['Pooja Yadav', 2], ['Tanvi Shah', 3],
  ['Manoj Kumar', 4], ['Anjali Das', 1], ['Joel Dsouza', 2], ['Lakshmi Narayanan', 3],
  ['Harini Krishnan', 4], ['Ritika Jain', 2], ['Sneha Pai', 3], ['Vivek Naik', 4],
];

const people = roster.map(([name, branch], index) => {
  const id = index + 1;
  const joined = date(-790 + (index * 29) % 345);
  return {
    _id: id, name, email: id === 1 ? DEMO_EMAIL : name.toLowerCase().replaceAll(' ', '.') + '@studio99.example',
    role: id === 1 ? 'admin' : 'staff', active: true, created_at: at(joined, 600),
    phone: '', site_id: branch, managed_site_ids: id >= 2 && id <= 5 ? [branch] : [],
    date_of_birth: `${1987 + (index * 7) % 17}-${String(1 + (index * 5) % 12).padStart(2, '0')}-${String(1 + (index * 11) % 27).padStart(2, '0')}`,
    consent: {
      terms_version: TERMS_VERSION, terms_at: at(joined, 600),
      team_version: id <= 5 ? TEAM_VERSION : null, team_at: id <= 5 ? at(joined, 600) : null,
      face: false, location: false,
    },
  };
});
const [owner] = people;
const person = (id) => people[id - 1];
const manager = (id) => person(id === 1 ? 2 : person(id).site_id + 1);

const requestDetails = [
  [11, 'leave', -4, 0, 'Family wedding in Shivamogga. Swapped my Saturday appointments with Meera.', 'approved', 'Saturday roster updated.'],
  [16, 'remote', 0, 0, `Finish the ${thisMonthName} stock reconciliation from home while the broadband team visits.`, 'approved', 'Send the final sheet by 5 pm.'],
  [1, 'late', -3, -3, 'My Namma Metro train was delayed at Majestic. Rohan opened the studio.', 'approved', 'Opening coverage confirmed.'],
  [1, 'leave', 8, 9, 'Travelling to Mangaluru for a family function. Rohan will cover the branch.', 'pending'],
  [1, 'remote', -14, -14, 'Complete supplier invoices and the next roster from home.', 'declined', 'Please move this to a day without bridal trials.'],
  [1, 'leave', -21, -20, 'Family visit to Udupi. Kavya is covering the product review.', 'approved', 'Coverage confirmed.'],
  [8, 'leave', 4, 5, 'Need two days to help my sister move house in Mysuru.', 'pending'],
  [4, 'other', 3, 3, 'Swap my closing shift with Tanvi for the Schwarzkopf workshop in Koramangala.', 'pending'],
  [18, 'late', 1, 1, 'Apartment maintenance slot is at 9:30 am. I can reach by 10:45.', 'pending'],
  [20, 'leave', -9, -8, 'Attending a family engagement in Surat.', 'approved', 'Walk-ins moved to Ishita’s chair.'],
  [7, 'other', -6, -6, 'Requesting a correction for my missed checkout after the stock take.', 'approved', 'Checkout corrected from the closing register.'],
  [12, 'late', -18, -18, 'Heavy traffic near KR Puram after an early morning dentist visit.', 'approved', 'First appointment moved by 20 minutes.'],
  [24, 'remote', 10, 10, 'Complete consultation follow-up calls from home.', 'declined', 'The branch has two in-person consultations booked.'],
  [13, 'leave', 17, 18, 'Visiting my parents in Hassan. Manoj can handle the grooming appointments.', 'pending'],
  [27, 'leave', -30, -29, 'Taking my mother to a follow-up appointment in Manipal.', 'approved', 'Roster adjusted.'],
  [9, 'late', -2, -2, 'School drop-off ran late this morning. Devika’s opening checklist is already complete.', 'approved', 'Late arrival noted.'],
];
const requests = requestDetails.map(([userId, type, start, end, reason, status, note], index) => {
  const created = Math.min(at(date(start - 3 - index % 3), 960), now - 3600);
  const reviewer = status === 'pending' ? null : manager(userId);
  return {
    _id: index + 1, user_id: userId, type, start_date: date(start), end_date: date(end), reason, status,
    created_at: created, reviewed_by: reviewer?._id ?? null, reviewed_at: reviewer ? created + 2400 : null,
    review_note: note ?? null,
  };
});

const work = [
  [1, 'Confirm the weekend bridal trials', 'Call Nandini and Shruti to confirm timings, then reserve the bridal station for both trials.', 'in_progress', 0, '11:00', '11:45'],
  [1, 'Close the month-end product tally', `Match the retail shelf count against the ${lastMonthName} register and flag differences before sending it to accounts.`, 'done', -2, '17:30', '18:15'],
  [1, `Review the ${thisMonthName} stylist roster`, 'Confirm late shifts with the four branch leads and make sure each Sunday has a senior colourist on duty.', 'backlog', 3],
  [1, 'Follow up on the Indiranagar wash basin repair', 'The plumber is waiting for the replacement cartridge. Call after the supplier confirms dispatch.', 'on_hold', 2],
  [1, 'Run the new stylist induction', 'Walk Divya through sanitation, patch-test documentation and how to hand over a colour consultation.', 'backlog', 6, '10:30', '11:30'],
  [1, 'Update the bridal consultation checklist', 'Add hair extensions, reference photos and travel time to the checklist used during trials.', 'done', -6],
  [2, 'Check the colour bar opening stock', 'Count developer and toner bottles. Move sealed back stock to the labelled shelf.', 'done', -1],
  [3, 'Send chair maintenance quotes to accounts', 'Compare the two service quotes for Jayanagar and attach the warranty details.', 'in_progress', 1],
  [4, 'Brief the Whitefield team on patch tests', 'Review how to record patch tests and handle walk-ins requesting a same-day colour service.', 'in_progress', 1],
  [5, 'Confirm Gokulam linen pickup', 'Send the Saturday towel and cape count to the laundry team before their pickup.', 'backlog', 2],
  [6, 'Photograph the festive retail window', 'Take one daylight photo and one photo after the sign lights come on.', 'done', -4],
  [7, 'Reconcile card terminal receipts', 'Match last weekend’s UPI and card receipts against the closing register.', 'in_progress', 0],
  [8, 'Restock the manicure trolley', 'Check disposables, cuticle oil and sanitiser for the three Saturday bookings.', 'backlog', 3],
  [9, 'Move the cancellation list to the front desk', 'Call the first two guests on the waitlist before opening online availability.', 'done', -1],
  [10, 'Clean and label the clipper attachments', 'Set aside the damaged guards and add replacements to the supply order.', 'done', -5],
  [14, 'Confirm blow-dry workshop supplies', 'Check round brushes, section clips and mannequins before the training session.', 'on_hold', 4],
  [17, 'Update the wedding-season trial calendar', 'Hold the early afternoon slots for consultations that include both hair and makeup.', 'in_progress', 1],
  [23, 'Review UPI QR signage at reception', 'Check the name on the payment confirmation and replace the damaged counter stand.', 'backlog', 5],
  [26, 'Prepare next week’s retail display', 'Move the travel kits to eye level and check that the price cards match the billing system.', 'done', -3],
  [28, 'Collect feedback from first-time guests', 'Call clients who visited last weekend and note anything that needs a follow-up.', 'in_progress', 3],
];
const tasks = work.map(([userId, title, description, status, due, start, end], index) => {
  const created = at(date(Math.min(-1, due - 4 - index % 5)), 620);
  return {
    _id: index + 1, title, description, status, due_date: date(due), start_time: start ?? null, end_time: end ?? null,
    assignee_id: userId, created_by: userId === 1 ? 1 : manager(userId)._id,
    created_at: created, updated_at: Math.min(at(date(due - 1), 1050), now),
  };
});

const attendance = [];
const away = (id, day) => requests.some((r) => r.user_id === id && r.status === 'approved'
  && ['leave', 'remote'].includes(r.type) && day >= r.start_date && day <= r.end_date);
for (let offset = -420; offset <= 0; offset++) {
  const day = date(offset);
  const dayNumber = Date.parse(day) / 86_400_000;
  const weekday = new Date(day).getUTCDay();
  for (const user of people) {
    const id = user._id;
    const schedule = (dayNumber * 37 + id * 13 + Math.floor(dayNumber / 7) * 11) % 97;
    const offDuty = offset === 0 ? [25, 28].includes(id) : weekday === id % 4 || schedule < 5;
    if (offDuty || away(id, day) || user.created_at > at(day, 600)) continue;
    const lateRequest = requests.find((r) => r.user_id === id && r.type === 'late' && r.status === 'approved' && r.start_date === day);
    const checkedIn = at(day, lateRequest ? 623 : schedule % 7 === 0 ? 613 + schedule % 24 : 585 + schedule % 25);
    if (checkedIn > now) continue;
    const checkedOut = at(day, schedule % 23 === 0 ? 914 + schedule % 41 : 1130 + schedule % 57);
    const site = branches[user.site_id - 1];
    const corrected = id === 7 && day === date(-6);
    const manual = corrected || schedule % 31 === 0;
    attendance.push({
      _id: dayNumber * 100 + id, user_id: id, date: day, checked_in_at: checkedIn,
      checked_out_at: checkedOut <= now && schedule % 29 !== 0 ? checkedOut : null,
      site_id: site._id, source: manual ? 'manual' : 'selfie', photo_key: '', checkout_photo_key: null,
      lat: manual ? 0 : site.lat + (schedule - 48) / 100_000, lng: manual ? 0 : site.lng - (schedule - 48) / 150_000,
      accuracy_m: manual ? 0 : 8 + schedule % 18, distance_m: manual ? 0 : 8 + schedule % 51,
      face_score: manual ? 0 : (91 + schedule % 9) / 100, corrected_at: corrected ? checkedOut + 3600 : null,
    });
  }
}

const payMonths = [0, -1, -2].map((offset) => month(new Date(Date.UTC(
  Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 1 + offset, 1,
)).toISOString()));
const pay = people.flatMap((user) => payMonths.map((period, index) => {
  const id = user._id;
  const serviceTarget = id <= 5 ? 42 : 56;
  const retailTarget = 12 + id % 4 * 3;
  return {
    _id: `${id}:${period}`, user_id: id, month: period,
    salary_paise: (id === 1 ? 64000 : id <= 5 ? 46000 + id * 1000 : 24500 + id % 9 * 1750) * 100,
    targets: [
      { label: 'Client appointments', target_quantity: serviceTarget, completed_quantity: index ? serviceTarget - 7 + (id + index * 7) % 19 : (id === 1 ? 12 : 3 + id % 9), bonus_paise: 350000 },
      { label: 'Retail products sold', target_quantity: retailTarget, completed_quantity: index ? Math.max(0, retailTarget - 5 + (id * 3 + index) % 13) : 2 + id % 7, bonus_paise: 180000 },
      { label: 'Client rebookings', target_quantity: 10, completed_quantity: index ? 6 + (id + index * 2) % 9 : 1 + id % 5, bonus_paise: 120000 },
    ],
  };
}));

const goalTemplates = [
  ['Complete advanced colour consultations', 12, 7, 15],
  ['Refresh the bridal trial guide', null, 0, 8],
  ['Mentor junior stylists through client consultations', 5, 5, -4],
  ['Complete the scalp-care product module', null, 1, -2],
  ['Collect client feedback after a first appointment', 15, 9, 13],
  ['Practise the new blow-dry finishing sequence', 8, 5, 10],
  ['Update the station hygiene checklist', null, 1, -1],
  ['Complete the retail product refresher', 6, 2, 19],
];
const goals = people.flatMap((user) => {
  const templates = user._id === 1 ? goalTemplates.slice(0, 4) : [goalTemplates[user._id % goalTemplates.length], goalTemplates[(user._id + 3) % goalTemplates.length]];
  return templates.map(([title, target, progress, due], index) => ({
    _id: user._id * 10 + index, user_id: user._id, title, target_quantity: target, progress, due_date: date(due),
    created_at: at(date(-26 - index), 630), done_at: due < 0 ? at(date(due), 980) : null,
  }));
});

const activity = [];
const changes = [];
function record({ collection, entity, actor, action, doc, before = null, timestamp, summary, reason = null }) {
  const batch = randomUUID();
  const id = activity.length + 1;
  const fields = Object.keys(doc).filter((key) => key !== '_id' && doc[key] !== before?.[key]);
  changes.push({
    _id: `${timestamp * 1000}-${String(id).padStart(4, '0')}-000000`, at: timestamp * 1000,
    c: collection, doc_id: doc._id, op: before ? 'update' : 'insert', before, after: doc, fields, batch,
    user_id: doc.user_id ?? doc.assignee_id, actor_id: actor._id, actor_name: actor.name,
    request_id: null, method: before ? 'PATCH' : 'POST', path: null,
  });
  activity.push({
    _id: id, at: timestamp, actor_id: actor._id, actor_name: actor.name, action, entity,
    entity_id: doc._id, summary, before_json: before ? JSON.stringify(before) : null,
    after_json: JSON.stringify(doc), reason, batch,
  });
}
for (const r of requests) {
  const pending = { ...r, status: 'pending', reviewed_by: null, reviewed_at: null, review_note: null };
  const staff = person(r.user_id);
  record({ collection: 'requests', entity: 'request', actor: staff, action: 'request.create', doc: pending,
    timestamp: r.created_at, summary: `${staff.name} submitted a ${r.type} request` });
  if (r.reviewed_by) {
    const reviewer = person(r.reviewed_by);
    record({ collection: 'requests', entity: 'request', actor: reviewer, action: `request.${r.status}`, doc: r, before: pending,
      timestamp: r.reviewed_at, summary: `${reviewer.name} ${r.status} ${staff.name}’s request`, reason: r.review_note });
  }
}
for (const t of tasks) {
  const actor = person(t.created_by);
  const assigned = { ...t, status: 'backlog', updated_at: t.created_at };
  record({ collection: 'tasks', entity: 'task', actor, action: 'task.create', doc: assigned,
    timestamp: t.created_at, summary: `${actor.name} assigned “${t.title}” to ${person(t.assignee_id).name}` });
  if (t.status !== 'backlog') {
    const assignee = person(t.assignee_id);
    const status = { done: 'done', on_hold: 'on hold', in_progress: 'in progress' }[t.status];
    record({ collection: 'tasks', entity: 'task', actor: assignee, action: 'task.update', doc: t, before: assigned,
      timestamp: t.updated_at, summary: `${assignee.name} marked “${t.title}” ${status}` });
  }
}
for (const [index, actor] of people.slice(0, 12).entries()) {
  const city = actor.site_id === 4 ? 'Mysuru' : 'Bengaluru';
  activity.push({
    _id: 0, at: at(date(-1 - index % 8), 552 + index * 3), action: 'auth.login', entity: 'auth',
    entity_id: actor._id, actor_id: actor._id, actor_name: actor.name, summary: `${actor.name} signed in from ${city}, Karnataka`,
    before_json: null, after_json: JSON.stringify({ city, region: 'Karnataka', country: 'IN' }), reason: null,
  });
}
activity.sort((a, b) => a.at - b.at).forEach((entry, index) => { entry._id = index + 1; });

const settings = [{
  _id: 'privacy_contact',
  value: JSON.stringify({ studio: 'Studio99 Demo', name: owner.name, email: 'privacy@studio99.example', phone: '' }),
}];

const { client, db } = await connect(DEMO_DATABASE);
try {
  const password = await client.withSession((session) => session.withTransaction(async () => {
    const prior = await db.collection('users').findOne({ _id: owner._id }, { session });
    if (prior && prior.email !== DEMO_EMAIL) throw new Error('The demo database already contains an unrelated owner account.');
    const password = process.env.DEMO_PASSWORD || (prior ? null : randomBytes(15).toString('base64url'));
    if (password && (password.length < 12 || password.length > 128)) throw new Error('DEMO_PASSWORD must be 12–128 characters.');
    const salt = password ? randomBytes(16) : null;
    const passwordHash = salt ? pbkdf2Sync(password, salt, 100_000, 32, 'sha256').toString('hex') : prior.password_hash;
    const users = people.map((user) => ({
      ...user,
      password_hash: user === owner ? passwordHash : '',
      salt: user === owner ? salt?.toString('hex') ?? prior.salt : '',
    }));
    for (const [name, docs] of Object.entries({
      users, sites: branches, settings, attendance, requests, tasks, employee_pay: pay, employee_goals: goals,
      audit_log: activity, change_log: changes,
    })) {
      const collection = db.collection(name);
      await collection.bulkWrite(docs.map((doc) => ({
        replaceOne: { filter: { _id: doc._id }, replacement: doc, upsert: true },
      })), { session });
      await collection.deleteMany({ _id: { $nin: docs.map((doc) => doc._id) } }, { session });
    }
    if (process.env.DEMO_PASSWORD) await db.collection('sessions').deleteMany({ user_id: owner._id }, { session });
    return password;
  }));
  console.log(`Demo ready for ${today} IST: ${people.length} people, ${branches.length} branches, ${attendance.length} attendance records, ${tasks.length} tasks, ${requests.length} requests, ${pay.length} pay summaries and ${goals.length} goals.`);
  console.log(`Email: ${DEMO_EMAIL}\n${password ? `Password: ${password}` : 'The existing demo password still works.'}`);
} finally {
  await client.close();
}
