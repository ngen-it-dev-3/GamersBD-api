const dotenv = require("dotenv");
const fs = require("fs");
const uploadDirectory = require("../config/uploadDirectory");

// Load env vars from .env file
dotenv.config();

const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const morgan = require("morgan");
const compression = require("compression");
const rateLimit = require("express-rate-limit");

// Route imports
const authRoutes = require("./routes/auth.routes");
const healthRoutes = require("./routes/health.routes");
const categoryRoutes = require("./routes/category.routes");
const userRoutes = require("./routes/user.routes");
const roleRoutes = require("./routes/role.routes");
const brandRoutes = require("./routes/brand.routes");
const cartRoutes = require("./routes/cart.routes");
const productRoutes = require("./routes/product.routes");
const orderRoutes = require("./routes/order.routes");
const bkashRoutes = require("./routes/bkash.routes");
const couponRoutes = require("./routes/coupon.routes");
const promotionRoutes = require("./routes/promotion.routes");
const marketingAutomationRoutes = require("./routes/marketingAutomation.routes");
const afterSalesRoutes = require("./routes/afterSales.routes");
const wishlistRoutes = require("./routes/wishlist.routes");
const compareRoutes = require("./routes/compare.routes");
const emailRoutes = require("./routes/email.routes");
const blogRoutes = require("./routes/blog.routes");
const contactRoutes = require("./routes/contact.routes");
const faqRoutes = require("./routes/faq.routes");
const contentPageRoutes = require("./routes/contentPage.routes");
const aboutPageRoutes = require("./routes/aboutPage.routes");
const siteSettingRoutes = require("./routes/siteSetting.routes");
const indexRoutes = require("./routes/index");
const reviewRoutes = require("./routes/review.routes");
const homeSettingsRoutes = require("./routes/homeSettings.routes");
const searchRoutes = require("./routes/search.routes");
const uploadRoutes = require("./routes/upload.routes");
const newsletterRoutes = require("./routes/newsletter.routes");
const assistantRoutes = require("./routes/assistant.routes");
const auditLogRoutes = require("./routes/auditLog.routes");
const trackingRoutes = require("./routes/tracking.routes");
const notificationRoutes = require("./routes/notification.routes");

// Initialize Express application
const app = express();
fs.mkdirSync(uploadDirectory, { recursive: true });

// Trust proxy (important for Render / reverse proxies)
app.set("trust proxy", 1);

/**
- ====================================
- Security & Utility Middleware
- ====================================
 */

// CORS configuration (placed early so preflight requests always get CORS headers)
const allowedOrigins = [
  "http://localhost:3000",
  "http://localhost:3001",
  "https://gamersbd-frontend.vercel.app",
  "https://gamers-bd-admin.vercel.app",
  // Original
  "http://gamersbd.ngengroup.org",
  "https://gamersbd.ngengroup.org",
  "http://gamersbd-server.ngengroup.org",
  "https://gamersbd-server.ngengroup.org",
  "http://gamersbd-admin.ngengroup.org",
  "https://gamersbd-admin.ngengroup.org",
];

const corsOptions = {
  origin: function (origin, callback) {
    // Allow requests with no origin (like mobile apps, curl, Postman, SSR)
    if (!origin) return callback(null, true);

    if (allowedOrigins.includes(origin)) {
      return callback(null, true);
    }

    return callback(new Error("Not allowed by CORS"));
  },
  methods: ["GET", "POST", "PUT", "DELETE", "OPTIONS", "PATCH"],
  allowedHeaders: [
    "Content-Type",
    "Authorization",
    "Accept",
    "X-Requested-With",
  ],
  exposedHeaders: ["X-Cache"],
  credentials: true,
  optionsSuccessStatus: 200,
  preflightContinue: false,
};

app.use(cors(corsOptions));

// Security headers
app.use(
  helmet({
    crossOriginResourcePolicy: { policy: "cross-origin" },
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        scriptSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", "data:", "blob:", "https:"],
      },
    },
  })
);

// Request parsing
app.use(express.json({ limit: "10mb" }));
app.use(express.urlencoded({ extended: true, limit: "10mb" }));

// Compression
app.use(compression());

app.use(
  "/upload",
  express.static(uploadDirectory, {
    fallthrough: false,
    immutable: true,
    maxAge: "1y",
    setHeaders(res) {
      res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
      res.setHeader("X-Content-Type-Options", "nosniff");
    },
  }),
);

