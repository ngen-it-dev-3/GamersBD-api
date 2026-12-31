# GamersBD API Documentation

## Health
GET /api/health

## Auth
POST /api/auth/register
POST /api/auth/login

## Orders
POST /api/orders/checkout

Checkout accepts a cart item array, contact name/email (email is required for
guest checkout), shipping address, and payment method. Prices, stock, shipping,
tax, totals, and order ownership are validated by the API. New guest customers
are registered and signed in automatically; the API emails their temporary
password. An email that already belongs to an account must sign in before use.
Order listing and management endpoints require an authenticated admin/support
account. The legacy `editor` role retains its previous order/support access.

### Coupon quote
POST /api/coupons/validate

Send `{ "code": "SAVE10", "items": [{ "product": "<productId>", "quantity": 1 }] }`.
The server loads active product prices and stock, checks coupon date/usage limits,
and returns a quote with subtotal, tax, shipping, discount, and total. Checkout
revalidates and claims the coupon usage atomically; the browser's quote is never
trusted for order creation. Admin/Marketing coupon management is available at
`GET/POST /api/coupons`, `PUT /api/coupons/:id`, and
`PATCH /api/coupons/:id/active`.

### Product promotion campaigns
Public storefront data is available from `GET /api/promotions` and
`GET /api/promotions/:slug`. Marketing staff with `marketing:manage` can manage
drafts through `GET /api/promotions/admin` and `POST /api/promotions`,
edit drafts with `PUT /api/promotions/:id`, activate/deactivate with
`PATCH /api/promotions/:id/active`, and delete inactive drafts with
`DELETE /api/promotions/:id`. Campaign discounts update the selected products'
actual product and variant sale prices, which are used for catalog, cart,
coupon quotes, and checkout. Deactivation restores the saved pre-campaign
prices; a product cannot be changed or assigned to another live campaign until
the current campaign is deactivated.

### Returns and warranty
POST /api/after-sales/orders/:orderId/requests (customer JWT)

Submit a `return` or `warranty` request after the order is delivered. A request
contains `type`, `reason`, `items` (`product` ID and quantity), `details`,
`unusedOriginalPackaging`, `productOpened`, and optional HTTPS `evidenceUrls`.
Returns are limited to 7 days after delivery; damaged/wrong-item reports must be
within 24 hours. Perishable, expired, final-sale, and non-returnable items are
excluded. Opened hygiene products and used changed-mind returns are excluded.
Warranty eligibility uses the product's configured `warrantyMonths` from
delivery; products without a warranty cannot start a claim. Warranty claims
must identify a manufacturing defect; physical damage, misuse/negligence, and
unauthorized repair are excluded.

Admins/Support staff review requests at `GET /api/after-sales/admin` and progress
them with `PATCH /api/after-sales/admin/:orderId/:requestId`. Supported actions
include approve/reject, receive for inspection, repair, replacement, refund
approval, recording refund initiation, and completion. Rejections and refund
approvals require a staff note; refund approvals must record the shipping-fee
decision. Online refunds must use the original payment method; COD refunds
must record an agreed bKash/Nagad/Rocket, bank transfer, store-credit, or wallet
method. Refund initiation must be recorded 3–7 business days after staff
approval; the API records a 7-business-day target from approval. Refund
initiation is an auditable staff record only: it does not call a gateway or
confirm settlement. Staff must settle the refund externally and record the
reference; the interface explicitly distinguishes this record from gateway
settlement. Actual settlement may take longer.

Product editors configure perishable, hygiene, final-sale/non-returnable,
expiry date, and warranty month fields in product create/edit screens. Existing
products default to non-perishable, non-hygiene, non-final-sale and no warranty;
staff should review catalog policy data before accepting claims.

## Products
GET /api/products
POST /api/products (JWT required)

Products may include up to 50 `variants`. Each variant has a label, SKU,
optional price/discount/image overrides, active state, stock, and up to 10
name/value attributes (such as color, size, or edition). Product `stock` is
maintained as the aggregate of active variant stock. When a product has
variants, cart and checkout requests must include the selected `variantId`.
Prices and stock are resolved on the server for cart totals, coupon quotes,
order placement, and stock reservation; order items retain the selected
variant details at checkout. Product video URLs are stored in the `videos`
array and must use HTTPS.

