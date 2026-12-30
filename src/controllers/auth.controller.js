const User = require('../models/User');
const Role = require('../models/Role');
const { getRolePermissions, rolePermissions } = require('../middleware/rolePermissions');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const { OAuth2Client } = require('google-auth-library');
const emailService = require('../services/email.service');
const googleOAuthClient = new OAuth2Client();

/* =========================
   GENERATE JWT TOKEN
========================= */
const generateToken = (id, role) => {
  return jwt.sign({ id, role }, process.env.JWT_SECRET, {
    expiresIn: '30d'
  });
};

/* =========================
   REGISTER
========================= */
const register = async (req, res) => {
  try {
    const { name, firstName, lastName, email, password, phone } = req.body;

    const normalizedFirstName = typeof firstName === 'string' ? firstName.trim() : '';
    const normalizedLastName = typeof lastName === 'string' ? lastName.trim() : '';
    const legacyName = typeof name === 'string' ? name.trim() : '';
    const fullName = [normalizedFirstName, normalizedLastName].filter(Boolean).join(' ') || legacyName;
    const normalizedPhone =
      typeof phone === 'string' || typeof phone === 'number' ? String(phone).trim() : '';

    if (
      !fullName ||
      ((normalizedFirstName || normalizedLastName) &&
        (!normalizedFirstName || !normalizedLastName)) ||
      typeof email !== 'string' ||
      !email.trim() ||
      typeof password !== 'string' ||
      !password ||
      !normalizedPhone
    ) {
      return res.status(400).json({
        success: false,
        message: 'First name, last name, email, password and phone are required'
      });
    }

    if (password.length < 8) {
      return res.status(400).json({
        success: false,
        message: 'Password must be at least 8 characters'
      });
    }

    const normalizedEmail = email.trim().toLowerCase();
    const exists = await User.findOne({ email: normalizedEmail });
    if (exists) {
      return res.status(400).json({
        success: false,
        message: 'User already exists'
      });
    }

    // Split name
    const nameParts = legacyName.split(/\s+/);
    const savedFirstName = normalizedFirstName || nameParts[0] || '';
    const savedLastName = normalizedLastName || nameParts.slice(1).join(' ') || '';

    const user = await User.create({
      name: fullName,
      email: normalizedEmail,
      password,
      firstName: savedFirstName,
      lastName: savedLastName,
      phone: normalizedPhone,
    });

    const token = generateToken(user._id, user.role);

    res.status(201).json({
      success: true,
      message: 'User registered successfully',
      data: {
        _id: user._id,
        name: user.name,
        email: user.email,
        role: user.role,
        token
      }
    });

  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message
    });
  }
};

/* =========================
   LOGIN
========================= */
const login = async (req, res) => {
  try {
    const { email, password } = req.body;

    if (!email || !password) {
      return res.status(400).json({
        success: false,
        message: 'Email and password required'
      });
    }

    const user = await User.findOne({ email: email.trim().toLowerCase() }).select('+password');

    if (!user) {
      return res.status(401).json({
        success: false,
        message: 'Invalid credentials'
      });
    }

    const isMatch = await user.comparePassword(password);

    if (!isMatch) {
      return res.status(401).json({
        success: false,
        message: 'Invalid credentials'
      });
    }

    if (user.status !== 'active') {
      return res.status(403).json({
        success: false,
        message: 'This account is not available',
      });
    }

    const token = generateToken(user._id, user.role);

    await user.updateLoginStats({
      token,
      device: req.headers['user-agent'] || 'Unknown'
    });

    res.status(200).json({
      success: true,
      message: 'Login successful',
      data: {
        _id: user._id,
        name: user.name,
        email: user.email,
        role: user.role,
        permissions: await getRolePermissions(user.role),
        token
      }
    });

  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message
    });
  }
};