// Logging
if (process.env.NODE_ENV === "development") {
  app.use(morgan("dev"));
} else {
  app.use(morgan("combined"));
}

// Global rate limiting
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 300, // Limit each IP to 300 requests per windowMs
  message: {
    success: false,
    message: "Too many requests from this IP, please try again later.",
  },
  standardHeaders: true,
  legacyHeaders: false,
});
app.use("/api", limiter);

// Specific rate limiter for image uploads (heavier operations)
const uploadLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 50, // Limit each IP to 50 image uploads per hour
  message: {
    success: false,
    message: "Too many upload requests, please try again later.",
  },
});

/**
- ====================================
- Root Endpoint - API Information
- ====================================
 */

app.use("/", indexRoutes);

/**
- ====================================
- API Routes
- ====================================
 */

// Health check endpoint
app.use("/api/health", healthRoutes);

// Home settings health check
app.get("/api/health/home-settings", async (req, res) => {
  try {
    const HomeSettings = require("./models/HomeSettings");
    const settings = await HomeSettings.findOne();
    res.status(200).json({
      success: true,
      status: "healthy",
      hasSettings: !!settings,
      message: "Home settings API is operational",
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      status: "unhealthy",
      error: error.message,
      timestamp: new Date().toISOString(),
    });
  }
});

// Auth routes
app.use("/api/auth", authRoutes);
app.use("/api/uploads", uploadLimiter, uploadRoutes);

// Product routes
app.use("/api/products", productRoutes);

// Category routes
app.use("/api/categories", categoryRoutes);

// User routes
app.use("/api/users", userRoutes);
app.use("/api/roles", roleRoutes);

// Brand routes
app.use("/api/brands", brandRoutes);

// Cart routes
app.use("/api/cart", cartRoutes);

// Order routes
app.use("/api/orders", orderRoutes);
app.use("/api/bkash", bkashRoutes);
app.use("/api/coupons", couponRoutes);
app.use("/api/promotions", promotionRoutes);
app.use("/api/marketing-automation", marketingAutomationRoutes);
app.use("/api/after-sales", afterSalesRoutes);

// Wishlist routes
app.use("/api/wishlist", wishlistRoutes);

// Email routes
app.use("/api/email", emailRoutes);

// Blog routes
app.use("/api/blogs", blogRoutes);

// Contact routes
app.use("/api/contacts", contactRoutes);

// FAQ routes
app.use("/api/faqs", faqRoutes);
app.use("/api/content-pages", contentPageRoutes);
app.use("/api/about-page", aboutPageRoutes);

// Site settings routes
app.use("/api/settings", siteSettingRoutes);

// Compare routes
app.use("/api/compare", compareRoutes);

// Reviews route
app.use("/api/reviews", reviewRoutes);

// Home Settings routes (with upload rate limiting for image operations)
app.use("/api/home-settings", uploadLimiter, homeSettingsRoutes);

// Search routes (protected)
app.use("/api/search", searchRoutes);
app.use("/api/newsletter", newsletterRoutes);
app.use("/api/assistant", assistantRoutes);
app.use("/api/audit-logs", auditLogRoutes);
app.use("/api/tracking", trackingRoutes);
app.use("/api/notifications", notificationRoutes);

// Test endpoint for home settings
app.get("/api/home-settings/test", (req, res) => {
  res.json({
    success: true,
    message: "Home settings API is working",
    endpoints: {
      basic: {
        get: "GET /api/home-settings",
        create: "POST /api/home-settings",
        update: "PUT /api/home-settings",
        partial: "PATCH /api/home-settings",
        reset: "DELETE /api/home-settings/reset",
      },
      slider: {
        add: "POST /api/home-settings/slider/slides",
        update: "PUT /api/home-settings/slider/slides/:index",
        delete: "DELETE /api/home-settings/slider/slides/:index",
        settings: "PUT /api/home-settings/slider/settings",
      },
      heroOffers: {
        add: "POST /api/home-settings/hero/offers",
        update: "PUT /api/home-settings/hero/offers/:index",
        delete: "DELETE /api/home-settings/hero/offers/:index",
      },
      partnerLogos: {
        add: "POST /api/home-settings/partner-logos",
        delete: "DELETE /api/home-settings/partner-logos",
      },
      promotionalSections: {
        sectionOne: {
          settings: "PUT /api/home-settings/promotional-section/settings",
          addCard: "POST /api/home-settings/promotional-section/cards",
          updateCard: "PUT /api/home-settings/promotional-section/cards/:index",
          deleteCard: "DELETE /api/home-settings/promotional-section/cards/:index",
        },
        sectionTwo: {
          settings: "PUT /api/home-settings/promotional-section-two/settings",
          addCard: "POST /api/home-settings/promotional-section-two/cards",
          updateCard: "PUT /api/home-settings/promotional-section-two/cards/:index",
          deleteCard: "DELETE /api/home-settings/promotional-section-two/cards/:index",
        },
      },
      catalogue: {
        update: "PUT /api/home-settings/catalogue",
      },
      legacy: {
        sidebarPromos: "POST/PUT/DELETE /api/home-settings/sidebar-promos",
        offerCards: "POST/PUT/DELETE /api/home-settings/offer-cards",
        ctaBanner: "PUT /api/home-settings/cta-banner",
      },
    },
    timestamp: new Date().toISOString(),
  });
});

