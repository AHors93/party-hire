import type { AdminBooking, AdminBookingsResponse, AdminPatchBody, DeliveryQuote, DeliveryQuoteOk, DepositStatus } from '../shared/types';

const $ = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;
const money = (n: number | null | undefined) => '£' + Number(n || 0).toFixed(2);
const isPriced = (q: DeliveryQuote | null | undefined): q is DeliveryQuoteOk => !!q && q.error === undefined;
const esc = (s: unknown) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

let data: AdminBookingsResponse = { bookings: [], businessName: '', bankDetails: '', collectionAddress: '', reviewUrl: '', photos: [], reviews: [], totals: { tables: 0, chairs: 0 }, blocks: [], peaks: [], warnings: [] };
let tab = 'pending';
const TABS: [key: string, label: string, filter: (b: AdminBooking) => boolean][] = [
  ['pending', 'Requests', (b) => b.status === 'pending'],
  ['confirmed', 'Upcoming', (b) => b.status === 'confirmed'],
  ['deposits', 'Deposits to return', (b) => b.deposit > 0 && b.depositStatus === 'received'],
  ['completed', 'Completed', (b) => b.status === 'completed'],
  ['closed', 'Declined / cancelled', (b) => b.status === 'declined' || b.status === 'cancelled'],
  ['all', 'All', () => true],
];

// UK numbers: 07… -> 447…
function waNumber(phone: string): string {
  let d = String(phone).replace(/\D/g, '');
  if (d.startsWith('00')) d = d.slice(2);
  if (d.startsWith('0')) d = '44' + d.slice(1);
  return d;
}
const wa = (b: AdminBooking, text: string) => `https://wa.me/${waNumber(b.phone)}?text=${encodeURIComponent(text)}`;
const first = (b: AdminBooking) => b.name.split(' ')[0];

function itemsLine(b: AdminBooking): string {
  return `${b.tables} table${b.tables === 1 ? '' : 's'} & ${b.chairs} chair${b.chairs === 1 ? '' : 's'}, ${b.dates}`;
}

const dayName = (d: string) =>
  new Date(d + 'T00:00:00Z').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });

// Collection bookings: where to pick up, and when to pick up and bring back
function collectionLines(b: AdminBooking): string[] {
  return [
    data.collectionAddress ? `Collect from: ${data.collectionAddress}` : "Collection from us – we'll send the address when you pick a time",
    `Pick up: ${dayName(b.start)} · Bring back: ${dayName(b.end)}`,
    "Just reply with a time that suits and we'll make sure we're in 👍",
  ];
}

