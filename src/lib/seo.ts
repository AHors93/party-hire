// What Google sees: the homepage with your business name and area filled in on the server,
// plus robots.txt and sitemap.xml.
import type { Config } from './config';
import type { Photo, Review } from '../shared/types';

type SeoConfig = Pick<
  Config,
  'businessName' | 'contactPhone' | 'serviceArea' | 'areasCovered' | 'maxDeliveryMiles' | 'tablePrice' | 'chairPrice' | 'homePostcode'
>;

const esc = (s: string): string =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const money = (n: number): string => '£' + n.toFixed(2);

export interface Showcase {
  photos: Photo[];
  reviews: Review[];
}

const MAX_GALLERY = 12;
const MAX_REVIEWS = 6;

function galleryHtml(photos: Photo[]): string {
  if (!photos.length) return '';
  const items = photos.slice(0, MAX_GALLERY).map((p) => `
          <figure class="shot">
            <img src="/photos/${encodeURIComponent(p.file)}" alt="${esc(p.caption || 'Our tables and chairs set up for an event')}" loading="lazy" decoding="async" />
            ${p.caption ? `<figcaption>${esc(p.caption)}</figcaption>` : ''}
          </figure>`).join('');
  return `<section class="section section-alt" id="gallery">
    <div class="container">
      <h2 class="section-title">Real events, real setups</h2>
      <p class="section-lede">A few of the parties, workshops and events our tables and chairs have been to.</p>
      <div class="gallery">${items}
      </div>
    </div>
  </section>
  `;
}

function reviewsHtml(reviews: Review[]): string {
  if (!reviews.length) return '';
  const items = reviews.slice(0, MAX_REVIEWS).map((r) => `
          <figure class="review">
            <div class="stars" aria-label="${r.stars} out of 5 stars">${'★'.repeat(r.stars)}<span>${'★'.repeat(5 - r.stars)}</span></div>
            <blockquote>${esc(r.text)}</blockquote>
            <figcaption>${esc(r.name)}</figcaption>
          </figure>`).join('');
  return `<section class="section section-alt" id="reviews">
    <div class="container">
      <h2 class="section-title">What customers say</h2>
      <div class="reviews">${items}
      </div>
    </div>
  </section>
  `;
}

export function renderHome(template: string, cfg: SeoConfig, baseUrl: string, showcase: Showcase = { photos: [], reviews: [] }): string {
  const area = cfg.serviceArea;
  // Don't repeat "table & chair hire" if the business name already says it
  const saysWhatItIs = /table/i.test(cfg.businessName) && /chair/i.test(cfg.businessName);
  const title = saysWhatItIs
    ? `${cfg.businessName}${area ? ` in ${area}` : ''} | Book Online`
    : area
      ? `${cfg.businessName} | Table & Chair Hire in ${area}`
      : `${cfg.businessName} – Table & Chair Hire, Book Online`;
  const description =
    `Table and chair hire for parties, workshops and events${area ? ` in ${area}` : ''}. Tables from ${money(cfg.tablePrice)} and chairs from ${money(cfg.chairPrice)} a day, ` +
    `delivered and collected${cfg.maxDeliveryMiles > 0 && cfg.homePostcode ? ` within ${cfg.maxDeliveryMiles} miles` : ''}. Check availability and book online.`;
  const url = baseUrl + '/';

  const business: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@type': 'LocalBusiness',
    name: cfg.businessName,
    description,
    url,
    priceRange: `From ${money(cfg.chairPrice)}`,
    logo: `${baseUrl}/img/logo.png`,
    image: `${baseUrl}/img/og.png`,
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
    `<meta property="og:image" content="${esc(baseUrl)}/img/og.png" />`,
    `<meta property="og:image:width" content="1200" />`,
    `<meta property="og:image:height" content="630" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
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
    .replaceAll('<!--AREA_BASED-->', area ? ` in ${esc(area)}` : ' locally')
    .replace('<!--GALLERY-->', galleryHtml(showcase.photos))
    .replace('<!--REVIEWS-->', reviewsHtml(showcase.reviews))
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