// Test route
app.get("/test-route", (req, res) => {
  res.json({ success: true, message: "Test route working" });
});

/**
- ====================================
- API Root - List all available API endpoints
- ====================================
 */
app.get("/api", (req, res) => {
  const baseUrl = `${req.protocol}://${req.get("host")}`;

  res.status(200).json({
    success: true,
    message: "GamersBD API is running",
    version: "v2",
    baseUrl: baseUrl,
    endpoints: {
      health: {
        url: `${baseUrl}/api/health`,
        methods: ["GET"],
        description: "System health check with detailed metrics",
      },
      homeSettings: {
        url: `${baseUrl}/api/home-settings`,
        methods: ["GET", "POST", "PUT", "PATCH", "DELETE"],
        description: "Home page dynamic content management",
        documentation: `${baseUrl}/api/home-settings/test`,
      },
      auth: {
        base: `${baseUrl}/api/auth`,
        endpoints: {
          register: { url: "/register", method: "POST", auth: false },
          login: { url: "/login", method: "POST", auth: false },
          profile: { url: "/profile", method: "GET", auth: true },
          "change-password": {
            url: "/change-password",
            method: "PUT",
            auth: true,
          },
          "forgot-password": {
            url: "/forgot-password",
            method: "POST",
            auth: false,
          },
          "reset-password": {
            url: "/reset-password",
            method: "POST",
            auth: false,
          },
        },
      },
      products: {
        base: `${baseUrl}/api/products`,
        endpoints: {
          list: { url: "/", method: "GET", auth: false, paginated: true },
          get: { url: "/:id", method: "GET", auth: false },
          getBySlug: { url: "/slug/:slug", method: "GET", auth: false },
          featured: { url: "/featured", method: "GET", auth: false },
          deals: { url: "/deals", method: "GET", auth: false },
          create: { url: "/", method: "POST", auth: true, role: "admin" },
          update: { url: "/:id", method: "PUT", auth: true, role: "admin" },
          delete: { url: "/:id", method: "DELETE", auth: true, role: "admin" },
        },
      },
      categories: {
        base: `${baseUrl}/api/categories`,
        endpoints: {
          list: { url: "/", method: "GET", auth: false },
          get: { url: "/:id", method: "GET", auth: false },
          products: { url: "/:id/products", method: "GET", auth: false },
          create: { url: "/", method: "POST", auth: true, role: "admin" },
          update: { url: "/:id", method: "PUT", auth: true, role: "admin" },
          delete: { url: "/:id", method: "DELETE", auth: true, role: "admin" },
        },
      },
      brands: {
        base: `${baseUrl}/api/brands`,
        endpoints: {
          list: { url: "/", method: "GET", auth: false },
          get: { url: "/:id", method: "GET", auth: false },
          products: { url: "/:id/products", method: "GET", auth: false },
          create: { url: "/", method: "POST", auth: true, role: "admin" },
          update: { url: "/:id", method: "PUT", auth: true, role: "admin" },
          delete: { url: "/:id", method: "DELETE", auth: true, role: "admin" },
        },
      },
      cart: {
        base: `${baseUrl}/api/cart`,
        endpoints: {
          get: { url: "/", method: "GET", auth: true },
          count: { url: "/count", method: "GET", auth: true },
          validate: { url: "/validate", method: "GET", auth: true },
          add: { url: "/add", method: "POST", auth: true },
          update: { url: "/update/:itemId", method: "PUT", auth: true },
          remove: { url: "/remove/:itemId", method: "DELETE", auth: true },
          clear: { url: "/clear", method: "DELETE", auth: true },
        },
      },
      orders: {
        base: `${baseUrl}/api/orders`,
        endpoints: {
          myOrders: { url: "/my-orders", method: "GET", auth: true },
          get: { url: "/:id", method: "GET", auth: true },
          checkout: { url: "/checkout", method: "POST", auth: false },
          cancel: { url: "/:id/cancel", method: "PUT", auth: true },
          list: { url: "/", method: "GET", auth: true, role: "admin,editor" },
          updateStatus: {
            url: "/:id/status",
            method: "PUT",
            auth: true,
            role: "admin,editor",
          },
        },
      },
      wishlist: {
        base: `${baseUrl}/api/wishlist`,
        endpoints: {
          get: { url: "/", method: "GET", auth: true },
          check: { url: "/check/:productId", method: "GET", auth: true },
          add: { url: "/add", method: "POST", auth: true },
          remove: { url: "/remove/:itemId", method: "DELETE", auth: true },
          clear: { url: "/clear", method: "DELETE", auth: true },
        },
      },
      compare: {
        base: `${baseUrl}/api/compare`,
        endpoints: {
          get: { url: "/", method: "GET", auth: true },
          add: { url: "/add/:productId", method: "POST", auth: true },
          remove: { url: "/remove/:itemId", method: "DELETE", auth: true },
          clear: { url: "/clear", method: "DELETE", auth: true },
        },
      },
      users: {
        base: `${baseUrl}/api/users`,
        endpoints: {
          profile: { url: "/profile", method: "GET", auth: true },
          updateProfile: { url: "/profile", method: "PUT", auth: true },
          addresses: { url: "/addresses", method: "GET", auth: true },
          addAddress: { url: "/addresses", method: "POST", auth: true },
          deleteAddress: {
            url: "/addresses/:id",
            method: "DELETE",
            auth: true,
          },
        },
      },
      reviews: {
        base: `${baseUrl}/api/reviews`,
        endpoints: {
          getProductReviews: {
            url: "/product/:productId",
            method: "GET",
            auth: false,
          },
          getUserReviews: { url: "/user/:userId", method: "GET", auth: true },
          addReview: { url: "/", method: "POST", auth: true },
          updateReview: { url: "/:id", method: "PUT", auth: true },
          deleteReview: { url: "/:id", method: "DELETE", auth: true },
        },
      },
    },
    timestamp: new Date().toISOString(),
  });
});

