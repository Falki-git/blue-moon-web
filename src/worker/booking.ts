import type { Env } from './index';
import {
  computeTotal, depositEur, loadPricing, currentBookingWindow, fmtWindow,
  MIN_NIGHTS, MAX_GUESTS, DEPOSIT_PCT, SEASON_MONTHS,
} from './pricing';
import {
  insertReservation, listOccupiedDates, rangeOverlapsOccupied,
  getReservation, updateReservationStatus, getSetting, markGuestEmailSent, isBookingOpen,
  getPromoCodeByCode, type PromoCodeRow,
} from './db';
import { applyPromo, isPromoExpired, isValidPromoCode, normalizePromoCode, promoPricesOf } from './promo';
import { todayIso } from './season';
import { signDecisionToken, verifyDecisionToken } from './auth';
import { createGuestFromReservation, detachGuestForReservation } from './guestSync';
import { rangesFromPriceTotal } from './ranges';
import {
  sendEmail, buildOwnerBookingNotification, buildGuestBookingPending,
  buildGuestBookingApproved,
} from './email';

const EMAIL_RE = /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/;

function err(status: number, error: string): Response {
  return Response.json({ ok: false, error }, { status });
}

type PromoLookup = { promo: PromoCodeRow } | { reason: 'promo_invalid' | 'promo_expired' };

/**
 * A code as a guest typed it, checked the way the public booking page checks it: it must
 * exist, be active and not have expired. Case is ignored.
 */
async function lookupGuestPromo(db: D1Database, raw: string): Promise<PromoLookup> {
  const code = normalizePromoCode(raw);
  if (!isValidPromoCode(code)) return { reason: 'promo_invalid' };
  const promo = await getPromoCodeByCode(db, code);
  // A code switched off by hand reads to the guest exactly like one that never existed.
  if (!promo || !promo.active) return { reason: 'promo_invalid' };
  if (isPromoExpired(promo.expires_on, todayIso())) return { reason: 'promo_expired' };
  return { promo };
}

const PROMO_ERRORS = {
  promo_invalid: 'That promo code is not valid.',
  promo_expired: 'That promo code has expired.',
} as const;

/** A refused code, with a `reason` the booking page turns into the guest's language. */
function promoErr(reason: keyof typeof PROMO_ERRORS): Response {
  return Response.json({ ok: false, reason, error: PROMO_ERRORS[reason] }, { status: 400 });
}

/**
 * Checks a promo code for the booking page and returns the season's pricing with it
 * applied, in the same shape /api/availability gives, so the calendar can swap one for
 * the other. The full prices stay as they are; only what is charged changes.
 */
export async function handlePromoCheck(request: Request, env: Env): Promise<Response> {
  const raw = new URL(request.url).searchParams.get('code') ?? '';
  const found = await lookupGuestPromo(env.DB, raw);
  if ('reason' in found) return promoErr(found.reason);

  const pricing = applyPromo(await loadPricing(env.DB), promoPricesOf(found.promo));
  const pricingByMonth: Record<number, { full: number; discount: number }> = {};
  for (const m of SEASON_MONTHS) pricingByMonth[m] = { full: pricing[m]?.full ?? 0, discount: pricing[m]?.discount ?? 0 };
  return Response.json({ ok: true, code: found.promo.code, pricing: pricingByMonth });
}

function diffNights(checkIn: string, checkOut: string): number {
  const [iy, im, id] = checkIn.split('-').map(Number);
  const [oy, om, od] = checkOut.split('-').map(Number);
  const a = new Date(iy, im - 1, id).getTime();
  const b = new Date(oy, om - 1, od).getTime();
  return Math.round((b - a) / 86_400_000);
}

