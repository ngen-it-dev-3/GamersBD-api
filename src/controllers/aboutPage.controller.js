const AboutPage = require("../models/AboutPage");

const defaultAboutPage = {
  key: "about-us",
  title: "About GamersBD",
  status: "published",
  metaTitle: "About GamersBD",
  metaDescription:
    "Discover GamersBD: a local destination for gaming, sports, kids and fitness gear.",
  sections: [
    {
      id: "about-hero",
      layout: "hero",
      enabled: true,
      order: 1,
      eyebrow: "WELCOME TO GAMERSBD",
      title: "Find your next favorite way to play.",
      description:
        "From the first controller to a complete setup, GamersBD brings together gear for the moments, hobbies and people you love.",
      image: "/images/category-landings/gaming.svg",
      imageAlt: "Illustration representing gaming and play",
      buttonText: "Explore gaming",
      buttonUrl: "/gaming",
    },
    {
      id: "built-for-every-player",
      layout: "split",
      enabled: true,
      order: 2,
      eyebrow: "MADE FOR EVERY KIND OF PLAYER",
      title: "A store built around what you love.",
      description:
        "Gaming is at our heart, but play takes many forms. Explore gaming, sports, kids and fitness collections chosen to make it easier to find the right gear for your next experience.",
      image: "/images/category-landings/sports.svg",
      imageAlt: "Illustration representing sports and active play",
      buttonText: "Browse all categories",
      buttonUrl: "/categories",
    },
    {
      id: "curated-discovery",
      layout: "center",
      enabled: true,
      order: 3,
      eyebrow: "A LITTLE LESS SCROLLING, A LOT MORE DISCOVERY",
      title: "Good gear, easier to discover.",
      description:
        "Clear categories, useful product details and thoughtful recommendations help you compare options and make a choice that feels right for you.",
      image: "",
      imageAlt: "",
      buttonText: "",
      buttonUrl: "",
    },
    {
      id: "for-your-home",
      layout: "split",
      enabled: true,
      order: 4,
      eyebrow: "FOR EVERY AGE AND EVERY SPACE",
      title: "Bring play into your everyday.",
      description:
        "Build a more comfortable gaming corner, find a new family activity or pick up the essentials for staying active. There is room here for every kind of routine.",
      image: "/images/category-landings/kids.svg",
      imageAlt: "Illustration representing family-friendly products",
      buttonText: "Discover Kids Zone",
      buttonUrl: "/kids-zone",
    },
    {
      id: "shop-with-confidence",
      layout: "split",
      enabled: true,
      order: 5,
      eyebrow: "SHOP WITH CONFIDENCE",
      title: "Helpful information at every step.",
      description:
        "We want shopping to feel straightforward, from finding product information to getting help after checkout. Our support and store policies are always easy to reach.",
      image: "/images/category-landings/fitness.svg",
      imageAlt: "Illustration representing healthy and active play",
      buttonText: "Visit support",
      buttonUrl: "/info/support",
    },
    {
      id: "our-promise",
      layout: "center",
      enabled: true,
      order: 6,
      eyebrow: "OUR PROMISE",
      title: "More joy in choosing. More confidence in playing.",
      description:
        "We keep improving the way you discover products, understand your options and get support, so you can spend less time figuring things out and more time enjoying what you choose.",
      image: "",
      imageAlt: "",
      buttonText: "",
      buttonUrl: "",
    },
    {
      id: "start-exploring",
      layout: "cta",
      enabled: true,
      order: 7,
      eyebrow: "YOUR NEXT FAVORITE IS WAITING",
      title: "Ready to find your next favorite?",
      description:
        "Explore the store and discover something that makes your next session, workout or family day even better.",
      image: "",
      imageAlt: "",
      buttonText: "Explore the store",
      buttonUrl: "/categories",
    },
  ],
};

const allowedLayouts = new Set(["hero", "split", "center", "cta"]);