/**
- ====================================
- 404 Handler - Route Not Found
- ====================================
 */
app.use((req, res) => {
  res.status(404).json({
    success: false,
    error: "Route not found",
    message: `Cannot ${req.method} ${req.originalUrl}`,
    availableEndpoints: {
      root: "/",
      api: "/api",
      health: "/api/health",
      homeSettings: "/api/home-settings",
      documentation: "Please check the API documentation at / for more details",
    },
  });
});

/**
- ====================================
- Global Error Handling Middleware
- ====================================
 */
app.use((err, req, res, next) => {
  console.error("Error:", err.stack);

  if (err.name === "MulterError") {
    const status = err.code === "LIMIT_FILE_SIZE" ? 413 : 400;
    return res.status(status).json({
      success: false,
      message: err.code === "LIMIT_FILE_SIZE"
        ? "Image size must not exceed 5MB"
        : "Invalid image upload",
    });
  }

  // Handle specific error types
  if (err.name === "ValidationError") {
    return res.status(400).json({
      success: false,
      error: "Validation Error",
      message: err.message,
      details: err.errors,
    });
  }

  if (err.name === "CastError") {
    return res.status(400).json({
      success: false,
      error: "Invalid ID format",
      message: `Invalid ${err.path}: ${err.value}`,
    });
  }

  if (err.code === 11000) {
    return res.status(409).json({
      success: false,
      error: "Duplicate Key Error",
      message: "A record with this value already exists",
    });
  }

  if (err.message === "Not allowed by CORS") {
    return res.status(403).json({
      success: false,
      error: "CORS Error",
      message: "Origin not allowed",
    });
  }

  // Default error response
  const status = err.status || 500;
  const message = err.message || "Internal Server Error";

  res.status(status).json({
    success: false,
    error: message,
    ...(process.env.NODE_ENV === "development" && { stack: err.stack }),
  });
});

// Graceful shutdown handling
process.on("SIGTERM", () => {
  console.log("SIGTERM signal received: closing HTTP server");
  process.exit(0);
});

process.on("SIGINT", () => {
  console.log("SIGINT signal received: closing HTTP server");
  process.exit(0);
});

module.exports = app;