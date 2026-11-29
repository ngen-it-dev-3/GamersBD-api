const dotenv = require("dotenv");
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
const brandRoutes = require("./routes/brand.routes");
const cartRoutes = require("./routes/cart.routes");
const productRoutes = require("./routes/product.routes");
const orderRoutes = require("./routes/order.routes");
const wishlistRoutes = require("./routes/wishlist.routes");
const compareRoutes = require("./routes/compare.routes");
const emailRoutes = require("./routes/email.routes");
const blogRoutes = require("./routes/blog.routes");
const contactRoutes = require("./routes/contact.routes");
const faqRoutes = require("./routes/faq.routes");
const siteSettingRoutes = require("./routes/siteSetting.routes");
const indexRoutes = require("./routes/index");
const reviewRoutes = require("./routes/review.routes");
const homeSettingsRoutes = require("./routes/homeSettings.routes");
const searchRoutes = require("./routes/search.routes");

const app = express();

// Trust reverse proxy (Nginx, Cloudflare, Render, etc.)
app.set("trust proxy", 1);

if (process.env.NODE_ENV === "development") {
  console.log("🔍 Environment check:", {
    hasJwtSecret: Boolean(process.env.JWT_SECRET),
    hasMongoUri: Boolean(process.env.MONGO_URI),
    port: process.env.PORT || 5000,
    nodeEnv: process.env.NODE_ENV || "development",
  });
}

// ====================================
// Security & Utility Middleware
// ====================================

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

const ALLOWED_ORIGINS = new Set([
  "http://localhost:3000",
  "http://localhost:3001",
  "http://localhost:5173",
  "http://localhost:5000",
  "https://gamersbd-frontend.vercel.app",
  "https://gamers-bd-admin.vercel.app",
  "https://gamersbd-server.onrender.com",
  "http://gamersbd.ngengroup.org",
  "https://gamersbd.ngengroup.org",
  "http://gamersbd-server.ngengroup.org",
  "https://gamersbd-server.ngengroup.org",
  "http://gamersbd-admin.ngengroup.org",
  "https://gamersbd-admin.ngengroup.org",
]);

const corsOptions = {
  origin: (origin, callback) => {
    // Allow non-browser requests (mobile apps, curl, server-to-server)
    if (!origin) {
      return callback(null, true);
    }

    if (ALLOWED_ORIGINS.has(origin) || process.env.NODE_ENV === "development") {
      return callback(null, true);
    }

    return callback(new Error(`Not allowed by CORS: ${origin}`));
  },
  methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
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

// Request parsing & compression
app.use(express.json({ limit: "10mb" }));
app.use(express.urlencoded({ extended: true, limit: "10mb" }));
app.use(compression());

// HTTP request logging
if (process.env.NODE_ENV === "development") {
  app.use(morgan("dev"));
} else {
  app.use(morgan("combined"));
}

// Rate limiters
const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 300,
  message: {
    success: false,
    message: "Too many requests from this IP, please try again later.",
  },
  standardHeaders: true,
  legacyHeaders: false,
});

const uploadLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 100,
  message: {
    success: false,
    message: "Too many upload requests, please try again later.",
  },
  standardHeaders: true,
  legacyHeaders: false,
});

app.use("/api", apiLimiter);

// ====================================
// Root & API Routes
// ====================================

app.use("/", indexRoutes);

app.use("/api/health", healthRoutes);

app.get("/api/health/home-settings", async (req, res) => {
  try {
    const HomeSettings = require("./models/HomeSettings");
    const settings = await HomeSettings.findOne().lean();
    return res.status(200).json({
      success: true,
      status: "healthy",
      hasSettings: Boolean(settings),
      message: "Home settings API is operational",
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      status: "unhealthy",
      error: error.message,
      timestamp: new Date().toISOString(),
    });
  }
});

app.use("/api/auth", authRoutes);
app.use("/api/products", productRoutes);
app.use("/api/categories", categoryRoutes);
app.use("/api/users", userRoutes);
app.use("/api/brands", brandRoutes);
app.use("/api/cart", cartRoutes);
app.use("/api/orders", orderRoutes);
app.use("/api/wishlist", wishlistRoutes);
app.use("/api/email", emailRoutes);
app.use("/api/blogs", blogRoutes);
app.use("/api/contacts", contactRoutes);
app.use("/api/faqs", faqRoutes);
app.use("/api/settings", siteSettingRoutes);
app.use("/api/compare", compareRoutes);
app.use("/api/reviews", reviewRoutes);
app.use("/api/home-settings", uploadLimiter, homeSettingsRoutes);
app.use("/api/search", searchRoutes);

app.get("/api/home-settings/test", (req, res) => {
  return res.json({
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
    },
    timestamp: new Date().toISOString(),
  });
});

app.get("/test-route", (req, res) => {
  return res.json({ success: true, message: "Test route working" });
});

app.get("/api", (req, res) => {
  const baseUrl = `${req.protocol}://${req.get("host")}`;

  return res.status(200).json({
    success: true,
    message: "GamersBD API is running",
    version: "v2",
    baseUrl,
    endpoints: {
      health: `${baseUrl}/api/health`,
      homeSettings: `${baseUrl}/api/home-settings`,
      auth: `${baseUrl}/api/auth`,
      products: `${baseUrl}/api/products`,
      categories: `${baseUrl}/api/categories`,
      brands: `${baseUrl}/api/brands`,
      cart: `${baseUrl}/api/cart`,
      orders: `${baseUrl}/api/orders`,
      wishlist: `${baseUrl}/api/wishlist`,
      compare: `${baseUrl}/api/compare`,
      users: `${baseUrl}/api/users`,
      reviews: `${baseUrl}/api/reviews`,
      search: `${baseUrl}/api/search`,
    },
    timestamp: new Date().toISOString(),
  });
});

// ====================================
// 404 & Global Error Handling
// ====================================

app.use((req, res) => {
  return res.status(404).json({
    success: false,
    error: "Route not found",
    message: `Cannot ${req.method} ${req.originalUrl}`,
    availableEndpoints: {
      root: "/",
      api: "/api",
      health: "/api/health",
      homeSettings: "/api/home-settings",
    },
  });
});

app.use((err, req, res, next) => {
  console.error("Error:", err?.stack || err);

  if (err?.name === "ValidationError") {
    return res.status(400).json({
      success: false,
      error: "Validation Error",
      message: err.message,
      details: err.errors,
    });
  }

  if (err?.name === "CastError") {
    return res.status(400).json({
      success: false,
      error: "Invalid ID format",
      message: `Invalid ${err.path}: ${err.value}`,
    });
  }

  if (err?.code === 11000) {
    return res.status(409).json({
      success: false,
      error: "Duplicate Key Error",
      message: "A record with this value already exists",
    });
  }

  if (typeof err?.message === "string" && err.message.startsWith("Not allowed by CORS")) {
    return res.status(403).json({
      success: false,
      error: "CORS Error",
      message: err.message,
    });
  }

  const status = err?.status || err?.statusCode || 500;
  const message = err?.message || "Internal Server Error";

  return res.status(status).json({
    success: false,
    error: message,
    ...(process.env.NODE_ENV === "development" && { stack: err?.stack }),
  });
});

// Graceful shutdown
const handleShutdown = (signal) => {
  console.log(`${signal} signal received: shutting down gracefully`);
  process.exit(0);
};

process.on("SIGTERM", () => handleShutdown("SIGTERM"));
process.on("SIGINT", () => handleShutdown("SIGINT"));

app.corsOptions = corsOptions;
module.exports = app;