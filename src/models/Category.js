// models/Category.js
const mongoose = require('mongoose');

const landingSectionSchema = new mongoose.Schema({
  id: { type: String, required: true, maxlength: 48 },
  type: {
    type: String,
    enum: [
      'trending', 'subcategories', 'catalog', 'collections', 'top-rated',
      'guide', 'value-props', 'product-strip', 'category-grid', 'editorial', 'text',
    ],
    required: true,
  },
  enabled: { type: Boolean, default: true },
  order: { type: Number, min: 0, max: 1000, default: 0 },
  eyebrow: { type: String, maxlength: 80, default: '' },
  title: { type: String, maxlength: 160, default: '' },
  description: { type: String, maxlength: 1000, default: '' },
  image: { type: String, maxlength: 2048, default: '' },
  buttonText: { type: String, maxlength: 80, default: '' },
  buttonUrl: { type: String, maxlength: 2048, default: '' },
  productLimit: { type: Number, min: 0, max: 24, default: 4 },
}, { _id: false });

const categorySchema = new mongoose.Schema({
  name: {
    type: String,
    required: [true, 'Category name is required'],
    unique: true,
    trim: true,
  },
  slug: {
    type: String,
    unique: true,
    lowercase: true,
  },
  description: {
    type: String,
    default: '',
  },
  image: {
    type: String,
    default: null,
  },
  imageAlt: {
    type: String,
    default: '',
  },
  bannerImage: {
    type: String,
    default: null,
  },
  icon: {
    type: String,
    default: null,
  },
  parent: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Category',
    default: null,
  },
  level: {
    type: Number,
    default: 0,
  },
  isActive: {
    type: Boolean,
    default: true,
  },
  metaTitle: {
    type: String,
    default: '',
  },
  metaDescription: {
    type: String,
    default: '',
  },
  landingPage: {
    eyebrow: { type: String, default: '', maxlength: 80 },
    title: { type: String, default: '', maxlength: 100 },
    highlight: { type: String, default: '', maxlength: 100 },
    description: { type: String, default: '', maxlength: 500 },
    heroNote: { type: String, default: '', maxlength: 160 },
    guideEyebrow: { type: String, default: '', maxlength: 80 },
    guideTitle: { type: String, default: '', maxlength: 160 },
    guideDescription: { type: String, default: '', maxlength: 500 },
    themeColor: {
      type: String,
      default: '',
      maxlength: 7,
      match: /^(?:#[0-9A-Fa-f]{6})?$/,
    },
    sectionsConfigured: { type: Boolean, default: false },
    sections: { type: [landingSectionSchema], default: [] },
  },
  order: {
    type: Number,
    default: 0,
  },
  featured: {
    type: Boolean,
    default: false,
  },
}, {
  timestamps: true,
});

// Create slug before saving
categorySchema.pre('save', async function(next) {
  if (this.isModified('name')) {
    let baseSlug = this.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
    
    // Ensure unique slug
    let slug = baseSlug;
    let counter = 1;
    while (await mongoose.model('Category').findOne({ slug, _id: { $ne: this._id } })) {
      slug = `${baseSlug}-${counter}`;
      counter++;
    }
    
    this.slug = slug;
  }
  // next();
});

module.exports = mongoose.model('Category', categorySchema);