const messages = {
  confirm(b: AdminBooking): string {
    const lines = [
      `Hi ${first(b)}, it's ${data.businessName} 👋`,
      `Your booking ${b.ref} is confirmed ✅`,
      '',
      itemsLine(b),
      ...(b.delivery ? [`Delivery to: ${b.address}, ${b.postcode}`] : collectionLines(b)),
      '',
      `Hire: ${money(b.hireTotal)}${b.discount ? ` (you've saved ${money(b.discount)} with our big-order discount 🎉)` : ''}`,
    ];
    if (b.delivery) lines.push(`Delivery & collection: ${b.deliveryFee == null ? 'TBC' : money(b.deliveryFee)}`);
    if (b.bookingFee) lines.push(`Booking fee: ${money(b.bookingFee)}`);
    if (b.deposit) lines.push(`Refundable deposit: ${money(b.deposit)} (returned ${b.delivery ? 'after we collect everything' : "once everything's back"})`);
    lines.push(`Total to pay: ${money(b.amountDue)}`, '');
    if (b.paymentMethod === 'bank_transfer') {
      lines.push('Please pay by bank transfer to:', data.bankDetails || '[ADD YOUR BANK DETAILS]', `Reference: ${b.ref}`);
    } else {
      lines.push(`Payment in cash on ${b.delivery ? 'delivery' : 'collection'}, please.`);
    }
    lines.push('', `Booking details: ${b.statusUrl}`);
    return lines.join('\n');
  },
  decline(b: AdminBooking): string {
    return `Hi ${first(b)}, it's ${data.businessName}. Sorry – we can't do your booking ${b.ref} (${b.dates}). If other dates work, just book again or reply here 🙏`;
  },
  askRefundDetails(b: AdminBooking): string {
    return `Hi ${first(b)}, thanks for hiring with ${data.businessName} – all collected 👍 To return your ${money(b.deposit)} deposit, could you send the account name, sort code and account number you'd like it paid to?`;
  },
  depositReturned(b: AdminBooking): string {
    return `Hi ${first(b)}, your ${money(b.deposit)} deposit for booking ${b.ref} has been returned${b.paymentMethod === 'bank_transfer' ? ' to your account' : ''}. Thanks again for hiring with ${data.businessName}! ⭐`;
  },
  thanks(b: AdminBooking): string {
    const lines = [
      `Hi ${first(b)}, thanks for hiring with ${data.businessName} – hope the party went brilliantly! 🎉`,
      '',
      "If you got any photos with the tables and chairs set up, we'd love to see them 📸 Just send them here – and let us know if you're happy for us to share them on our website and Google page.",
    ];
    if (data.reviewUrl) lines.push('', `If you've got a minute, a quick Google review would really help us out ⭐ ${data.reviewUrl}`);
    return lines.join('\n');
  },
  generic(b: AdminBooking): string {
    return `Hi ${first(b)}, it's ${data.businessName} about your booking ${b.ref} (${b.dates}).`;
  },
};

async function load(): Promise<void> {
  const res = await fetch('/admin/api/bookings');
  if (!res.ok) { $('sub').textContent = 'Could not load bookings (' + res.status + ')'; return; }
  data = (await res.json()) as AdminBookingsResponse;
  const pending = data.bookings.filter((b) => b.status === 'pending').length;
  const deps = data.bookings.filter((b) => b.deposit > 0 && b.depositStatus === 'received').length;
  $('sub').textContent = `${pending} request${pending === 1 ? '' : 's'} waiting · ${deps} deposit${deps === 1 ? '' : 's'} held · Stock: ${data.totals.tables} tables, ${data.totals.chairs} chairs`;
  render();
}

async function patch(id: string, body: AdminPatchBody): Promise<boolean> {
  const res = await fetch('/admin/api/bookings/' + id, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const json: { error?: string; canForce?: boolean } = await res.json().catch(() => ({}));
  if (res.status === 409 && json.canForce) {
    if (confirm(json.error + '\n\nConfirm anyway?')) return patch(id, { ...body, force: true });
    return false;
  }
  if (!res.ok) { alert(json.error || 'Update failed'); return false; }
  await load();
  return true;
}

const DEPOSIT_LABELS: Record<DepositStatus, string> = {
  due: 'Not received yet', received: 'Holding', returned: 'Returned ✓', kept: 'Kept (damage/loss)',
};

function depositBlock(b: AdminBooking): string {
  if (!b.deposit || !['confirmed', 'completed'].includes(b.status)) return '';
  const label = b.depositStatus ? DEPOSIT_LABELS[b.depositStatus] : '';
  let btns = '';
  if (b.depositStatus === 'due') btns = `<button class="btn btn-ghost" data-a="dep-received">Mark deposit received</button>`;
  if (b.depositStatus === 'received') {
    if (b.paymentMethod === 'bank_transfer') btns += `<a class="btn btn-wa" target="_blank" rel="noopener" href="${esc(wa(b, messages.askRefundDetails(b)))}">Ask for refund bank details</a>`;
    btns += `<button class="btn btn-ok" data-a="dep-return">Deposit returned → message them</button><button class="btn btn-bad" data-a="dep-keep">Keep deposit</button>`;
  }
  if (b.depositStatus === 'returned' || b.depositStatus === 'kept') btns = `<button class="btn btn-ghost" data-a="dep-undo">Undo</button>`;
  return `<div class="dep"><div class="inline"><strong>Deposit ${money(b.deposit)}</strong> · ${label}</div>
    ${b.depositStatus === 'received' && b.paymentMethod === 'bank_transfer' ? '<p class="hint">Send the money from your banking app, then tap “Deposit returned”.</p>' : ''}
    ${b.depositStatus === 'received' && b.paymentMethod === 'cash' ? '<p class="hint">Hand the cash back at collection, then tap “Deposit returned”.</p>' : ''}
    <div class="actions" style="margin-top:8px">${btns}</div></div>`;
}

function card(b: AdminBooking): string {
  const dq = b.deliveryQuote;
  let deliveryInfo = 'Customer collects';
  if (b.delivery) {
    const maps = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(b.address + ', ' + b.postcode)}`;
    deliveryInfo = `<a href="${esc(maps)}" target="_blank" rel="noopener">${esc(b.address)}, ${esc(b.postcode)}</a>`;
    if (isPriced(dq)) deliveryInfo += `<br><span class="meta">~${dq.oneWayMiles} mi each way (${dq.method === 'road' ? 'by road' : 'estimated'}) · ${dq.totalMiles} mi total · fuel ≈ ${money(dq.fuelCost)}${dq.outOfArea ? ' · <strong>outside area</strong>' : ''}</span>`;
    else if (dq?.error) deliveryInfo += `<br><span class="meta">${esc(dq.error)}</span>`;
  }
  let actions = '';
  if (b.status === 'pending') {
    actions = `<button class="btn btn-ok" data-a="confirm">Confirm &amp; message</button><button class="btn btn-bad" data-a="decline">Decline &amp; message</button>`;
  } else if (b.status === 'confirmed') {
    actions = `<button class="btn btn-ok" data-a="complete">Collected back – mark complete</button><a class="btn btn-wa" target="_blank" rel="noopener" href="${esc(wa(b, messages.confirm(b)))}">Resend confirmation</a><button class="btn btn-bad" data-a="cancel">Cancel</button>`;
  } else if (b.status === 'declined' || b.status === 'cancelled') {
    actions = `<button class="btn btn-ghost" data-a="reopen">Re-open</button>`;
  } else if (b.status === 'completed') {
    actions = `<a class="btn btn-wa" target="_blank" rel="noopener" href="${esc(wa(b, messages.thanks(b)))}">Say thanks &amp; ask for photos${data.reviewUrl ? ' + review' : ''}</a>`;
  }
  actions += `<a class="btn btn-ghost" target="_blank" rel="noopener" href="${esc(wa(b, messages.generic(b)))}">WhatsApp</a><a class="btn btn-ghost" href="tel:${esc(b.phone)}">Call</a>`;
  actions += `<button class="btn btn-bad btn-delete" data-a="delete" title="Permanently delete, e.g. a test booking">Delete</button>`;

  return `<section class="card bk" data-id="${esc(b.id)}">
    <div class="bk-top">
      <div><h3>${esc(b.name)} <span class="badge ${esc(b.status)}">${esc(b.status)}</span></h3>
      <div class="meta">${esc(b.ref)} · requested ${new Date(b.createdAt).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}</div></div>
      <div style="text-align:right"><strong style="font-size:20px">${money(b.amountDue)}</strong><div class="meta">${esc(b.paymentLabel)}</div></div>
    </div>
    ${b.wouldOverbook ? `<div class="note bad">⚠️ Not enough stock: only ${b.stockLeft.tables} tables / ${b.stockLeft.chairs} chairs free on these dates.</div>` : ''}
    <div class="grid">
      <div><small>Dates</small>${esc(b.dates)} (${b.days}d)</div>
      <div><small>Items</small>${b.tables} tables · ${b.chairs} chairs</div>
      <div><small>Phone</small>${esc(b.phone)}</div>
      ${b.email ? `<div><small>Email</small><a href="mailto:${esc(b.email)}">${esc(b.email)}</a></div>` : ''}
      <div><small>Hire</small>${money(b.hireTotal)}${b.discount ? ` <span class="meta">(−${money(b.discount)} big order)</span>` : ''}</div>
      <div><small>Booking fee</small>${b.bookingFee ? money(b.bookingFee) : '—'}</div>
      <div><small>Deposit</small>${b.deposit ? money(b.deposit) : '—'}</div>
    </div>
    <div><small class="meta">DELIVERY</small><br>${deliveryInfo}</div>
    ${b.delivery ? `<div class="inline">Delivery fee £<input type="number" step="0.5" min="0" value="${b.deliveryFee ?? ''}" placeholder="TBC" data-f="fee" /><button class="btn btn-ghost" data-a="save-fee" style="padding:7px 12px">Save</button></div>` : ''}
    ${b.notes ? `<div class="note warn"><strong>Customer note:</strong> ${esc(b.notes)}</div>` : ''}
    <textarea class="an" placeholder="Private notes (only you see these)" data-f="notes">${esc(b.adminNotes)}</textarea>
    ${depositBlock(b)}
    <div class="actions">${actions}</div>
  </section>`;
}

const pretty = (d: string) =>
  new Date(d + 'T00:00:00Z').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

const rangeLabel = (r: { start: string; end: string }) => (r.start === r.end ? pretty(r.start) : `${pretty(r.start)} – ${pretty(r.end)}`);

function renderRanges(): void {
  $('warnings').innerHTML = data.warnings.map((w) => `<div class="note bad">⚠️ ${esc(w)} Fix it in your settings (Railway → Variables).</div>`).join('');

  $('blocks-summary').textContent = `Blocked dates (${data.blocks.length})`;
  $('blocks-list').innerHTML = data.blocks.length
    ? data.blocks.map((b) => `<div class="block-row">
        <span><strong>${esc(rangeLabel(b))}</strong>${b.note ? ` · ${esc(b.note)}` : ''}</span>
        <button class="btn btn-bad" data-remove="blocks" data-id="${esc(b.id)}">Unblock</button>
      </div>`).join('')
    : '<p class="meta">No dates blocked.</p>';

  $('peaks-summary').textContent = `Peak dates (${data.peaks.length})`;
  $('peaks-list').innerHTML = data.peaks.length
    ? data.peaks.map((p) => `<div class="block-row">
        <span><strong>${esc(rangeLabel(p))}</strong> · +${p.percent}%${p.note ? ` · ${esc(p.note)}` : ''}</span>
        <button class="btn btn-bad" data-remove="peaks" data-id="${esc(p.id)}">Remove</button>
      </div>`).join('')
    : '<p class="meta">No peak dates. Normal prices every day.</p>';
}

// Both forms (blocked dates, peak dates) post their fields to /admin/api/<kind>
for (const form of document.querySelectorAll<HTMLFormElement>('form.range-form')) {
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fields = Object.fromEntries(new FormData(form)) as Record<string, string>;
    const body: Record<string, unknown> = { ...fields, end: fields.end || fields.start };
    if (fields.percent !== undefined) body.percent = Number(fields.percent);
    const res = await fetch('/admin/api/' + form.dataset.kind, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    const json: { error?: string } = await res.json().catch(() => ({}));
    if (!res.ok) { alert(json.error || 'Could not save those dates'); return; }
    form.reset();
    await load();
  });
}

for (const listId of ['blocks-list', 'peaks-list']) {
  $(listId).addEventListener('click', async (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLElement>('[data-remove]');
    if (!btn) return;
    const kind = btn.dataset.remove as 'blocks' | 'peaks';
    const item = data[kind].find((x) => x.id === btn.dataset.id);
    if (!item) return;
    const question = kind === 'blocks'
      ? `Unblock ${rangeLabel(item)}? Customers will be able to book those dates again.`
      : `Remove peak pricing for ${rangeLabel(item)}? New requests will be charged normal prices.`;
    if (!confirm(question)) return;
    const res = await fetch(`/admin/api/${kind}/${item.id}`, { method: 'DELETE' });
    if (!res.ok) { alert('That didn\'t work, please try again'); return; }
    await load();
  });
}

// ---------- photos & reviews for the homepage ----------
function renderShowcase(): void {
  $('photos-summary').textContent = `Photos on your homepage (${data.photos.length})`;
  $('photos-list').innerHTML = data.photos.length
    ? data.photos.map((p) => `<figure>
        <img src="/photos/${encodeURIComponent(p.file)}" alt="${esc(p.caption)}" loading="lazy" />
        <figcaption><span>${esc(p.caption) || '<span class="meta">No caption</span>'}</span><span class="photo-btns"><button class="btn btn-ghost" data-caption-photo="${esc(p.id)}">Edit caption</button><button class="btn btn-bad" data-remove-photo="${esc(p.id)}">Remove</button></span></figcaption>
      </figure>`).join('')
    : '<p class="meta">No photos yet. The gallery appears on your homepage once you add one.</p>';
  $('reviews-summary').textContent = `Reviews on your homepage (${data.reviews.length})`;
  $('reviews-list').innerHTML = data.reviews.length
    ? data.reviews.map((r) => `<div class="block-row">
        <span>${'★'.repeat(r.stars)} <strong>${esc(r.name)}</strong> · ${esc(r.text)}</span>
        <button class="btn btn-bad" data-remove-review="${esc(r.id)}">Remove</button>
      </div>`).join('')
    : '<p class="meta">No reviews yet. They appear on your homepage once you add one.</p>';
}

// Shrink a photo to at most 1600px and re-save it as a JPEG. Re-drawing it also drops the hidden
// data phones store in photos, such as the GPS location (often a customer's home).
async function shrinkPhoto(file: File): Promise<Blob> {
  const img = await createImageBitmap(file);
  const scale = Math.min(1, 1600 / Math.max(img.width, img.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(img.width * scale);
  canvas.height = Math.round(img.height * scale);
  canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height);
  img.close();
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not read that photo'))), 'image/jpeg', 0.85));
}

$<HTMLFormElement>('photo-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const form = e.target as HTMLFormElement;
  const files = [...(form.elements.namedItem('file') as HTMLInputElement).files || []];
  const caption = (form.elements.namedItem('caption') as HTMLInputElement).value;
  const btn = form.querySelector<HTMLButtonElement>('button')!;
  btn.disabled = true;
  try {
    for (const [i, file] of files.entries()) {
      btn.textContent = `Uploading ${i + 1} of ${files.length}…`;
      let body: Blob;
      try { body = await shrinkPhoto(file); } catch { alert(`Couldn't read ${file.name}. Try a JPEG or PNG.`); continue; }
      const res = await fetch('/admin/api/photos?caption=' + encodeURIComponent(caption), { method: 'POST', headers: { 'Content-Type': 'image/jpeg' }, body });
      const json: { error?: string } = await res.json().catch(() => ({}));
      if (!res.ok) { alert(json.error || 'Upload failed'); break; }
    }
    form.reset();
  } finally {
    btn.disabled = false;
    btn.textContent = 'Upload';
    await load();
  }
});