const validateAboutPage = (body) => {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { error: "About Us content must be an object" };
  }
  if (typeof body.title !== "string" || !body.title.trim() || body.title.length > 120) {
    return { error: "Enter an About Us page title no longer than 120 characters" };
  }
  if (!Array.isArray(body.sections) || body.sections.length < 1 || body.sections.length > 20) {
    return { error: "About Us must contain between 1 and 20 sections" };
  }
  if (body.status !== "draft" && body.status !== "published") {
    return { error: "Page status must be draft or published" };
  }
  if (
    (typeof body.metaTitle === "string" && body.metaTitle.length > 120) ||
    (typeof body.metaDescription === "string" && body.metaDescription.length > 320)
  ) {
    return { error: "Page SEO fields exceed their maximum length" };
  }

  const ids = new Set();
  const sections = [];
  for (const [index, section] of body.sections.entries()) {
    if (!section || typeof section !== "object" || Array.isArray(section)) {
      return { error: `Section ${index + 1} is invalid` };
    }
    const id = typeof section.id === "string" ? section.id.trim() : "";
    const title = typeof section.title === "string" ? section.title.trim() : "";
    const layout = section.layout;
    if (!id || id.length > 48 || ids.has(id) || !title || title.length > 160) {
      return { error: `Section ${index + 1} needs a unique ID and title` };
    }
    if (!allowedLayouts.has(layout)) {
      return { error: `Section ${index + 1} has an unsupported layout` };
    }
    if (
      (typeof section.description === "string" && section.description.length > 2000) ||
      (typeof section.eyebrow === "string" && section.eyebrow.length > 80) ||
      (typeof section.image === "string" && section.image.length > 2048) ||
      (typeof section.imageAlt === "string" && section.imageAlt.length > 200) ||
      (typeof section.buttonText === "string" && section.buttonText.length > 80) ||
      (typeof section.buttonUrl === "string" && section.buttonUrl.length > 2048)
    ) {
      return { error: `Section ${index + 1} has a field that is too long` };
    }
    const buttonUrl = typeof section.buttonUrl === "string" ? section.buttonUrl.trim() : "";
    if (buttonUrl && !buttonUrl.startsWith("/") && !/^https:\/\//i.test(buttonUrl)) {
      return { error: `Section ${index + 1} button URL must be a site path or HTTPS URL` };
    }
    if (buttonUrl.startsWith("//")) {
      return { error: `Section ${index + 1} button URL must not be protocol-relative` };
    }
    const image = typeof section.image === "string" ? section.image.trim() : "";
    if (
      image &&
      ((!image.startsWith("/") && !/^https:\/\//i.test(image)) ||
        image.startsWith("//"))
    ) {
      return { error: `Section ${index + 1} image must be a site path or HTTPS URL` };
    }

    ids.add(id);
    sections.push({
      id,
      layout,
      enabled: section.enabled !== false,
      order: index + 1,
      eyebrow: typeof section.eyebrow === "string" ? section.eyebrow.trim() : "",
      title,
      description:
        typeof section.description === "string" ? section.description.trim() : "",
      image,
      imageAlt: typeof section.imageAlt === "string" ? section.imageAlt.trim() : "",
      buttonText:
        typeof section.buttonText === "string" ? section.buttonText.trim() : "",
      buttonUrl,
    });
  }
  if (
    body.status === "published" &&
    !sections.some((section) => section.enabled && section.layout === "hero")
  ) {
    return { error: "Published About Us content must include an enabled hero section" };
  }

  return {
    value: {
      key: "about-us",
      title: body.title.trim(),
      status: body.status,
      metaTitle: typeof body.metaTitle === "string" ? body.metaTitle.trim() : "",
      metaDescription:
        typeof body.metaDescription === "string" ? body.metaDescription.trim() : "",
      sections,
    },
  };
};

const getAboutPage = async (req, res) => {
  try {
    const page = await AboutPage.findOne({ key: "about-us" }).lean();
    if (page && page.status !== "published") {
      return res.json({
        success: true,
        data: { ...page, sections: [] },
      });
    }
    return res.json({ success: true, data: page || defaultAboutPage });
  } catch (error) {
    console.error("Could not load About Us page:", error);
    return res.status(500).json({
      success: false,
      message: "Could not load About Us content",
    });
  }
};

const getAdminAboutPage = async (req, res) => {
  try {
    const page = await AboutPage.findOne({ key: "about-us" }).lean();
    return res.json({ success: true, data: page || defaultAboutPage });
  } catch (error) {
    console.error("Could not load admin About Us page:", error);
    return res.status(500).json({
      success: false,
      message: "Could not load About Us content",
    });
  }
};

const updateAboutPage = async (req, res) => {
  const validation = validateAboutPage(req.body);
  if (validation.error) {
    return res.status(400).json({ success: false, message: validation.error });
  }

  try {
    const page = await AboutPage.findOneAndUpdate(
      { key: "about-us" },
      {
        $set: { ...validation.value, updatedBy: req.user?._id },
        $setOnInsert: { createdBy: req.user?._id },
      },
      { new: true, upsert: true, runValidators: true, setDefaultsOnInsert: true },
    );
    return res.json({
      success: true,
      message: page.status === "published" ? "About Us page published" : "About Us draft saved",
      data: page,
    });
  } catch (error) {
    if (error.name === "ValidationError") {
      return res.status(400).json({ success: false, message: error.message });
    }
    console.error("Could not save About Us page:", error);
    return res.status(500).json({
      success: false,
      message: "Could not save About Us content",
    });
  }
};

module.exports = {
  defaultAboutPage,
  getAboutPage,
  getAdminAboutPage,
  updateAboutPage,
  validateAboutPage,
};
