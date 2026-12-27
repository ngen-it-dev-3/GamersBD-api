// routes/user.routes.js
const express = require('express');
const router = express.Router();
const {
  updateProfile,
  getUsers,
  createManagedUser,
  getUserById,
  updateUser,  // Make sure this is imported
  setManagedUserPassword,
  deleteUser
} = require('../controllers/auth.controller');
const { protect, authorize } = require('../middleware/auth.middleware');

// All routes are protected
router.use(protect);

// User routes (accessible by authenticated users)
router.put('/profile', updateProfile);

// Admin only routes
router.post('/', authorize('admin'), createManagedUser);
router.get('/', authorize('admin'), getUsers);
router.get('/:id', authorize('admin'), getUserById);
router.put('/:id', authorize('admin'), updateUser);  // This should be here
router.put('/:id/password', authorize('admin'), setManagedUserPassword);
router.delete('/:id', (req, res, next) => {
  if (
    req.user.role === 'admin' ||
    req.user._id.toString() === req.params.id
  ) {
    return next();
  }

  return res.status(403).json({
    success: false,
    message: 'You are not authorized to delete this account',
  });
}, deleteUser);

module.exports = router;