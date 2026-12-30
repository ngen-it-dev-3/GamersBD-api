const express = require('express');
const router = express.Router();
const {
  register,
  login,
  googleLogin,
  getProfile,
  updateProfile,
  getUsers,
  getUserById,
  updateUser,
  deleteUser,
  changePassword,
  forgotPassword,
  resetPassword
} = require('../controllers/auth.controller');
const { protect, authorize } = require('../middleware/auth.middleware');
const rateLimit = require('express-rate-limit');

const passwordResetLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: true,
  legacyHeaders: false,
});

const googleLoginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
});

// ====================================
// ROOT ROUTE - This fixes the 404
// ====================================
router.get('/', (req, res) => {
  res.json({
    success: true,
    message: 'Auth API is working',
    endpoints: {
      test: 'GET /api/auth/test',
      register: 'POST /api/auth/register',
      login: 'POST /api/auth/login',
      profile: 'GET /api/auth/profile (Protected)',
      changePassword: 'PUT /api/auth/change-password (Protected)',
      forgotPassword: 'POST /api/auth/forgot-password',
      resetPassword: 'POST /api/auth/reset-password',
      users: 'GET /api/auth/users (Admin only)'
    },
    timestamp: new Date().toISOString()
  });
});

// ====================================
// TEST ROUTE
// ====================================
router.get('/test', (req, res) => {
  res.json({
    success: true,
    message: 'Auth route works!',
    timestamp: new Date().toISOString()
  });
});

// ====================================
// PUBLIC ROUTES (No authentication required)
// ====================================
router.post('/register', register);
router.post('/login', login);
router.post('/google', googleLoginLimiter, googleLogin);
router.post('/forgot-password', passwordResetLimiter, forgotPassword);
router.post('/reset-password', resetPassword);

// ====================================
// PROTECTED ROUTES (Authentication required)
// ====================================
router.get('/profile', protect, getProfile);
router.put('/profile', protect, updateProfile);
router.put('/change-password', protect, changePassword);

// ====================================
// ADMIN ONLY ROUTES
// ====================================
router.get('/users', protect, authorize('admin'), getUsers);
router.get('/users/:id', protect, authorize('admin'), getUserById);
router.put('/users/:id', protect, authorize('admin'), updateUser);
router.delete('/users/:id', protect, authorize('admin'), deleteUser);

module.exports = router;