# GamersBD API Documentation

## Health
GET /api/health

## Auth
POST /api/auth/register
POST /api/auth/login

## Products
GET /api/products
POST /api/products (JWT required)

## Image uploads
POST /api/uploads/image (JWT required)

Send a `multipart/form-data` request with the image file in the `image` field.
JPEG, PNG, GIF, and WebP files up to 5MB are supported. The response includes
the public image URL; save that URL in the product or other record's image field.
The image itself is stored by the server under `/upload`. Set `UPLOAD_DIR` to
the path of a persistent mounted volume in production; otherwise files on
ephemeral hosting may be removed when the server restarts or redeploys.

### Product Body
{
  "title": "PS5 Controller",
  "price": 6500,
  "category": "Gaming",
  "image": "https://your-api-host/upload/your-image.jpg"
}
