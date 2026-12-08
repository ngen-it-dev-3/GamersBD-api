const assert = require("node:assert/strict");
const { test } = require("node:test");
const {
  legacyTextToHtml,
  sanitizeContent,
  slugify,
} = require("../src/utils/contentPage.utils");

test("content sanitizer keeps formatting but removes executable markup and unsafe links", () => {
  const content = sanitizeContent(
    '<h2>Policy</h2><script>alert(1)</script><a href="javascript:alert(1)" onclick="alert(1)">unsafe</a>',
  );

  assert.match(content, /<h2>Policy<\/h2>/);
  assert.doesNotMatch(content, /<script|onclick|javascript:/i);
  assert.match(content, /<a[^>]*>unsafe<\/a>/);
});

test("legacy page text is safely converted to paragraphs", () => {
  assert.equal(
    legacyTextToHtml("First line\nSecond <line>"),
    "<p>First line</p><p>Second &lt;line&gt;</p>",
  );
});

test("content page slugs normalize whitespace and punctuation", () => {
  assert.equal(slugify("Terms & Conditions"), "terms-conditions");
});
