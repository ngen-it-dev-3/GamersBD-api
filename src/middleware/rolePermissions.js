const Role = require("../models/Role");
const { availablePermissions } = require("../config/permissions");

const rolePermissions = {
  admin: ["*"],
  product_editor: ["catalog:manage", "assets:upload"],
  marketing: ["marketing:manage", "analytics:read", "assets:upload"],
  support: ["orders:read", "orders:manage", "after-sales:manage", "contacts:manage"],
  // Keep the existing staff role working with its previous order/support access.
  editor: ["orders:read", "orders:manage", "after-sales:manage", "analytics:read"],
  moderator: [],
  user: [],
};

const impliedPermissions = {
  "orders:read": ["orders:manage"],
};

const hasPermission = (role, permission, customPermissions = []) => {
  const permissions = Object.prototype.hasOwnProperty.call(rolePermissions, role)
    ? rolePermissions[role]
    : customPermissions;
  return (
    permissions.includes("*") ||
    permissions.includes(permission) ||
    (impliedPermissions[permission] || []).some((impliedPermission) =>
      permissions.includes(impliedPermission),
    )
  );
};

const getRolePermissions = async (role) => {
  if (Object.prototype.hasOwnProperty.call(rolePermissions, role)) {
    return rolePermissions[role];
  }

  const customRole = await Role.findOne({ slug: role, isActive: true })
    .select("permissions")
    .lean();
  return customRole?.permissions || [];
};

const authorizePermission = (permission) => (req, res, next) => {
  if (!req.user) {
    return res.status(401).json({
      success: false,
      message: "User not authenticated",
    });
  }

  return getRolePermissions(req.user.role)
    .then((permissions) => {
      if (!hasPermission(req.user.role, permission, permissions)) {
        return res.status(403).json({
          success: false,
          message: "Your role is not permitted to perform this action",
        });
      }
      return next();
    })
    .catch((error) => {
      console.error("Could not resolve role permissions:", error);
      return res.status(503).json({
        success: false,
        message: "Role permissions are temporarily unavailable",
      });
    });
};

module.exports = {
  authorizePermission,
  availablePermissions,
  getRolePermissions,
  hasPermission,
  rolePermissions,
};