const googleLogin = async (req, res) => {
  try {
    const { credential } = req.body;
    const clientId = process.env.GOOGLE_CLIENT_ID;

    if (!clientId) {
      return res.status(503).json({
        success: false,
        message: 'Google sign-in is not configured',
      });
    }

    if (typeof credential !== 'string' || !credential) {
      return res.status(400).json({
        success: false,
        message: 'Google credential is required',
      });
    }

    const ticket = await googleOAuthClient.verifyIdToken({
      idToken: credential,
      audience: clientId,
    });
    const payload = ticket.getPayload();

    if (!payload || !payload.sub || !payload.email || payload.email_verified !== true) {
      return res.status(401).json({
        success: false,
        message: 'Google account could not be verified',
      });
    }

    const email = payload.email.trim().toLowerCase();
    let user = await User.findOne({
      $or: [{ googleId: payload.sub }, { email }],
    }).select('+googleId');

    if (user?.googleId && user.googleId !== payload.sub) {
      return res.status(409).json({
        success: false,
        message: 'This email is already linked to another Google account',
      });
    }

    if (!user) {
      const name = (payload.name || email.split('@')[0]).trim();
      const nameParts = name.split(/\s+/);
      user = await User.create({
        name,
        email,
        password: crypto.randomBytes(32).toString('hex'),
        firstName: nameParts[0] || '',
        lastName: nameParts.slice(1).join(' '),
        googleId: payload.sub,
        emailVerified: true,
        ...(payload.picture ? { avatar: payload.picture } : {}),
      });
    } else {
      user.googleId = payload.sub;
      user.emailVerified = true;
      if (!user.avatar && payload.picture) user.avatar = payload.picture;
      await user.save();
    }

    if (user.status !== 'active') {
      return res.status(403).json({
        success: false,
        message: 'This account is not available',
      });
    }

    const token = generateToken(user._id, user.role);
    await user.updateLoginStats({
      token,
      device: req.headers['user-agent'] || 'Unknown',
    });

    return res.status(200).json({
      success: true,
      message: 'Google sign-in successful',
      data: {
        _id: user._id,
        name: user.name,
        email: user.email,
        role: user.role,
        firstName: user.firstName,
        lastName: user.lastName,
        avatar: user.avatar,
        emailVerified: user.emailVerified,
        permissions: await getRolePermissions(user.role),
        token,
      },
    });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).json({
        success: false,
        message: 'This Google account is already linked to another user',
      });
    }
    console.error('Google sign-in failed:', error);
    return res.status(401).json({
      success: false,
      message: 'Google sign-in could not be verified',
    });
  }
};

/* =========================
   GET PROFILE
========================= */
const getProfile = async (req, res) => {
  try {
    const user = await User.findById(req.user._id).select('-password');

    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found'
      });
    }

    res.json({
      success: true,
      data: {
        ...user.toObject(),
        permissions: await getRolePermissions(user.role),
      }
    });

  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message
    });
  }
};

/* =========================
   UPDATE PROFILE
========================= */
const updateProfile = async (req, res) => {
  try {
    const user = await User.findById(req.user._id);

    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found'
      });
    }

    const fields = [
      'firstName',
      'lastName',
      'phone',
      'bio',
      'avatar',
      'gender'
    ];

    if (req.body.avatar !== undefined && req.body.avatar !== null) {
      const avatar = req.body.avatar;
      const isExistingLegacyImage =
        typeof avatar === 'string' &&
        avatar.startsWith('data:image/') &&
        avatar === user.avatar;
      const isUploadedImage =
        typeof avatar === 'string' &&
        (/^https?:\/\//.test(avatar) ||
          avatar.startsWith('/upload/') ||
          avatar.startsWith('/uploads/'));
      if (!isExistingLegacyImage && !isUploadedImage) {
        return res.status(400).json({
          success: false,
          message: 'Upload avatar files using multipart/form-data',
        });
      }
    }

    fields.forEach(field => {
      if (req.body[field] !== undefined) {
        user[field] = req.body[field];
      }
    });

    if (req.body.address) {
      user.address = { ...user.address, ...req.body.address };
    }

    if (req.body.social) {
      user.social = { ...user.social, ...req.body.social };
    }
    if (req.body.preferences) {
      user.preferences = { ...user.preferences, ...req.body.preferences };
    }

    // Update full name
    if (req.body.firstName || req.body.lastName) {
      user.name = `${user.firstName} ${user.lastName}`.trim();
    } else if (typeof req.body.name === 'string') {
      user.name = req.body.name.trim();
    }

    if (typeof req.body.email === 'string') {
      const email = req.body.email.trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return res.status(400).json({
          success: false,
          message: 'Please provide a valid email address',
        });
      }

      const existingUser = await User.findOne({
        email,
        _id: { $ne: user._id },
      }).select('_id');
      if (existingUser) {
        return res.status(409).json({
          success: false,
          message: 'That email address is already in use',
        });
      }
      user.email = email;
    }

    await user.save();

    res.json({
      success: true,
      message: 'Profile updated',
      data: user
    });

  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message
    });
  }
};