export async function handleAvailability(_request: Request, env: Env): Promise<Response> {
  const pricing = await loadPricing(env.DB);
  const bookable = currentBookingWindow();
  const occ = await listOccupiedDates(env.DB, bookable.start, bookable.end);
  const bookingOpen = await isBookingOpen(env.DB, bookable.season);
  const minAdvanceDaysStr = await getSetting(env.DB, 'min_advance_days');
  const minAdvanceDays = minAdvanceDaysStr !== null ? (parseInt(minAdvanceDaysStr, 10) || 0) : 3;

  const pricingByMonth: Record<number, { full: number; discount: number }> = {};
  for (const m of SEASON_MONTHS) pricingByMonth[m] = { full: pricing[m]?.full ?? 0, discount: pricing[m]?.discount ?? 0 };

  return Response.json({
    ok: true,
    blocked: occ.blocked,
    pending: occ.pending,
    checkoutOnly: occ.checkoutOnly,
    checkinOnly: occ.checkinOnly,
    pendingCheckoutOnly: occ.pendingCheckoutOnly,
    pendingCheckinOnly: occ.pendingCheckinOnly,
    pricing: pricingByMonth,
    season: { start: bookable.start, end: bookable.end },
    seasonYear: bookable.season,
    // The owner opens each season by hand in the admin panel; until then the calendar
    // shows as closed and handleBooking refuses requests.
    bookingOpen,
    minNights: MIN_NIGHTS,
    depositPct: DEPOSIT_PCT,
    minAdvanceDays,
  });
}

