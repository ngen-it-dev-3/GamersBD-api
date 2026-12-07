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
Order listing and management endpoints require an authenticated admin/editor.

## Products
GET /api/products
POST /api/products (JWT required)

## Image uploads
POST /api/uploads/image (JWT required)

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