/* =========================
   CHANGE PASSWORD
========================= */
const changePassword = async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body;

    if (!currentPassword || !newPassword) {
      return res.status(400).json({
        success: false,
        message: 'Current password and new password are required'
      });
    }
    if (newPassword.length < 8) {
      return res.status(400).json({
        success: false,
        message: 'Password must be at least 8 characters',
      });
    }

    const user = await User.findById(req.user._id).select('+password');

    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found'
      });
    }

    if (!(await user.comparePassword(currentPassword))) {
      return res.status(401).json({
        success: false,
        message: 'Current password incorrect'
      });
    }

    user.password = newPassword;
    user.lastPasswordChange = Date.now();

    await user.save();

    res.json({
      success: true,
      message: 'Password updated successfully'
    });

  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message
    });
  }
};

/* =========================
   FORGOT PASSWORD
========================= */
const forgotPassword = async (req, res) => {
  try {
    const { email } = req.body;

    if (!email) {
      return res.status(400).json({
        success: false,
        message: 'Email is required'
      });
    }

    const user = await User.findOne({ email: email.trim().toLowerCase() });
    if (user) {
      const resetToken = user.generatePasswordResetToken();
      await user.save();
      const emailResult = await emailService.sendPasswordResetEmail(user, resetToken);
      if (!emailResult.success) {
        console.error('Password reset email delivery failed:', emailResult.error);
      }
    }

    res.status(202).json({
      success: true,
      message: 'If an account exists for that email, password reset instructions will be sent.',
    });

  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message
    });
  }
};

/* =========================
   RESET PASSWORD
========================= */
const resetPassword = async (req, res) => {
  try {
    const { token, newPassword } = req.body;

    if (!token || !newPassword) {
      return res.status(400).json({
        success: false,
        message: 'Token and new password are required'
      });
    }
    if (newPassword.length < 8) {
      return res.status(400).json({
        success: false,
        message: 'Password must be at least 8 characters',
      });
    }

    const hashedToken = crypto
      .createHash('sha256')
      .update(token)
      .digest('hex');

    const user = await User.findOne({
      passwordResetToken: hashedToken,
      passwordResetExpires: { $gt: Date.now() }
    });

    if (!user) {
      return res.status(400).json({
        success: false,
        message: 'Invalid or expired token'
      });
    }

    user.password = newPassword;
    user.passwordResetToken = null;
    user.passwordResetExpires = null;

    await user.save();

    res.json({
      success: true,
      message: 'Password reset successful'
    });

  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message
    });
  }
};

/* =========================
   GET ALL USERS (ADMIN)
========================= */
const getUsers = async (req, res) => {
  try {
    const users = await User.find().select('-password');
    
    res.json({
      success: true,
      count: users.length,
      data: users
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message
    });
  }
};