export async function handleBooking(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  if (!request.headers.get('content-type')?.includes('application/json')) {
    return err(415, 'Content-Type must be application/json');
  }

  let body: Record<string, unknown>;
  try { body = await request.json(); }
  catch { return err(400, 'Invalid JSON'); }

  if (body['bot-field']) return err(400, 'Bad request');

  const fullName = String(body.fullName ?? '').trim();
  const email    = String(body.email    ?? '').trim();
  const phone    = String(body.phone    ?? '').trim();
  const bodyLang = String(body.lang ?? '').trim().toLowerCase();
  const acceptLang = request.headers.get('Accept-Language') ?? '';
  const language = bodyLang || acceptLang.split(',')[0].split('-')[0].trim() || 'en';
  const country  = String(body.country  ?? '').trim();
  const address  = String(body.address  ?? '').trim();
  const source   = String(body.source   ?? '').trim();
  const childrenAges = String(body.children_ages ?? '').trim();
  const message  = String(body.message  ?? '').trim();
  const checkin  = String(body.checkin  ?? '').trim();
  const checkout = String(body.checkout ?? '').trim();
  const adults   = Number(body.adults);
  const children = Number(body.children ?? 0);
  const tsToken  = String(body['cf-turnstile-response'] ?? '');
  const promoRaw = String(body.promoCode ?? '').trim();

  if (!fullName)                           return err(400, 'Full name is required');
  if (!email || !EMAIL_RE.test(email))     return err(400, 'Valid email is required');
  if (!phone)                              return err(400, 'Phone number is required');
  if (!country)                            return err(400, 'Country is required');
  if (!checkin)                            return err(400, 'Check-in date is required');
  if (!checkout)                           return err(400, 'Check-out date is required');
  if (!Number.isFinite(adults) || adults < 1)   return err(400, 'At least one adult is required');
  if (!Number.isFinite(children) || children < 0) return err(400, 'Children cannot be negative');
  const guests = Math.round(adults) + Math.round(children);
  if (guests > MAX_GUESTS) return err(400, `Maximum ${MAX_GUESTS} guests in total`);

  const bookable = currentBookingWindow();
  const inWindow = (iso: string) => iso >= bookable.start && iso <= bookable.end;
  if (!inWindow(checkin) || !inWindow(checkout)) {
    return err(400, `Dates must be within the season (${fmtWindow(bookable)})`);
  }
  if (!await isBookingOpen(env.DB, bookable.season)) {
    return err(403, 'Online booking is currently closed. Please contact us with any inquiries.');
  }
  const nights = diffNights(checkin, checkout);
  if (nights < MIN_NIGHTS) {
    return err(400, `Minimum stay is ${MIN_NIGHTS} nights`);
  }

  const minAdvanceDaysStr = await getSetting(env.DB, 'min_advance_days');
  const minAdvanceDays = minAdvanceDaysStr !== null ? (parseInt(minAdvanceDaysStr, 10) || 0) : 3;
  if (minAdvanceDays > 0) {
    const now = new Date();
    const minDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + minAdvanceDays));
    const minCheckin = `${minDate.getUTCFullYear()}-${String(minDate.getUTCMonth() + 1).padStart(2, '0')}-${String(minDate.getUTCDate()).padStart(2, '0')}`;
    if (checkin < minCheckin) {
      return err(400, `Bookings must be made at least ${minAdvanceDays} day${minAdvanceDays !== 1 ? 's' : ''} before check-in`);
    }
  }

  const tsForm = new FormData();
  tsForm.append('secret',   env.TURNSTILE_SECRET_KEY);
  tsForm.append('response', tsToken);
  tsForm.append('remoteip', request.headers.get('CF-Connecting-IP') ?? '');
  const tsRes  = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body: tsForm });
  const tsData = await tsRes.json() as { success: boolean };
  if (!tsData.success) return err(400, 'Security check failed. Please try again.');

  // Checked again here rather than trusting the page: the code may have expired or been
  // deleted since the guest applied it.
  let promo: PromoCodeRow | null = null;
  if (promoRaw) {
    const found = await lookupGuestPromo(env.DB, promoRaw);
    if ('reason' in found) return promoErr(found.reason);
    promo = found.promo;
  }

  const sitePricing = await loadPricing(env.DB);
  const pricing = promo ? applyPromo(sitePricing, promoPricesOf(promo)) : sitePricing;
  const total = computeTotal(checkin, checkout, pricing);
  if (total.nights !== nights) return err(400, 'Inconsistent dates');

  if (await rangeOverlapsOccupied(env.DB, checkin, checkout)) {
    return err(409, 'Those dates were just taken — please choose another range.');
  }

  const id = crypto.randomUUID();
  const decisionToken = await signDecisionToken(id, 'approve', env);

  await insertReservation(env.DB, {
    id, status: 'pending',
    full_name: fullName, email, phone: phone || null, language: language || null,
    country: country || null, address: address || null, source: source || null,
    guests, adults: Math.round(adults), children: Math.round(children),
    children_ages: childrenAges || null,
    check_in: checkin, check_out: checkout, nights,
    total_eur: total.totalEur,
    full_total_eur: total.fullTotalEur,
    discount_pct: total.discountPct,
    pricing_snapshot: JSON.stringify(rangesFromPriceTotal(total, checkin)),
    message: message || null,
    promo_code: promo?.code ?? null,
    decision_token: decisionToken,
  });

  const row = await getReservation(env.DB, id);
  if (!row) return err(500, 'Failed to record reservation');

  const origin = new URL(request.url).origin;
  const approveToken = await signDecisionToken(id, 'approve', env);
  const declineToken = await signDecisionToken(id, 'decline', env);
  const links = {
    approve: `${origin}/booking/confirm?token=${approveToken}`,
    decline: `${origin}/booking/confirm?token=${declineToken}`,
  };

  const ownerMsg = buildOwnerBookingNotification(row, links);
  const ownerRes = await sendEmail(env, {
    to: env.CONTACT_TO_EMAIL, replyTo: email,
    subject: ownerMsg.subject, html: ownerMsg.html, text: ownerMsg.text,
  });
  if (!ownerRes.ok) {
    console.error('Resend owner email failed:', await ownerRes.text());
    return err(502, 'Failed to send notification. Please try again.');
  }

  const guestMsg = buildGuestBookingPending(row, language);
  ctx.waitUntil(
    sendEmail(env, {
      to: email, replyTo: env.CONTACT_TO_EMAIL,
      subject: guestMsg.subject, html: guestMsg.html, text: guestMsg.text,
    }).then(r => { if (!r.ok) r.text().then(t => console.error('Resend guest pending failed:', r.status, t)); })
      .catch(e => console.error('Resend guest pending failed:', e))
  );

  // Both booking-time mails have now gone out, so the admin dashboard shows the pair
  // as "Resend booking received mail" rather than offering a first send.
  await markGuestEmailSent(env.DB, id, 'received');

  return Response.json({ ok: true, reservationId: id });
}

