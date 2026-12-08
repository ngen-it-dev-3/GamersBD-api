const assert = require("node:assert/strict");
const { test } = require("node:test");
const ContentPage = require("../src/models/ContentPage");
const SiteSetting = require("../src/models/SiteSetting");
const {
  createPage,
  getPublicNamedPage,
  getPublicPage,
  listAdminPages,
} = require("../src/controllers/contentPage.controller");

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

test("page creation sanitizes rich HTML before persistence", async () => {
  const originalCreate = ContentPage.create;
  let created;
  ContentPage.create = async (value) => {
    created = value;
    return { ...value, _id: "page-id" };
  };
  const response = createResponse();

  try {
    await createPage(
      {
        body: {
          title: "Terms & Conditions",
          slug: "terms",
          content: "<h2>Terms</h2><script>alert(1)</script><p>Safe text</p>",
          status: "published",
        },
        user: { _id: "admin-id" },
      },
      response,
    );
  } finally {
    ContentPage.create = originalCreate;
  }

  assert.equal(response.statusCode, 201);
  assert.match(created.content, /<h2>Terms<\/h2>/);
  assert.doesNotMatch(created.content, /<script/i);
});

test("empty page content cannot be published", async () => {
  const originalCreate = ContentPage.create;
  ContentPage.create = async () => assert.fail("Empty page was published");
  const response = createResponse();

  try {
    await createPage(
      {
        body: {
          title: "Empty Page",
          slug: "empty-page",
          content: "<p></p>",
          status: "published",
        },
        user: { _id: "admin-id" },
      },
      response,
    );
  } finally {
    ContentPage.create = originalCreate;
  }

  assert.equal(response.statusCode, 400);
});

test("admin page listing imports legacy site settings only for missing CMS pages", async () => {
  const originalGetSettings = SiteSetting.getSettings;
  const originalBulkWrite = ContentPage.bulkWrite;
  const originalFind = ContentPage.find;
  let operations;
  SiteSetting.getSettings = async () => ({
    termsOfService: "Legacy terms",
    contactPageContent: "",
  });
  ContentPage.bulkWrite = async (value) => {
    operations = value;
  };
  ContentPage.find = () => ({
    sort() {
      return this;
    },
    lean: async () => [],
  });
  const response = createResponse();

  try {
    await listAdminPages({ user: { _id: "admin-id" } }, response);
  } finally {
    SiteSetting.getSettings = originalGetSettings;
    ContentPage.bulkWrite = originalBulkWrite;
    ContentPage.find = originalFind;
  }

  const terms = operations.find(
    ({ updateOne }) => updateOne.filter.slug === "terms",
  ).updateOne.update.$setOnInsert;
  const contact = operations.find(
    ({ updateOne }) => updateOne.filter.slug === "contact",
  ).updateOne.update.$setOnInsert;
  assert.equal(terms.content, "<p>Legacy terms</p>");
  assert.equal(terms.status, "published");
  assert.equal(contact.content, "");
  assert.equal(contact.status, "draft");
  assert.equal(response.statusCode, 200);
});

test("draft page content is not returned from the public endpoint", async () => {
  const originalFindOne = ContentPage.findOne;
  ContentPage.findOne = () => ({
    lean: async () => ({
      slug: "draft-page",
      title: "Draft",
      status: "draft",
      content: "<p>Private draft</p>",
    }),
  });
  const response = createResponse();

  try {
    await getPublicPage({ params: { slug: "draft-page" } }, response);
  } finally {
    ContentPage.findOne = originalFindOne;
  }

  assert.equal(response.statusCode, 200);
  assert.equal(response.body.data.content, "");
  assert.equal(response.body.data.status, "draft");
});

test("named public page APIs resolve to their own fixed content record", async () => {
  const originalFindOne = ContentPage.findOne;
  let query;
  ContentPage.findOne = (value) => {
    query = value;
    return {
      lean: async () => ({
        slug: "privacy",
        title: "Privacy Policy",
        status: "published",
        content: "<p>Policy text</p>",
      }),
    };
  };
  const response = createResponse();

  try {
    await getPublicNamedPage("privacy")({}, response);
  } finally {
    ContentPage.findOne = originalFindOne;
  }

  assert.deepEqual(query, { slug: "privacy" });
  assert.equal(response.body.data.title, "Privacy Policy");
  assert.equal(response.body.data.content, "<p>Policy text</p>");
});
