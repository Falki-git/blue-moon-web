import type { Env } from './index';
import { esc, emailShell, detailRow, detailTable, sectionHeading } from './email';
import { getTranslations, INTL_LOCALE_MAP, type SupportedLang, SUPPORTED_LANGS } from '../i18n/utils';
import { MAX_GUESTS, currentBookingWindow, fmtWindow } from './pricing';

const EMAIL_RE     = /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/;
const FROM         = 'Blue Moon Apartment <reservations@bluemoonmandre.eu>';

const LANG_MAP: Record<string, string> = {
  en: 'English', hr: 'Croatian', de: 'German',
  si: 'Slovenian', it: 'Italian', pl: 'Polish', cz: 'Czech',
};

function err(status: number, error: string): Response {
  return Response.json({ ok: false, error }, { status });
}

function addDays(dateStr: string, days: number): string {
  const d = new Date(dateStr);
  d.setDate(d.getDate() + days);
  return d.toISOString().split('T')[0];
}

export async function handleContact(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  if (!request.headers.get('content-type')?.includes('application/json')) {
    return err(415, 'Content-Type must be application/json');
  }

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return err(400, 'Invalid JSON');
  }

  if (body['bot-field']) return err(400, 'Bad request');

  const fullName = String(body.fullName ?? '').trim();
  const email    = String(body.email    ?? '').trim();
  const checkin  = String(body.checkin  ?? '').trim();
  const checkout = String(body.checkout ?? '').trim();
  const guests   = body.guests ? Number(body.guests) : null;
  const phone    = String(body.phone    ?? '').trim();
  const bodyLang = String(body.lang ?? '').trim().toLowerCase();
  const acceptLang = request.headers.get('Accept-Language') ?? '';
  const langCode = (bodyLang || acceptLang.split(',')[0].split('-')[0].trim() || 'en') as SupportedLang;
  const language = SUPPORTED_LANGS.includes(langCode) ? langCode : 'en' as SupportedLang;
  const children = String(body.children ?? '').trim();
  const message  = String(body.message  ?? '').trim();
  const tsToken  = String(body['cf-turnstile-response'] ?? '');

  if (!fullName)                       return err(400, 'Full name is required');
  if (!email || !EMAIL_RE.test(email)) return err(400, 'Valid email is required');
  if (!message)                        return err(400, 'Message is required');

  // Check-in may fall up to three days before the season ends, check-out from three
  // days after it starts.
  const season = currentBookingWindow();
  const checkinRange  = { start: season.start, end: addDays(season.end, -3) };
  const checkoutRange = { start: addDays(season.start, 3), end: season.end };
  if (checkin && (checkin < checkinRange.start || checkin > checkinRange.end)) {
    return err(400, `Check-in must be within the season (${fmtWindow(checkinRange)})`);
  }
  if (checkout && (checkout < checkoutRange.start || checkout > checkoutRange.end)) {
    return err(400, `Check-out must be within the season (${fmtWindow(checkoutRange)})`);
  }
  if (checkin && checkout && checkout < addDays(checkin, 5)) {
    return err(400, 'Minimum stay is 5 nights');
  }
  if (guests !== null && (guests < 1 || guests > MAX_GUESTS)) {
    return err(400, `Guests must be between 1 and ${MAX_GUESTS}`);
  }

  // Turnstile verification
  const tsForm = new FormData();
  tsForm.append('secret', env.TURNSTILE_SECRET_KEY);
  tsForm.append('response', tsToken);
  tsForm.append('remoteip', request.headers.get('CF-Connecting-IP') ?? '');

  const tsRes  = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body: tsForm });
  const tsData = await tsRes.json() as { success: boolean };
  if (!tsData.success) return err(400, 'Security check failed. Please try again.');

  const lang   = LANG_MAP[language as string] ?? language;
  const nights = (checkin && checkout)
    ? Math.round((new Date(checkout).getTime() - new Date(checkin).getTime()) / 86_400_000)
    : null;

  // Owner notification email
  const ownerRows = [
    detailRow('Name',     `<strong>${esc(fullName)}</strong>`),
    detailRow('Email',    `<a href="mailto:${esc(email)}" style="color:#1A5FAD;text-decoration:none;">${esc(email)}</a>`),
    phone         ? detailRow('Phone',    esc(phone))       : null,
    detailRow('Language', esc(lang)),
    checkin       ? detailRow('Check-in', esc(checkin))     : null,
    checkout      ? detailRow('Check-out', esc(checkout))   : null,
    nights !== null ? detailRow('Nights', String(nights))   : null,
    guests !== null ? detailRow('Guests', String(guests))   : null,
    children      ? detailRow('Children', esc(children))    : null,
    message       ? detailRow('Message', `<em>${esc(message)}</em>`) : null,
  ].filter((s): s is string => s !== null).join('\n');

  const ownerHtml = emailShell(`
<div style="font-family:Georgia,'Times New Roman',serif;font-size:26px;font-weight:bold;color:#081628;margin:0 0 8px;">New Inquiry</div>
<p style="margin:0 0 20px;font-size:15px;color:#5a7080;">A guest sent a message via the contact form.</p>
${sectionHeading('Message Details')}
${detailTable(ownerRows)}`);

  const ownerText = [
    'New Message',
    `Name: ${fullName}`,
    `Email: ${email}`,
    phone         ? `Phone: ${phone}`         : null,
    `Language: ${lang}`,
    checkin       ? `Check-in: ${checkin}`    : null,
    checkout      ? `Check-out: ${checkout}`  : null,
    nights !== null ? `Nights: ${nights}`     : null,
    guests !== null ? `Guests: ${guests}`     : null,
    children      ? `Children: ${children}`   : null,
    message       ? `Message: ${message}`     : null,
  ].filter(Boolean).join('\n');

  const ownerRes = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { 'Authorization': `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from: FROM,
      to: env.CONTACT_TO_EMAIL,
      reply_to: email,
      subject: checkin && checkout
        ? `New message — ${fullName} (${checkin} → ${checkout})`
        : `New message — ${fullName}`,
      html: ownerHtml,
      text: ownerText,
    }),
  });

  if (!ownerRes.ok) {
    console.error('Resend owner email failed:', await ownerRes.text());
    return err(502, 'Failed to send message. Please try again.');
  }

  // Guest acknowledgment — fire-and-forget, never blocks the response
  const T = getTranslations(language);
  const em = T.email;
  const firstName = fullName.split(' ')[0];

  const guestSummaryRows = [
    checkin       ? detailRow(em.tableCheckin,  esc(checkin))  : null,
    checkout      ? detailRow(em.tableCheckout, esc(checkout)) : null,
    nights !== null ? detailRow(em.tableNights, String(nights)) : null,
    guests !== null ? detailRow(em.tableGuests, String(guests)) : null,
  ].filter((s): s is string => s !== null).join('\n');

  const guestHtml = emailShell(`
<div style="font-family:Georgia,'Times New Roman',serif;font-size:26px;font-weight:bold;color:#081628;margin:0 0 12px;">${esc(em.contactAckHeading.replace('{{name}}', firstName))}</div>
<p style="margin:0 0 24px;font-size:15px;color:#1a2a3a;line-height:1.6;">${esc(em.contactAckBody)}</p>
${guestSummaryRows ? `${sectionHeading(em.contactAckSection)}${detailTable(guestSummaryRows)}` : ''}
<p style="margin:0;font-size:14px;color:#5a7080;">In the meantime, feel free to explore our <a href="https://bluemoonmandre.eu/gallery" style="color:#1A5FAD;text-decoration:none;">gallery</a> or learn more about <a href="https://bluemoonmandre.eu/about-mandre" style="color:#1A5FAD;text-decoration:none;">Mandre</a>.</p>`);

  const guestText = [
    em.contactAckHeading.replace('{{name}}', firstName),
    '',
    em.contactAckBody,
    checkin       ? `\n${em.tableCheckin}:  ${checkin}`     : null,
    checkout      ? `${em.tableCheckout}: ${checkout}`      : null,
    nights !== null ? `${em.tableNights}:  ${nights}`       : null,
    guests !== null ? `${em.tableGuests}:  ${guests}`       : null,
    '',
    '--',
    'Goran Falkoni',
    'Blue Moon Apartment',
    'E: bluemoon.mandre@gmail.com',
    'T: +385 91 469 1204',
  ].filter((s): s is string => s !== null).join('\n');

  ctx.waitUntil(
    fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: FROM,
        to: email,
        reply_to: env.CONTACT_TO_EMAIL,
        subject: em.contactAckSubject,
        html: guestHtml,
        text: guestText,
      }),
    }).then(r => { if (!r.ok) r.text().then(t => console.error('Resend guest ack failed:', r.status, t)); })
      .catch(err => console.error('Resend guest ack failed:', err))
  );

  return Response.json({ ok: true });
}
