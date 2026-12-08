const assert = require("node:assert/strict");
const { test } = require("node:test");
const AboutPage = require("../src/models/AboutPage");
const {
  defaultAboutPage,
  getAboutPage,
  getAdminAboutPage,
  validateAboutPage,
} = require("../src/controllers/aboutPage.controller");

const createResponse = () => ({
  statusCode: 200,
  body: null,
  status(code) {
    this.statusCode = code;
    return this;
  },
  json(body) {
    this.body = body;
    return this;
  },
});

test("About Us provides seven original section defaults when no CMS document exists", async () => {
  const originalFindOne = AboutPage.findOne;
  AboutPage.findOne = () => ({ lean: async () => null });
  const response = createResponse();

  try {
    await getAboutPage({}, response);
  } finally {
    AboutPage.findOne = originalFindOne;
  }

  assert.equal(response.statusCode, 200);
  assert.equal(response.body.data.sections.length, 7);
  assert.equal(response.body.data.sections[0].layout, "hero");
  assert.equal(response.body.data.sections.at(-1).layout, "cta");
});

test("About Us validation requires an enabled hero for publication", () => {
  const body = {
    ...defaultAboutPage,
    sections: defaultAboutPage.sections.map((section) => ({
      ...section,
      layout: section.layout === "hero" ? "split" : section.layout,
    })),
  };
  const result = validateAboutPage(body);

  assert.match(result.error, /enabled hero section/i);
});

test("About Us validation rejects duplicate section IDs and unsafe image URLs", () => {
  const duplicateIds = defaultAboutPage.sections.map((section) => ({ ...section }));
  duplicateIds[1].id = duplicateIds[0].id;
  assert.match(
    validateAboutPage({ ...defaultAboutPage, sections: duplicateIds }).error,
    /unique ID/i,
  );

  const unsafeImage = defaultAboutPage.sections.map((section) => ({ ...section }));
  unsafeImage[0].image = "javascript:alert(1)";
  assert.match(
    validateAboutPage({ ...defaultAboutPage, sections: unsafeImage }).error,
    /image must be/i,
  );
});

test("public About Us response never includes draft section content", async () => {
  const originalFindOne = AboutPage.findOne;
  const draft = { ...defaultAboutPage, status: "draft" };
  AboutPage.findOne = () => ({ lean: async () => draft });
  const publicResponse = createResponse();
  const adminResponse = createResponse();

  try {
    await getAboutPage({}, publicResponse);
    await getAdminAboutPage({}, adminResponse);
  } finally {
    AboutPage.findOne = originalFindOne;
  }

  assert.deepEqual(publicResponse.body.data.sections, []);
  assert.equal(adminResponse.body.data.sections.length, 7);
});
