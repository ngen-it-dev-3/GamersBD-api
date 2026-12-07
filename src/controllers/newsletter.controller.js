const NewsletterSubscriber = require('../models/NewsletterSubscriber');

const subscribe = async (req, res) => {
  try {
    const email = typeof req.body.email === 'string'
      ? req.body.email.trim().toLowerCase()
      : '';

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({ success: false, message: 'A valid email address is required' });
    }

    await NewsletterSubscriber.updateOne(
      { email },
      { $setOnInsert: { email } },
      { upsert: true, runValidators: true }
    );

    return res.status(200).json({ success: true, message: 'Subscription saved' });
  } catch (error) {
    console.error('Newsletter subscription error:', error);
    return res.status(500).json({ success: false, message: 'Could not save subscription' });
  }
};

module.exports = { subscribe };