function decisionPage(title: string, body: string): Response {
  const html = `<!doctype html><html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title} — Blue Moon Apartment</title>
<style>
  body { font-family: system-ui, sans-serif; background: #EAF6FC; color: #1a2a3a; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; padding: 1rem; }
  .card { background: #fff; border-radius: 20px; box-shadow: 0 4px 24px rgba(8,22,40,0.13); padding: 2.5rem; max-width: 480px; text-align: center; }
  h1 { color: #1A5FAD; margin: 0 0 1rem; font-size: 1.6rem; }
  p { color: #5a7080; margin: 0.5rem 0; }
  a { display: inline-block; margin-top: 1.5rem; background: #1A5FAD; color: #fff; padding: 10px 20px; border-radius: 50px; text-decoration: none; font-weight: 700; }
</style></head><body><div class="card"><h1>${title}</h1>${body}<a href="https://bluemoonmandre.eu/admin">Open admin →</a></div></body></html>`;
  return new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
}

export async function handleDecision(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const url = new URL(request.url);
  const token = url.searchParams.get('token');
  if (!token) return decisionPage('Invalid link', '<p>This link is missing a token.</p>');

  const v = await verifyDecisionToken(token, env);
  if (!v) return decisionPage('Invalid or expired link', '<p>Please use the admin page to act on this reservation.</p>');

  const row = await getReservation(env.DB, v.reservationId);
  if (!row) return decisionPage('Reservation not found', '<p>It may have been deleted.</p>');

  if (row.status !== 'pending') {
    return decisionPage(
      'Already decided',
      `<p>This reservation is already <strong>${row.status}</strong>. No change made.</p>`,
    );
  }

  const newStatus = v.action === 'approve' ? 'confirmed' : 'declined';
  await updateReservationStatus(env.DB, v.reservationId, newStatus);

  const updated = { ...row, status: newStatus } as typeof row;

  // Deliberately swallowed: this renders a page to the owner after the status has already
  // changed and the guest mail is on its way, so a propagation failure must not turn into
  // an error screen suggesting nothing happened. The row can be added by hand afterwards
  // from admin -> Booking -> "Add to guest data".
  try {
    if (newStatus === 'confirmed') await createGuestFromReservation(env.DB, updated);
    else await detachGuestForReservation(env.DB, v.reservationId);
  } catch (e) {
    console.error('Guest-data propagation failed for', v.reservationId, e);
  }

  if (newStatus === 'confirmed') {
    await markGuestEmailSent(env.DB, v.reservationId, 'approved');
    const guestMsg = buildGuestBookingApproved(updated, updated.language ?? 'en');
    ctx.waitUntil(
      sendEmail(env, {
        to: row.email, replyTo: env.CONTACT_TO_EMAIL,
        subject: guestMsg.subject, html: guestMsg.html, text: guestMsg.text,
      }).then(r => { if (!r.ok) r.text().then(t => console.error('Resend guest decision failed:', r.status, t)); })
        .catch(e => console.error('Resend guest decision failed:', e))
    );
  }

  return decisionPage(
    newStatus === 'confirmed' ? 'Reservation approved' : 'Reservation declined',
    `<p>${newStatus === 'confirmed' ? `Confirmation email sent to <strong>${row.email}</strong>.` : 'No automated email sent — send a personalised reply directly.'}</p>
     <p>Dates ${row.check_in} → ${row.check_out} are now <strong>${newStatus === 'confirmed' ? 'blocked' : 'released'}</strong>.</p>`,
  );
}
