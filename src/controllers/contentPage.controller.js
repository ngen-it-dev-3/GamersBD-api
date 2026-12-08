const ContentPage = require("../models/ContentPage");
const SiteSetting = require("../models/SiteSetting");
const {
  legacyTextToHtml,
  sanitizeContent,
  slugify,
} = require("../utils/contentPage.utils");

const systemPages = [
  { apiKey: "contact-information", slug: "contact", title: "Contact Us", legacyKey: "contactPageContent" },
  { apiKey: "support", slug: "support", title: "Support", legacyKey: "supportContent" },
  { apiKey: "shipping-information", slug: "shipping", title: "Shipping Information", legacyKey: "shippingInfo" },
  { apiKey: "return-refund-policy", slug: "returns", title: "Return & Refund Policy", legacyKey: "returnPolicy" },
  { apiKey: "privacy-policy", slug: "privacy", title: "Privacy Policy", legacyKey: "privacyPolicy" },
  { apiKey: "terms-conditions", slug: "terms", title: "Terms & Conditions", legacyKey: "termsOfService" },
  { apiKey: "buying-guides", slug: "buying-guides", title: "Buying Guides", legacyKey: "buyingGuideContent" },
];

const getLegacyPageContent = (settings, page) =>
  page.legacyKey ? legacyTextToHtml(settings[page.legacyKey]) : "";

const ensureSystemPages = async (userId) => {
  const settings = await SiteSetting.getSettings();
  await ContentPage.bulkWrite(
    systemPages.map((page) => {
      const storedPage = { ...page };
      delete storedPage.apiKey;
      const content = sanitizeContent(getLegacyPageContent(settings, page));
      return {
        updateOne: {
          filter: { slug: page.slug },
          update: {
            $setOnInsert: {
              ...storedPage,
              content,
              status: content ? "published" : "draft",
              isSystem: true,
              createdBy: userId,
            },
          },
          upsert: true,
        },
      };
    }),
    { ordered: true },
  );
};

const listAdminPages = async (req, res) => {
  try {
    await ensureSystemPages(req.user?._id);

    const pages = await ContentPage.find().sort({ isSystem: -1, title: 1 }).lean();
    return res.json({ success: true, data: pages });
  } catch (error) {
    console.error("Could not list content pages:", error);
    return res.status(500).json({
      success: false,
      message: "Could not load content pages",
    });
  }
};

const getAdminPage = async (req, res) => {
  const page = systemPages.find(({ apiKey }) => apiKey === req.params.pageKey);
  if (!page) {
    return res.status(404).json({ success: false, message: "Page not found" });
  }

  try {
    await ensureSystemPages(req.user?._id);
    const result = await ContentPage.findOne({ slug: page.slug }).lean();
    if (!result) {
      return res.status(404).json({ success: false, message: "Page not found" });
    }
    return res.json({ success: true, data: result });
  } catch (error) {
    console.error("Could not load admin content page:", error);
    return res.status(500).json({
      success: false,
      message: "Could not load page content",
    });
  }
};

const getPublicPage = async (req, res) => {
  try {
    const page = await ContentPage.findOne({ slug: req.params.slug }).lean();
    if (page) {
      return res.json({
        success: true,
        data: {
          ...page,
          content: page.status === "published" ? sanitizeContent(page.content) : "",
        },
      });
    }

    const legacyPage = systemPages.find(({ slug }) => slug === req.params.slug);
    if (!legacyPage) {
      return res.status(404).json({
        success: false,
        message: "Page not found",
      });
    }

    const settings = await SiteSetting.getSettings();
    const content = sanitizeContent(getLegacyPageContent(settings, legacyPage));
    return res.json({
      success: true,
      data: {
        slug: legacyPage.slug,
        title: legacyPage.title,
        content,
        status: content ? "published" : "draft",
        metaTitle: "",
        metaDescription: "",
        isSystem: true,
        contactEmail: settings.contactEmail,
      },
    });
  } catch (error) {
    console.error("Could not load public content page:", error);
    return res.status(500).json({
      success: false,
      message: "Could not load page content",
    });
  }
};

const getPublicNamedPage = (slug) => (req, res) =>
  getPublicPage({ ...req, params: { slug } }, res);

const validatePageInput = (body, existingPage) => {
  const title = typeof body.title === "string" ? body.title.trim() : "";
  const slugSource =
    existingPage?.isSystem || typeof body.slug !== "string" || !body.slug.trim()
      ? existingPage?.slug || title
      : body.slug;
  const slug = slugify(slugSource);
  const content = sanitizeContent(body.content);
  const status = body.status === "published" ? "published" : body.status;

  if (!title || title.length > 120 || !slug || slug.length > 80) {
    return { error: "Enter a valid page title and URL slug" };
  }
  if (typeof body.content !== "string" || body.content.length > 100000) {
    return { error: "Page content must be text no longer than 100,000 characters" };
  }
  if (status !== "draft" && status !== "published") {
    return { error: "Page status must be draft or published" };
  }
  if (
    (typeof body.metaTitle === "string" && body.metaTitle.length > 120) ||
    (typeof body.metaDescription === "string" && body.metaDescription.length > 320)
  ) {
    return { error: "Page SEO fields exceed their maximum length" };
  }
  if (
    status === "published" &&
    !content.replace(/<[^>]*>/g, "").replace(/&nbsp;/gi, "").trim()
  ) {
    return { error: "Add page content before publishing" };
  }

  return {
    value: {
      title,
      slug,
      content,
      status,
      metaTitle: typeof body.metaTitle === "string" ? body.metaTitle.trim() : "",
      metaDescription:
        typeof body.metaDescription === "string"
          ? body.metaDescription.trim()
          : "",
    },
  };
};

