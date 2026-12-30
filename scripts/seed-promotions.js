require("dotenv").config();

const mongoose = require("mongoose");
const Promotion = require("../src/models/Promotion");
const Coupon = require("../src/models/Coupon");
const User = require("../src/models/User");
const Category = require("../src/models/Category");

const now = new Date();
const inDays = (days) => new Date(now.getTime() + days * 24 * 60 * 60 * 1000);

const promotions = [
  ["gym-yoga", "Yoga mats", "Gym", "Flash deal", "20%", "percentage", 20, "Ends tonight.", true, true, 20],
  ["gaming-controllers", "Wireless controllers", "Gaming", "Flash deal", "18%", "percentage", 18, "PS and Xbox controllers, today only.", true, true, 18],
  ["sports-tt", "Table tennis bats", "Sports", "Flash deal", "20%", "percentage", 20, "Today only.", true, true, 20],
  ["kids-rideon", "Ride-on cars", "Kids", "Stock clearance", "30%", "percentage", 30, "Display and last-piece models.", false, false, 12],
  ["gym-bands", "Resistance bands", "Gym", "Stock clearance", "35%", "percentage", 35, "Older colours, same strength.", false, false, 25],
  ["sports-jerseys-clear", "Last season jerseys", "Sports", "Stock clearance", "40%", "percentage", 40, "Final sizes only.", false, false, 18],
  ["sports-cricket", "Cricket bats & pads", "Sports", "Promo", "25%", "percentage", 25, "Up to 25% off English and Kashmir willow bats.", false, false, null],
  ["sports-boots", "Football boots", "Sports", "Coupon", "15%", "percentage", 15, "Extra 15% off any boots with this code.", false, false, null],
  ["sports-shuttle", "Shuttlecock tubes", "Sports", "Buy & get free", "2+1", "bogo", 1, "Buy 2 tubes, the 3rd is free.", false, false, null],
  ["gym-dumbbells", "Dumbbells & plates", "Gym", "Promo", "30%", "percentage", 30, "Up to 30% off rubber hex dumbbells.", false, false, null],
  ["gym-starter", "Home gym starter kit", "Gym", "Bundle", "Save 15%", "bundle", 15, "Mat + resistance bands + shaker in one box.", false, false, null],
  ["gym-accessory", "Any gym accessory", "Gym", "Coupon", "10%", "percentage", 10, "10% off belts, gloves and straps.", false, false, null],
  ["kids-puzzles", "Jigsaw puzzles", "Kids", "Buy & get free", "1+1", "bogo", 1, "Buy one, get one free.", false, false, null],
  ["kids-fest", "Winter holiday toy fest", "Kids", "Festival", "Toy Fest", "bundle", 25, "Gifts for every age, up to 25% off plus free gift wrap.", false, false, null],
  ["kids-stem", "STEM & science kits", "Kids", "Promo", "20%", "percentage", 20, "Up to 20% off learning kits.", false, false, null],
  ["kids-first", "First kids order", "Kids", "Coupon", "12%", "percentage", 12, "12% off your first order in Kids Zone.", false, false, null],
  ["gaming-bundle", "Headset + mouse pad", "Gaming", "Bundle", "Save 12%", "bundle", 12, "Any headset, add a pad at bundle price.", false, false, null],
  ["gaming-keys", "Game & software keys", "Gaming", "Buy & get free", "3 for 2", "bogo", 1, "Buy 2 digital keys, the 3rd is free.", false, false, null],
  ["gaming-chairs", "Gaming chairs", "Gaming", "Coupon", "8%", "percentage", 8, "8% off any gaming chair.", false, false, null],
  ["gaming-keyboards", "Mechanical keyboards", "Gaming", "Stock clearance", "25%", "percentage", 25, "Last-gen switches, full warranty.", false, false, 30],
];

async function seed() {
  const mongoUri = process.env.MONGO_URI || process.env.MONGODB_URI;
  if (!mongoUri) throw new Error("MONGO_URI is required");
  await mongoose.connect(mongoUri);
  const owner = await User.findOne({ role: { $in: ["admin", "superadmin"] } }).sort({ createdAt: 1 });
  if (!owner) throw new Error("Create an admin user before seeding promotions");

  for (const [slug, title, zone, offerType, bigBadge, discountType, discountValue, summary, featured, isFlashDeal, stockLeft] of promotions) {
    const zoneCategoryPattern =
      zone === "Gym"
        ? /^fitness$/i
        : zone === "Kids"
          ? /^kids(?:-|\s*)zone$/i
          : new RegExp(`^${zone}(?:\\s+zone)?$`, "i");
    const category =
      zone === "All"
        ? null
        : await Category.findOne({
            $or: [{ slug: zoneCategoryPattern }, { name: zoneCategoryPattern }],
            isActive: true,
          }).select("_id");
    await Promotion.updateOne(
      { slug },
      {
        $set: {
          title,
          slug,
          summary,
          description: summary,
          bannerImage: `/banners/${zone === "Kids" ? "kids-zone" : zone.toLowerCase()}.jpeg`,
          zone,
          offerType,
          discountType,
          discountValue,
          bigBadge,
          couponCode: offerType === "Coupon" ? ({ "sports-boots": "KICKOFF15", "gym-accessory": "LIFT10", "kids-first": "PLAY12", "gaming-chairs": "LEVELUP" })[slug] || "" : "",
          startsAt: now,
          endsAt: inDays(isFlashDeal ? 2 : 45),
          stockLeft,
          featured,
          isCouponOfTheDay: slug === "kids-first",
          isFlashDeal,
          isActive: true,
          categories: category ? [category._id] : [],
          products: [],
          createdBy: owner._id,
        },
      },
      { upsert: true, setDefaultsOnInsert: true },
    );
  }

  await Coupon.updateOne(
    { code: "PLAY12" },
    {
      $set: {
        code: "PLAY12",
        type: "percentage",
        value: 12,
        minOrderAmount: 0,
        maxDiscount: null,
        startsAt: now,
        expiresAt: inDays(45),
        usageLimit: null,
        usedCount: 0,
        title: "12% off your first kids order",
        zone: "Kids",
        isCouponOfTheDay: true,
        firstOrderOnly: true,
        audienceZone: "Kids",
        isActive: true,
        createdBy: owner._id,
      },
    },
    { upsert: true, setDefaultsOnInsert: true },
  );

  console.log(`Seeded ${promotions.length} promotions and the Coupon of the Day`);
}

seed()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await mongoose.disconnect();
  });
