const User = require("../models/User");
const Role = require("../models/Role");
const {
  availablePermissions,
  rolePermissions,
} = require("../middleware/rolePermissions");

const reservedSlugs = new Set(Object.keys(rolePermissions));
const slugify = (value) =>
  value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

const validatePermissions = (permissions) =>
  Array.isArray(permissions) &&
  permissions.length > 0 &&
  permissions.every((permission) =>
    availablePermissions.some(({ key }) => key === permission),
  );

const listRoles = async (req, res) => {
  try {
    const roles = await Role.find({
      slug: { $nin: [...reservedSlugs] },
    }).sort({ name: 1 }).lean();
    return res.json({ success: true, data: roles });
  } catch (error) {
    console.error("Could not list roles:", error);
    return res.status(500).json({
      success: false,
      message: "Could not load roles",
    });
  }
};

const getPermissionCatalog = (req, res) =>
  res.json({ success: true, data: availablePermissions });

const createRole = async (req, res) => {
  const name = typeof req.body.name === "string" ? req.body.name.trim() : "";
  const description =
    typeof req.body.description === "string" ? req.body.description.trim() : "";
  const permissions = req.body.permissions;
  const slug = slugify(name);

  if (!name || name.length > 60 || description.length > 240) {
    return res.status(400).json({
      success: false,
      message: "Enter a role name and a description no longer than 240 characters",
    });
  }
  if (!slug || reservedSlugs.has(slug)) {
    return res.status(400).json({
      success: false,
      message: "That role name is reserved or invalid",
    });
  }
  if (!validatePermissions(permissions)) {
    return res.status(400).json({
      success: false,
      message: "Choose only supported permissions",
    });
  }

  try {
    const role = await Role.create({
      name,
      slug,
      description,
      permissions: [...new Set(permissions)],
      createdBy: req.user._id,
    });
    return res.status(201).json({
      success: true,
      message: "Role created successfully",
      data: role,
    });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).json({
        success: false,
        message: "A role with that name already exists",
      });
    }
    if (error.name === "ValidationError") {
      return res.status(400).json({
        success: false,
        message: error.message,
      });
    }
    console.error("Could not create role:", error);
    return res.status(500).json({
      success: false,
      message: "Could not create role",
    });
  }
};

const updateRole = async (req, res) => {
  const name = typeof req.body.name === "string" ? req.body.name.trim() : "";
  const description =
    typeof req.body.description === "string" ? req.body.description.trim() : "";
  const permissions = req.body.permissions;

  if (!name || name.length > 60 || description.length > 240) {
    return res.status(400).json({
      success: false,
      message: "Enter a role name and a description no longer than 240 characters",
    });
  }
  if (!validatePermissions(permissions)) {
    return res.status(400).json({
      success: false,
      message: "Choose only supported permissions",
    });
  }

  try {
    const role = await Role.findById(req.params.id);
    if (!role) {
      return res.status(404).json({ success: false, message: "Role not found" });
    }
    role.name = name;
    role.description = description;
    role.permissions = [...new Set(permissions)];
    await role.save();
    return res.json({
      success: true,
      message: "Role updated successfully",
      data: role,
    });
  } catch (error) {
    if (error.name === "ValidationError") {
      return res.status(400).json({
        success: false,
        message: error.message,
      });
    }
    console.error("Could not update role:", error);
    return res.status(500).json({
      success: false,
      message: "Could not update role",
    });
  }
};

const deleteRole = async (req, res) => {
  try {
    const role = await Role.findById(req.params.id);
    if (!role) {
      return res.status(404).json({ success: false, message: "Role not found" });
    }
    if (await User.exists({ role: role.slug })) {
      return res.status(409).json({
        success: false,
        message: "Reassign users before deleting this role",
      });
    }
    await role.deleteOne();
    return res.json({ success: true, message: "Role deleted successfully" });
  } catch (error) {
    console.error("Could not delete role:", error);
    return res.status(500).json({
      success: false,
      message: "Could not delete role",
    });
  }
};

module.exports = {
  createRole,
  deleteRole,
  getPermissionCatalog,
  listRoles,
  updateRole,
};