const createPage = async (req, res) => {
  const validation = validatePageInput(req.body);
  if (validation.error) {
    return res.status(400).json({ success: false, message: validation.error });
  }

  try {
    const page = await ContentPage.create({
      ...validation.value,
      publishedAt:
        validation.value.status === "published" ? new Date() : null,
      createdBy: req.user?._id,
      updatedBy: req.user?._id,
    });
    return res.status(201).json({
      success: true,
      message: "Page created successfully",
      data: page,
    });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).json({
        success: false,
        message: "A page with that URL slug already exists",
      });
    }
    if (error.name === "ValidationError") {
      return res.status(400).json({ success: false, message: error.message });
    }
    console.error("Could not create content page:", error);
    return res.status(500).json({
      success: false,
      message: "Could not create page",
    });
  }
};

const updatePage = async (req, res) => {
  try {
    const page = await ContentPage.findById(req.params.id);
    if (!page) {
      return res.status(404).json({ success: false, message: "Page not found" });
    }
    const validation = validatePageInput(req.body, page);
    if (validation.error) {
      return res.status(400).json({ success: false, message: validation.error });
    }

    const wasPublished = page.status === "published";
    Object.assign(page, validation.value, {
      publishedAt:
        validation.value.status === "published"
          ? page.publishedAt || new Date()
          : null,
      updatedBy: req.user?._id,
    });
    await page.save();
    return res.json({
      success: true,
      message: wasPublished === (page.status === "published")
        ? "Page updated successfully"
        : page.status === "published"
          ? "Page published successfully"
          : "Page saved as draft",
      data: page,
    });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).json({
        success: false,
        message: "A page with that URL slug already exists",
      });
    }
    if (error.name === "ValidationError" || error.name === "CastError") {
      return res.status(400).json({ success: false, message: error.message });
    }
    console.error("Could not update content page:", error);
    return res.status(500).json({
      success: false,
      message: "Could not update page",
    });
  }
};

const updateNamedPage = (pageKey) => async (req, res) => {
  const pageDefinition = systemPages.find(({ apiKey }) => apiKey === pageKey);
  if (!pageDefinition) {
    return res.status(404).json({ success: false, message: "Page not found" });
  }

  try {
    await ensureSystemPages(req.user?._id);
    const page = await ContentPage.findOne({ slug: pageDefinition.slug });
    if (!page) {
      return res.status(404).json({ success: false, message: "Page not found" });
    }
    const validation = validatePageInput(
      { ...req.body, title: pageDefinition.title, slug: pageDefinition.slug },
      page,
    );
    if (validation.error) {
      return res.status(400).json({ success: false, message: validation.error });
    }

    const wasPublished = page.status === "published";
    Object.assign(page, validation.value, {
      publishedAt:
        validation.value.status === "published"
          ? page.publishedAt || new Date()
          : null,
      updatedBy: req.user?._id,
    });
    await page.save();
    return res.json({
      success: true,
      message: wasPublished === (page.status === "published")
        ? "Page updated successfully"
        : page.status === "published"
          ? "Page published successfully"
          : "Page saved as draft",
      data: page,
    });
  } catch (error) {
    if (error.name === "ValidationError") {
      return res.status(400).json({ success: false, message: error.message });
    }
    console.error("Could not update named content page:", error);
    return res.status(500).json({
      success: false,
      message: "Could not update page",
    });
  }
};

const deletePage = async (req, res) => {
  try {
    const page = await ContentPage.findById(req.params.id);
    if (!page) {
      return res.status(404).json({ success: false, message: "Page not found" });
    }
    if (page.isSystem) {
      return res.status(409).json({
        success: false,
        message: "Built-in pages cannot be deleted",
      });
    }
    await page.deleteOne();
    return res.json({ success: true, message: "Page deleted successfully" });
  } catch (error) {
    if (error.name === "CastError") {
      return res.status(400).json({ success: false, message: "Invalid page ID" });
    }
    console.error("Could not delete content page:", error);
    return res.status(500).json({
      success: false,
      message: "Could not delete page",
    });
  }
};

module.exports = {
  createPage,
  deletePage,
  getAdminPage,
  getPublicNamedPage,
  getPublicPage,
  listAdminPages,
  updateNamedPage,
  updatePage,
};