$<HTMLFormElement>('review-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const form = e.target as HTMLFormElement;
  const res = await fetch('/admin/api/reviews', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(Object.fromEntries(new FormData(form))),
  });
  const json: { error?: string } = await res.json().catch(() => ({}));
  if (!res.ok) { alert(json.error || 'Could not add that review'); return; }
  form.reset();
  await load();
});

for (const [listId, attr, kind, question] of [
  ['photos-list', 'removePhoto', 'photos', 'Remove this photo from your homepage?'],
  ['reviews-list', 'removeReview', 'reviews', 'Remove this review from your homepage?'],
] as const) {
  $(listId).addEventListener('click', async (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLElement>('button');
    const id = btn?.dataset[attr];
    if (!id || !confirm(question)) return;
    const res = await fetch(`/admin/api/${kind}/${id}`, { method: 'DELETE' });
    if (!res.ok) { alert('That didn\'t work, please try again'); return; }
    await load();
  });
}

$('photos-list').addEventListener('click', async (e) => {
  const id = (e.target as HTMLElement).closest<HTMLElement>('button')?.dataset.captionPhoto;
  const photo = id && data.photos.find((p) => p.id === id);
  if (!photo) return;
  const caption = prompt('Caption shown under this photo (leave empty for none):', photo.caption);
  if (caption === null) return;
  const res = await fetch(`/admin/api/photos/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ caption }) });
  if (!res.ok) { alert('That didn\'t work, please try again'); return; }
  await load();
});

function render(): void {
  renderRanges();
  renderShowcase();
  $('tabs').innerHTML = TABS.map(([k, label, f]) => `<button class="${k === tab ? 'on' : ''}" data-tab="${k}">${label} (${data.bookings.filter(f).length})</button>`).join('');
  const f = (TABS.find((t) => t[0] === tab) ?? TABS[0])[2];
  const list = data.bookings.filter(f);
  $('list').innerHTML = list.length ? list.map(card).join('') : '<div class="card empty">Nothing here yet.</div>';
}

$('tabs').onclick = (e) => {
  const b = (e.target as HTMLElement).closest<HTMLElement>('[data-tab]');
  if (b?.dataset.tab) { tab = b.dataset.tab; render(); }
};

$('list').addEventListener('click', async (e) => {
  const btn = (e.target as HTMLElement).closest<HTMLElement>('[data-a]');
  if (!btn) return;
  const el = btn.closest<HTMLElement>('[data-id]');
  const b = el && data.bookings.find((x) => x.id === el.dataset.id);
  if (!el || !b) return;
  const a = btn.dataset.a;
  // Open WhatsApp synchronously inside the click so pop-up blockers allow it
  const openWa = (text: string) => window.open(wa(b, text), '_blank', 'noopener');

  if (a === 'confirm') {
    if (b.delivery && b.deliveryFee == null && !confirm('Delivery fee is still TBC. Confirm anyway?')) return;
    const w = window.open('about:blank', '_blank');
    const ok = await patch(b.id, { status: 'confirmed' });
    const updated = data.bookings.find((x) => x.id === b.id);
    if (ok && w && updated) w.location.href = wa(updated, messages.confirm(updated)); else if (w) w.close();
  }
  if (a === 'decline') { if (!confirm(`Decline ${b.name}'s request?`)) return; openWa(messages.decline(b)); void patch(b.id, { status: 'declined' }); }
  if (a === 'complete') {
    // Jump to the Completed tab so they can send the thank-you straight away
    if (await patch(b.id, { status: 'completed' })) {
      tab = 'completed';
      render();
      const done = document.querySelector<HTMLElement>(`.bk[data-id="${CSS.escape(b.id)}"]`);
      done?.classList.add('just-done');
      done?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }
  if (a === 'cancel') { if (confirm('Cancel this booking? It frees up the stock.')) void patch(b.id, { status: 'cancelled' }); }
  if (a === 'reopen') void patch(b.id, { status: 'pending' });
  if (a === 'dep-received') void patch(b.id, { depositStatus: 'received' });
  if (a === 'dep-return') { if (!confirm(`Have you returned ${money(b.deposit)} to ${b.name}?`)) return; openWa(messages.depositReturned(b)); void patch(b.id, { depositStatus: 'returned' }); }
  if (a === 'dep-keep') { if (confirm('Keep the deposit (e.g. damage)? Add a note explaining why.')) void patch(b.id, { depositStatus: 'kept' }); }
  if (a === 'dep-undo') void patch(b.id, { depositStatus: 'received' });
  if (a === 'delete') {
    const holdsStock = b.status === 'confirmed' ? '\nIt is confirmed, so its tables and chairs will be freed up.' : '';
    if (!confirm(`Permanently delete ${b.ref} (${b.name}, ${b.dates})?${holdsStock}\n\nThis can't be undone. No message is sent.`)) return;
    const res = await fetch('/admin/api/bookings/' + b.id, { method: 'DELETE' });
    if (!res.ok) { alert('Delete failed'); return; }
    await load();
  }
  if (a === 'save-fee') void patch(b.id, { deliveryFee: el.querySelector<HTMLInputElement>('[data-f=fee]')?.value ?? '' });
});

// autosave private notes when you click away
$('list').addEventListener('change', (e) => {
  const target = e.target as HTMLTextAreaElement;
  if (target.dataset.f !== 'notes') return;
  const id = target.closest<HTMLElement>('[data-id]')?.dataset.id;
  if (!id) return;
  void fetch('/admin/api/bookings/' + id, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ adminNotes: target.value }) });
});

void load();
setInterval(() => { if (!document.querySelector('textarea:focus, input:focus')) void load(); }, 60000);
