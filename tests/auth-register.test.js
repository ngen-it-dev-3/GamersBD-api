const assert = require('node:assert/strict');
const test = require('node:test');
const User = require('../src/models/User');
const { register } = require('../src/controllers/auth.controller');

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

test('registration stores separate first and last names without optional profile fields', async (t) => {
  process.env.JWT_SECRET = 'registration-test-secret';
  let createdUser;
  t.mock.method(User, 'findOne', async () => null);
  t.mock.method(User, 'create', async (data) => {
    createdUser = data;
    return { ...data, _id: 'user-id', role: 'user' };
  });

  const res = createResponse();
  await register(
    {
      body: {
        firstName: '  Samira ',
        lastName: ' Rahman  ',
        email: 'samira@example.com',
        password: 'secure-password',
        phone: '01700000000',
      },
    },
    res,
  );

  assert.equal(res.statusCode, 201);
  assert.equal(createdUser.name, 'Samira Rahman');
  assert.equal(createdUser.firstName, 'Samira');
  assert.equal(createdUser.lastName, 'Rahman');
  assert.equal(createdUser.phone, '01700000000');
  assert.equal('dateOfBirth' in createdUser, false);
  assert.equal('gender' in createdUser, false);
});

test('registration rejects a request missing either separate name field', async () => {
  const res = createResponse();
  await register(
    {
      body: {
        firstName: 'Samira',
        name: 'Samira Rahman',
        email: 'samira@example.com',
        password: 'secure-password',
        phone: '01700000000',
      },
    },
    res,
  );

  assert.equal(res.statusCode, 400);
});
