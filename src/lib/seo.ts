// What Google sees: the homepage with your business name and area filled in on the server,
// plus robots.txt and sitemap.xml.
import type { Config } from './config';

type SeoConfig = Pick<
  Config,
  'businessName' | 'contactPhone' | 'serviceArea' | 'areasCovered' | 'maxDeliveryMiles' | 'tablePrice' | 'chairPrice' | 'homePostcode'
>;

const esc = (s: string): string =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const money = (n: number): string => '£' + n.toFixed(2);

export function renderHome(template: string, cfg: SeoConfig, baseUrl: string): string {
  const area = cfg.serviceArea;
  // Don't repeat "table & chair hire" if the business name already says it
  const saysWhatItIs = /table/i.test(cfg.businessName) && /chair/i.test(cfg.businessName);
  const title = saysWhatItIs
    ? `${cfg.businessName}${area ? ` in ${area}` : ''} | Book Online`
    : area
      ? `${cfg.businessName} | Table & Chair Hire in ${area}`
      : `${cfg.businessName} – Table & Chair Hire, Book Online`;
  const description =
    `Party table and chair hire${area ? ` in ${area}` : ''}. Tables from ${money(cfg.tablePrice)} and chairs from ${money(cfg.chairPrice)} a day, ` +
    `delivered and collected${cfg.maxDeliveryMiles > 0 && cfg.homePostcode ? ` within ${cfg.maxDeliveryMiles} miles` : ''}. Check availability and book online.`;
  const url = baseUrl + '/';

  const business: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@type': 'LocalBusiness',
    name: cfg.businessName,
    description,
    url,
    priceRange: `From ${money(cfg.chairPrice)}`,
  };
  if (cfg.contactPhone) business.telephone = cfg.contactPhone;
  const places = cfg.areasCovered.length ? cfg.areasCovered : area ? [area] : [];
  if (places.length) business.areaServed = places.map((name) => ({ '@type': 'Place', name }));

  const head = [
    `<link rel="canonical" href="${esc(url)}" />`,
    `<meta property="og:type" content="website" />`,
    `<meta property="og:title" content="${esc(title)}" />`,
    `<meta property="og:description" content="${esc(description)}" />`,
    `<meta property="og:url" content="${esc(url)}" />`,
    // JSON inside <script>: stop "</script>" in a setting from ending the tag
    `<script type="application/ld+json">${JSON.stringify(business).replace(/</g, '\\u003c')}</script>`,
  ].join('\n  ');

  const areaFaq = places.length
    ? `<details>
          <summary>Which areas do you cover?</summary>
          <p>We're based in ${esc(area || places[0])} and deliver to ${esc(places.join(', '))}${
            cfg.maxDeliveryMiles > 0 ? `, and anywhere else within about ${cfg.maxDeliveryMiles} miles` : ''
          }. Enter your postcode in the booking form to see the delivery price straight away.</p>
        </details>
        `
    : '';

  return template
    .replace(/<title>[^<]*<\/title>/, `<title>${esc(title)}</title>`)
    .replace(/<meta name="description" content="[^"]*" \/>/, `<meta name="description" content="${esc(description)}" />`)
    .replace('<!--SEO_HEAD-->', head)
    .replace('<!--AREA_EYEBROW-->', area ? ` in ${esc(area)}` : '')
    .replace('<!--AREA_LEDE-->', area ? ` across ${esc(area)}` : '')
    .replace('<!--AREA_FAQ-->', areaFaq)
    .replace('<!--AREA_BASED-->', area ? ` in ${esc(area)}` : ' locally')
    .replace(/<span data-biz>[^<]*<\/span>/g, `<span data-biz>${esc(cfg.businessName)}</span>`);
}

export function robotsTxt(baseUrl: string): string {
  return ['User-agent: *', 'Allow: /', 'Disallow: /admin', 'Disallow: /api/', 'Disallow: /b/', '', `Sitemap: ${baseUrl}/sitemap.xml`, ''].join('\n');
}

export function sitemapXml(baseUrl: string): string {
  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
    `  <url><loc>${esc(baseUrl)}/</loc><changefreq>weekly</changefreq></url>\n` +
    '</urlset>\n'
  );
}