const createManagedUser = async (req, res) => {
  try {
    const { name, email, password, role = 'user' } = req.body;

    if (
      typeof name !== 'string' ||
      typeof email !== 'string' ||
      typeof password !== 'string' ||
      !name.trim() ||
      !email.trim() ||
      !password
    ) {
      return res.status(400).json({
        success: false,
        message: 'Name, email and password are required',
      });
    }

    if (password.length < 8) {
      return res.status(400).json({
        success: false,
        message: 'Password must be at least 8 characters',
      });
    }

    if (
      typeof role !== 'string' ||
      (!Object.prototype.hasOwnProperty.call(rolePermissions, role) &&
        !(await Role.exists({ slug: role, isActive: true })))
    ) {
      return res.status(400).json({
        success: false,
        message: 'Choose a valid active role',
      });
    }

    const normalizedEmail = email.trim().toLowerCase();
    if (await User.exists({ email: normalizedEmail })) {
      return res.status(409).json({
        success: false,
        message: 'A user with this email already exists',
      });
    }

    const nameParts = name.trim().split(/\s+/);
    const user = await User.create({
      name: name.trim(),
      email: normalizedEmail,
      password,
      role,
      firstName: nameParts[0] || '',
      lastName: nameParts.slice(1).join(' '),
      ...(typeof req.body.phone === 'string' && req.body.phone.trim()
        ? { phone: req.body.phone.trim() }
        : {}),
    });

    const data = user.toObject();
    delete data.password;
    return res.status(201).json({
      success: true,
      message: 'User created successfully',
      data,
    });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).json({
        success: false,
        message: 'A user with this email already exists',
      });
    }
    if (error.name === 'ValidationError') {
      return res.status(400).json({
        success: false,
        message: error.message,
      });
    }
    console.error('Create managed user error:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to create user',
    });
  }
};

/* =========================
   GET USER BY ID (ADMIN)
========================= */
const getUserById = async (req, res) => {
  try {
    const user = await User.findById(req.params.id).select('-password');
    
    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found'
      });
    }
    
    res.json({
      success: true,
      data: user
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message
    });
  }
};

/* =========================
   UPDATE USER (ADMIN)
========================= */
const updateUser = async (req, res) => {
  try {
    const user = await User.findById(req.params.id);
    
    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found'
      });
    }

    if (
      req.body.role !== undefined &&
      (typeof req.body.role !== 'string' ||
        (!Object.prototype.hasOwnProperty.call(rolePermissions, req.body.role) &&
          !(await Role.exists({ slug: req.body.role, isActive: true }))))
    ) {
      return res.status(400).json({
        success: false,
        message: 'Choose a valid active role',
      });
    }
    
    // Fields that admin can update
    const allowedUpdates = [
      'name', 'email', 'role', 'status', 
      'firstName', 'lastName', 'phone', 'bio',
      'gender', 'emailVerified'
    ];
    
    allowedUpdates.forEach(field => {
      if (req.body[field] !== undefined) {
        user[field] = req.body[field];
      }
    });
    
    // Update address if provided
    if (req.body.address) {
      user.address = { ...user.address, ...req.body.address };
    }
    
    // Update preferences if provided
    if (req.body.preferences) {
      user.preferences = { ...user.preferences, ...req.body.preferences };
    }
    
    await user.save();
    
    res.json({
      success: true,
      message: 'User updated successfully',
      data: user
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message
    });
  }
};

const setManagedUserPassword = async (req, res) => {
  try {
    const { newPassword } = req.body;

    if (typeof newPassword !== 'string' || !newPassword) {
      return res.status(400).json({
        success: false,
        message: 'New password is required',
      });
    }

    if (newPassword.length < 8) {
      return res.status(400).json({
        success: false,
        message: 'Password must be at least 8 characters',
      });
    }

    const user = await User.findById(req.params.id);
    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found',
      });
    }

    user.password = newPassword;
    user.lastPasswordChange = Date.now();
    await user.save();

    return res.json({
      success: true,
      message: 'Password updated successfully',
    });
  } catch (error) {
    console.error('Set managed user password error:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to update password',
    });
  }
};

/* =========================
   DELETE USER (ADMIN)
========================= */
const deleteUser = async (req, res) => {
  try {
    const user = await User.findById(req.params.id);

    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found'
      });
    }

    await user.deleteOne();

    res.json({
      success: true,
      message: 'User deleted successfully'
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message
    });
  }
};

module.exports = {
  register,
  login,
  googleLogin,
  getProfile,
  updateProfile,
  changePassword,
  forgotPassword,
  resetPassword,
  getUsers,
  createManagedUser,
  getUserById,
  updateUser,
  setManagedUserPassword,
  deleteUser
};