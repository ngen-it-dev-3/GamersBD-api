const assert = require('node:assert/strict');
const { test } = require('node:test');
const User = require('../src/models/User');
const { setManagedUserPassword } = require('../src/controllers/auth.controller');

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

test('managed user password changes require a password of at least eight characters', async () => {
  const originalFindById = User.findById;
  let lookedUpUser = false;
  User.findById = async () => {
    lookedUpUser = true;
    return null;
  };
  const response = createResponse();

  try {
    await setManagedUserPassword(
      { body: { newPassword: 'short' }, params: { id: 'user-id' } },
      response,
    );
  } finally {
    User.findById = originalFindById;
  }

  assert.equal(response.statusCode, 400);
  assert.match(response.body.message, /at least 8 characters/i);
  assert.equal(lookedUpUser, false);
});

test('managed user password changes save the password and change timestamp', async () => {
  const originalFindById = User.findById;
  const user = {
    password: 'old-password',
    saveCalls: 0,
    async save() {
      this.saveCalls += 1;
    },
  };
  User.findById = async () => user;
  const response = createResponse();

  try {
    await setManagedUserPassword(
      { body: { newPassword: 'new-password-123' }, params: { id: 'user-id' } },
      response,
    );
  } finally {
    User.findById = originalFindById;
  }

  assert.equal(response.statusCode, 200);
  assert.equal(response.body.success, true);
  assert.equal(user.password, 'new-password-123');
  assert.equal(user.saveCalls, 1);
  assert.ok(Number.isFinite(user.lastPasswordChange));
});