`GET /api/cart` returns the selected variant's effective price, stock, SKU,
attributes, and image. `POST /api/cart/add` accepts `productId`, `quantity`,
and optional `variantId`; `PUT /api/cart/update/:itemId` rechecks the selected
inventory. Guest carts are stored in the browser until checkout or account
sign-in.

### Storefront features
Product comparison is available to guests and stores up to four selected
product IDs in browser storage; `/compare` loads current product data and
displays price, stock, category, platform, warranty, specifications, and
features. Recently viewed products are recorded and shown only after the
customer opts in to browsing activity tracking. Kids-store product views and
recently viewed history are always suppressed. The storefront language
switcher persists English/Bangla UI selection; catalog content is not
translated.

Site settings (`GET /api/settings`) provide the editable customer-page copy.
Admin users can update `contactPageContent`, `supportContent`, `shippingInfo`,
`returnPolicy`, `privacyPolicy`, `termsOfService`, and `buyingGuideContent`
through `PUT /api/settings`. The storefront renders these as plain text with
line breaks; FAQ and blog content continue to use their existing admin flows.

## Category landing pages
GET /api/categories/landing/:slug?page=1&limit=24

Returns an active top-level category, its direct subcategories, and one page of
active products assigned to the category or any descendant category. `page`
defaults to 1; `limit` defaults to 24 and must be between 1 and 48. A page
beyond the final page is clamped to the last page. Each product includes its
category path so storefront filters can include nested subcategories.
Supported storefront slugs are `gaming`, `sports`, `kids-zone`, and `fitness`;
the Kids route also resolves legacy `kids` and `kid-zone` slugs. Responses are
not cached so admin edits are visible immediately.

The response includes `productCount` and `pagination` (`page`, `limit`, `total`,
`pages`) along with the category, direct subcategories, and products.

Admin/Product Editor category updates (`PUT /api/categories/:id`, JWT with
`admin` or `product_editor` role) may
include a `landingPage` object containing `eyebrow`, `title`, `highlight`,
`description`, `heroNote`, `guideEyebrow`, `guideTitle`, and
`guideDescription`. It may also include up to 20 `sections`, each with a unique
ID, type, `enabled`, `order`, `eyebrow`, `title`, `description`, `image`,
`buttonText`, `buttonUrl`, and `productLimit`. The seven built-in section IDs
(`trending`, `subcategories`, `catalog`, `collections`, `top-rated`, `guide`,
and `value-props`) retain their matching types and can be edited, hidden,
reordered, or removed; saving an empty array removes all sections. Add-on sections use `product-strip`, `category-grid`,
`editorial`, or `text` types. Section image URLs must be supported image URLs;
button URLs must be site paths or HTTPS URLs. The admin category editor saves
these settings to the category document, and all four storefront landing routes
render the enabled sections in configured order. Existing category image,
banner, subcategory descriptions, and SEO fields remain editable through
category management.

## Shopping Assistant
POST /api/assistant/chat

The request accepts `message` and up to 8 history items (`role` and `content`).
The server uses `GEMINI_API_KEY` and optional `GEMINI_MODEL` (defaults to
`gemini-4-neon`); do not expose the provider key in browser code. Product
context is selected from active catalog records, and the assistant is
instructed not to invent price, stock, delivery, warranty, or return-policy
facts. The endpoint is rate-limited.

## Payment Verification
POST /api/orders/verify-payment currently returns `503` without changing order
state. It is not a payment callback and must remain disabled.

### bKash sandbox checkout
Configure these values in the API host's secret manager (never in browser
environment variables): `BKASH_USERNAME`, `BKASH_PASSWORD`, `BKASH_APP_KEY`,
`BKASH_APP_SECRET`, `BKASH_CALLBACK_URL`, and `FRONTEND_URL`. The callback must
be a public HTTPS URL ending in `/api/bkash/callback`; `FRONTEND_URL` must be
the public storefront origin.

