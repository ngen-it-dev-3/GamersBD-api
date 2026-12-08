const API_BASE_URL =
  "https://tokenized.sandbox.bka.sh/v2/tokenized-checkout";

let cachedToken = null;
let tokenExpiresAt = 0;
let tokenRequest = null;

const getConfiguration = () => ({
  username: process.env.BKASH_USERNAME,
  password: process.env.BKASH_PASSWORD,
  appKey: process.env.BKASH_APP_KEY,
  appSecret: process.env.BKASH_APP_SECRET,
  callbackUrl: process.env.BKASH_CALLBACK_URL,
  frontendUrl: process.env.FRONTEND_URL,
});

const isConfigured = () => {
  const config = getConfiguration();
  const credentialsPresent = Boolean(
    config.username &&
      config.password &&
      config.appKey &&
      config.appSecret &&
      config.callbackUrl &&
      config.frontendUrl,
  );
  if (!credentialsPresent) return false;

  try {
    validateCallbackUrl(config.callbackUrl);
    validateFrontendUrl(config.frontendUrl);
    return true;
  } catch {
    return false;
  }
};

const validateCallbackUrl = (callbackUrl) => {
  let url;
  try {
    url = new URL(callbackUrl);
  } catch {
    throw new Error("BKASH_CALLBACK_URL must be a valid public HTTPS URL");
  }

  if (
    url.protocol !== "https:" ||
    !url.pathname.endsWith("/api/bkash/callback") ||
    url.search ||
    url.hash
  ) {
    throw new Error(
      "BKASH_CALLBACK_URL must end in /api/bkash/callback and use HTTPS",
    );
  }

  return url.toString();
};

const validateFrontendUrl = (frontendUrl) => {
  let url;
  try {
    url = new URL(frontendUrl);
  } catch {
    throw new Error("FRONTEND_URL must be a valid URL");
  }

  const isLocalHttp =
    process.env.NODE_ENV !== "production" &&
    url.protocol === "http:" &&
    ["localhost", "127.0.0.1"].includes(url.hostname);
  if (url.protocol !== "https:" && !isLocalHttp) {
    throw new Error("FRONTEND_URL must use HTTPS");
  }

  return url.origin;
};

const sendRequest = async (url, headers, body, paymentCreation = false) => {
  let response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(30000),
    });
  } catch (error) {
    const requestError = new Error("Could not confirm the bKash request outcome");
    requestError.paymentRequestOutcomeUnknown = paymentCreation;
    throw requestError;
  }

  let data;
  try {
    data = await response.json();
  } catch {
    const error = new Error("bKash returned an unreadable response");
    error.paymentRequestOutcomeUnknown = paymentCreation;
    throw error;
  }

  if (!response.ok) {
    throw new Error(
      data.errorMessageEn || data.statusMessage || "bKash request failed",
    );
  }

  return data;
};

const getAccessToken = async () => {
  if (cachedToken && tokenExpiresAt > Date.now()) return cachedToken;
  if (tokenRequest) return tokenRequest;

  const config = getConfiguration();
  tokenRequest = (async () => {
    const data = await sendRequest(
      `${API_BASE_URL}/auth/grant-token`,
      {
        username: config.username,
        password: config.password,
      },
      {
        app_key: config.appKey,
        app_secret: config.appSecret,
      },
    );

    if (data.statusCode !== "0000" || !data.id_token) {
      throw new Error(data.statusMessage || "Could not authenticate with bKash");
    }

    cachedToken = data.id_token;
    const expiresIn = Math.max(Number(data.expires_in) || 3600, 60);
    tokenExpiresAt = Date.now() + expiresIn * 1000 - 120000;
    return cachedToken;
  })();

  try {
    return await tokenRequest;
  } finally {
    tokenRequest = null;
  }
};

const callPaymentApi = async (path, body) => {
  const config = getConfiguration();
  const token = await getAccessToken();
  return sendRequest(
    `${API_BASE_URL}/${path}`,
    {
      Authorization: token,
      "X-App-Key": config.appKey,
    },
    body,
    path === "payment/create",
  );
};

const createPayment = async ({ orderNumber, amount }) => {
  const config = getConfiguration();
  const data = await callPaymentApi("payment/create", {
    payerReference: orderNumber,
    callbackURL: validateCallbackUrl(config.callbackUrl),
    amount: Number(amount).toFixed(2),
    currency: "BDT",
    intent: "sale",
    merchantInvoiceNumber: orderNumber,
  });

  if (!data.paymentId || !data.bkashURL || !data.signature) {
    const error = new Error("bKash did not return the required checkout details");
    error.paymentRequestOutcomeUnknown = true;
    throw error;
  }

  let checkoutUrl;
  try {
    checkoutUrl = new URL(data.bkashURL);
  } catch {
    const error = new Error("bKash returned an invalid checkout URL");
    error.paymentRequestOutcomeUnknown = true;
    throw error;
  }
  if (
    checkoutUrl.protocol !== "https:" ||
    checkoutUrl.hostname !== "sandbox.payment.bkash.com"
  ) {
    const error = new Error("bKash returned an untrusted checkout URL");
    error.paymentRequestOutcomeUnknown = true;
    throw error;
  }

  return {
    paymentId: data.paymentId,
    checkoutUrl: checkoutUrl.toString(),
    signature: data.signature,
    amount: data.amount,
    currency: data.currency,
    merchantInvoiceNumber: data.merchantInvoiceNumber,
  };
};

const executePayment = (paymentId) =>
  callPaymentApi("payment/execute", { paymentId });

const queryPayment = (paymentId) =>
  callPaymentApi("query/payment", { paymentId });

const getFrontendReturnUrl = (orderId, paymentStatus) => {
  const frontendUrl = validateFrontendUrl(getConfiguration().frontendUrl);
  const returnUrl = new URL(
    `/order-confirmation/${encodeURIComponent(orderId)}`,
    frontendUrl,
  );
  returnUrl.searchParams.set("paymentStatus", paymentStatus);
  return returnUrl.toString();
};

const resetTokenCache = () => {
  cachedToken = null;
  tokenExpiresAt = 0;
  tokenRequest = null;
};

module.exports = {
  createPayment,
  executePayment,
  getFrontendReturnUrl,
  isConfigured,
  queryPayment,
  resetTokenCache,
};