`POST /api/orders/:id/bkash` requires the order owner's JWT and an existing
pending bKash order. It takes no amount from the browser; the server uses the
stored order total and returns `{ "success": true, "redirectUrl": "..." }`.
Repeated calls resume the same provider checkout rather than creating another
payment.

`GET /api/bkash/callback?paymentID=...&status=...&signature=...` is the public
provider callback. The API checks the stored signature, executes only a
success callback, and verifies the provider payment ID, invoice, BDT amount,
currency, `sale` intent, completed status, and transaction ID before marking
an order paid.
Failure/cancellation is confirmed with the provider before order cancellation
and stock release. An uncertain provider result remains pending for support
review and is never treated as a successful payment.

An unpaid bKash order reserves stock for 24 hours. A server-side reconciler
checks expired reservations every 5 minutes, confirms provider state before
releasing stock when a payment was started, and releases unused reservations.
If the provider result is uncertain, the order and stock remain pending for
review rather than risking overselling. Customer cancellation restores stock
and releases an unpaid coupon usage; admin cancellation now releases the
coupon usage as well.

## Image uploads
POST /api/uploads/image (JWT required for staff roles allowed to upload assets)

Send a `multipart/form-data` request with the image file in the `image` field.
JPEG, PNG, GIF, and WebP files up to 5MB are supported. The response includes
the public image URL; save that URL in the product or other record's image field.
The image itself is stored by the server under `/upload`. Set `UPLOAD_DIR` to
the exact path of a persistent mounted volume in production (for example, the
mount path configured for your Render disk); otherwise files on ephemeral
hosting may be removed when the server restarts or redeploys. The volume must be
mounted before the API starts, and the API process must have read/write access.
After configuring it, upload missing images again: existing database URLs do
not restore files that have already been removed from ephemeral storage.

### Product Body
{
  "title": "PS5 Controller",
  "price": 6500,
  "category": "Gaming",
  "image": "https://your-api-host/upload/your-image.jpg"
}

## Staff roles and audit history

The admin user manager can assign these staff roles. Public registration does
not accept a requested role; staff accounts are created through the admin-only
`POST /api/users` endpoint.

| Role | API permissions |
| --- | --- |
| `admin` | All protected staff operations |
| `product_editor` | Product, category, brand, and image-asset management |
| `marketing` | Coupons, homepage promotions, blogs, FAQs, dashboard analytics, and image assets |
| `support` | Orders, after-sales requests, and customer contact messages |

`GET /api/audit-logs?page=1&limit=25` is admin-only and returns paginated
product creation and price/discount/stock/variant changes with the actor and
before/after values. Product write requests return `503` with an explicit
message if the write succeeded but the audit record could not be persisted;
check the product before retrying such a request.

## Privacy and consent-based tracking

The storefront displays Privacy settings on every customer page. Tracking
defaults to off. Current consent version 3 is required before activity is
recorded; existing visitors must opt in again because the collected details
changed. After opt-in, the server stores the browser name and latest IP address,
looks up an approximate country from a local MaxMind GeoLite2 country database,
records the device time zone sent with each event, and stores AI chat prompts
and assistant replies. The IP is not sent to an external geolocation service,
and precise GPS location is not collected.
Location may be inaccurate or unavailable. Activity is linked to a random UUID
v4 browser ID and, when the visitor is signed in, the associated account.
Product views, comparisons, wishlist additions, and cart additions are recorded
only with current consent.
Product/category ancestry is checked on the server so a client cannot report a
Kids product as belonging to another store. Kids activity is never stored.
Tracking documents retain at most 500 events and expire 90 days after the
latest activity. Turning tracking off deletes the full tracking record.
Customer 360 displays country-level IP estimates and links to MaxMind for GeoLite2
database attribution.
Legacy product, blog, and FAQ view counters are no longer incremented on
ordinary page loads because those requests do not prove consent. Use the
consented anonymous event history for eligible product activity.

- `POST /api/tracking/consent` with `{ browserId, consent, consentVersion: 3, pathname, categorySlug? }`
  saves or withdraws consent. Version 3 is required when enabling tracking.
- `POST /api/tracking/events` accepts an opted-in event type (`product_view`,
  `category_visit`, `compare`, `wishlist`, `cart_add`, `search`, or `ai_chat`),
  store, and optional product/category reference and `clientTimeZone`. AI chat
  event metadata contains the prompt and assistant response. The server derives
  the IP address and browser name from the request; it rejects requests without
  current consent.
- `GET /api/tracking/journey/user/:userId` and
  `GET /api/tracking/journey/:browserId` require the `marketing:manage`
  permission. Their journey response includes `clientDetails` with the latest
  browser name, IP address, approximate country/country code, device time zone,
  and last-seen time. The user journey also includes the customer's current
  wishlist and cart products with image paths; tracked product events include
  product names and image paths when the product still exists. The random
  browser ID remains an internal lookup key and is not shown in the Customer
  360 overview.
- `DELETE /api/tracking/data/:browserId` deletes server-side history. The
  privacy control also clears browser-local recently viewed products and the
  local browser ID when tracking is turned off.

## Email and push notification queue

Order confirmation and order-status emails are placed in the MongoDB
notification queue. Queue delivery retries up to five times, deduplicates
notifications by channel/recipient/event key, and removes recipient/body data
after successful delivery. Failed or pending records expire after 90 days.
The notification worker starts with the Express server after MongoDB connects.

Promotional messages are opt-in per channel. When enabled, the server enforces
the confirmed limit of three promotional messages per recipient/channel per
Dhaka calendar day and quiet hours from 21:00 to 08:00 `Asia/Dhaka`.
Transactional order, payment, and security messages bypass those promotional
limits. Promotional email includes an unsubscribe link; push payloads expose an
unsubscribe action. Unsubscribe disables pending promotions for that channel.

Customers can manage preferences at `/account/notifications`:

- `GET /api/notifications/preferences` reads authenticated account preferences.
- `PUT /api/notifications/preferences` accepts `{ channel: "email" | "push",
  enabled: boolean }`. Push requires a saved browser subscription.
- `POST /api/notifications/push-subscriptions` accepts a Web Push subscription
  from the signed-in customer. Only HTTPS endpoints from known public push
  providers are accepted. `DELETE` on the same path accepts its endpoint.
- `GET` or `POST /api/notifications/unsubscribe` accepts a signed token and
  disables that channel's promotional messages.

Configure `EMAIL_USER` and `EMAIL_PASS` for email, `API_PUBLIC_URL` for public
unsubscribe links, and `NOTIFICATION_UNSUBSCRIBE_SECRET` (or the existing
`JWT_SECRET`) for signed unsubscribe tokens. Web Push additionally requires
`VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, and `VAPID_SUBJECT` on the API, plus
`NEXT_PUBLIC_VAPID_PUBLIC_KEY` at frontend build time. Keep private credentials
in the hosting provider's secret manager. Push cannot deliver until these
values are configured and a customer grants browser permission. No production
email, push, or secret-manager configuration was available for this code change,
so external delivery has not been verified.

Promotional campaign authoring/automation is separate from this queue
foundation; enqueue promotions through the internal
`notification.service.enqueueNotification` after the campaign, audience-consent,
and eligibility checks have been implemented.

## PWA and offline behavior

`/manifest.webmanifest` describes the installable app. The production client
registers `/sw.js`, and `/install` provides Android and iOS installation steps.
The service worker caches only versioned static assets and the standalone
offline page. It does not cache API responses, accounts, orders, cart,
checkout, or admin routes. When a navigation request fails offline, the static
`/offline.html` page is shown; order or payment actions are not queued offline.

## OpenAPI

The OpenAPI 3.1 document is [openapi.yaml](./openapi.yaml). It covers the API
route inventory, authentication, representative request/response schemas,
role restrictions, tracking-consent operations, and notification preferences.
Some legacy CRUD endpoints use the shared generic JSON envelope because their
controllers return resource-specific fields; use their operation descriptions
and the resource schemas as the contract. Keep the spec synchronized when
routes or payloads change.
